import { expect, test } from "bun:test";
import { NOTIFICATION_SW } from "./runtime-routes";

type FakeClient = {
  url: string;
  focused: boolean;
  messages: unknown[];
  focusedCount: number;
  posted: unknown[];
};

const client = (url: string, focused = false): FakeClient => ({
  url,
  focused,
  messages: [],
  focusedCount: 0,
  posted: [],
});

/** Boots the notification-only worker against fake windows. Exposes the `notificationclick` and `message` handlers so a
 *  test can click a notification and then simulate the freshly-opened window pulling its pending item. */
function boot(clients: FakeClient[]) {
  let onClick: ((event: unknown) => void) | undefined;
  let onMessage: ((event: unknown) => void) | undefined;
  const opened: string[] = [];
  const self = {
    addEventListener(type: string, handler: (event: unknown) => void) {
      if (type === "notificationclick") onClick = handler;
      else if (type === "message") onMessage = handler;
    },
    clients: {
      matchAll: async () =>
        clients.map((window) => ({
          url: window.url,
          focused: window.focused,
          postMessage: (message: unknown) => window.messages.push(message),
          focus: async () => {
            window.focusedCount += 1;
            return null;
          },
        })),
      openWindow: async (url: string) => {
        opened.push(url);
        return null;
      },
    },
    location: { origin: "http://127.0.0.1:4747" },
  };
  new Function("self", NOTIFICATION_SW)(self);
  return {
    opened,
    /** Clicks a notification; resolves when the click's `waitUntil` work settles (or is released by a pull). */
    click(data: unknown) {
      let work: Promise<unknown> | undefined;
      onClick!({
        notification: { close() {}, data },
        waitUntil: (promise: Promise<unknown>) => {
          work = promise;
        },
      });
      return { work: work!, opened };
    },
    /** The freshly-opened window asks for its pending push and returns the reply the worker posts back. */
    pull(profile: string, source?: FakeClient) {
      const reply: unknown[] = [];
      const eventSource = source
        ? { postMessage: (m: unknown) => source.posted.push(m) }
        : { postMessage: (m: unknown) => reply.push(m) };
      onMessage!({ data: { type: "request-push", profile }, source: eventSource, ports: [] });
      return source ? source.posted : reply;
    },
    /** The same pull over a MessageChannel port, as `requestPendingPush` in the app does. */
    pullByPort(profile: string) {
      const reply: unknown[] = [];
      const port = { postMessage: (m: unknown) => reply.push(m) };
      onMessage!({ data: { type: "request-push", profile }, source: null, ports: [port] });
      return reply;
    },
  };
}

/** Flushes the microtasks `open()` awaits (matchAll then openWindow) so the cold-path open has run before assertions. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a click opens the window showing the profile that raised the notification", async () => {
  const work = client("http://127.0.0.1:4747/board/1/all", true);
  const personal = client("http://127.0.0.1:4747/p/personal/inbox");
  const item = { id: "n-1", key: "TEST-1" };

  const { work: done } = boot([work, personal]).click({ item, profile: "personal", path: "/p/personal" });
  await done;

  expect(work.messages).toEqual([]);
  expect(personal.messages).toEqual([{ type: "open-push", item, profile: "personal" }]);
  expect(personal.focusedCount).toBe(1);
});

test("a click with no window on that profile opens its Inbox and hands the exact item to the new window", async () => {
  const work = client("http://127.0.0.1:4747/board/1/all", true);
  const item = { id: "n-1", key: "TEST-1", link: "https://example.atlassian.net/browse/TEST-1" };

  const sw = boot([work]);
  const clicked = sw.click({ item, profile: "personal", path: "/p/personal" });
  await tick();
  // The window that opens is the profile's Inbox, not Jira.
  expect(sw.opened).toEqual(["/p/personal/inbox"]);

  // The freshly-opened window pulls its pending push and receives the exact item, so it can open the issue/comment.
  const personal = client("http://127.0.0.1:4747/p/personal/inbox");
  expect(sw.pull("personal", personal)).toEqual([{ type: "open-push", item, profile: "personal" }]);
  await clicked.work;
  expect(work.messages).toEqual([]);
});

test("a pending push is claimed exactly once, so a second window never reopens a stale target", async () => {
  const work = client("http://127.0.0.1:4747/board/1/all", true);
  const item = { id: "n-1", key: "TEST-1" };

  const sw = boot([work]);
  const clicked = sw.click({ item, profile: "personal", path: "/p/personal" });
  await tick();
  expect(sw.pullByPort("personal")).toEqual([{ type: "open-push", item, profile: "personal" }]);
  await clicked.work;
  // The first pull consumed it; a second pull (e.g. a stale tab) gets nothing.
  expect(sw.pullByPort("personal")).toEqual([{ type: "no-push" }]);
});

test("the default profile's click does not land in an isolated profile's window", async () => {
  const work = client("http://127.0.0.1:4747/board/1/all");
  const personal = client("http://127.0.0.1:4747/p/personal/inbox", true);
  const { work: done } = boot([personal, work]).click({ item: { id: "n-1", key: "TEST-1" }, profile: "default", path: "" });
  await done;

  expect(work.messages).toHaveLength(1);
  expect(personal.messages).toEqual([]);
});

test("an external target opens in the browser, whatever profile is showing", async () => {
  const target = "https://example.atlassian.net/wiki/spaces/ENG/pages/1";
  const { work: done, opened } = boot([client("http://127.0.0.1:4747/p/personal/inbox", true)]).click({
    target,
    item: { id: "n-1" },
    profile: "personal",
  });
  await done;

  expect(opened).toEqual([target]);
});

test("a non-http target never leaves the app, even with no window on its profile", async () => {
  const sw = boot([client("http://127.0.0.1:4747/board/1/all", true)]);
  const clicked = sw.click({
    target: "javascript:alert(1)",
    item: { id: "n-1", key: "TEST-1" },
    profile: "personal",
    path: "/p/personal",
  });
  await tick();
  // The javascript: target is refused; the item falls through to the profile's Inbox hand-off, not an external open.
  expect(sw.opened).toEqual(["/p/personal/inbox"]);
  const personal = client("http://127.0.0.1:4747/p/personal/inbox");
  expect(sw.pull("personal", personal)[0]).toEqual({
    type: "open-push",
    item: { id: "n-1", key: "TEST-1" },
    profile: "personal",
  });
  await clicked.work;
});

test("a click with no profile data falls back to the default profile's window", async () => {
  const work = client("http://127.0.0.1:4747/board/1/all");
  const { work: done } = boot([work]).click({ item: { id: "n-1", key: "TEST-1" } });
  await done;

  expect(work.messages).toHaveLength(1);
});
