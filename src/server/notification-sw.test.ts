import { expect, test } from "bun:test";
import { NOTIFICATION_SW } from "./runtime-routes";

type FakeClient = {
  url: string;
  focused: boolean;
  messages: unknown[];
  focusedCount: number;
};

const client = (url: string, focused = false): FakeClient => ({
  url,
  focused,
  messages: [],
  focusedCount: 0,
});

/** Runs the notification-only worker's `notificationclick` handler against fake windows and returns what it opened. */
function click(data: unknown, clients: FakeClient[]) {
  const opened: string[] = [];
  let onClick: ((event: unknown) => void) | undefined;
  const self = {
    addEventListener(type: string, handler: (event: unknown) => void) {
      if (type === "notificationclick") onClick = handler;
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
  let work: Promise<unknown> | undefined;
  onClick!({
    notification: { close() {}, data },
    waitUntil: (promise: Promise<unknown>) => {
      work = promise;
    },
  });
  return { work: work!, opened };
}

test("a click opens the window showing the profile that raised the notification", async () => {
  const work = client("http://127.0.0.1:4747/board/1/all", true);
  const personal = client("http://127.0.0.1:4747/p/personal/inbox");
  const item = { id: "n-1", key: "TEST-1" };

  const { work: done } = click({ item, profile: "personal", path: "/p/personal" }, [work, personal]);
  await done;

  expect(work.messages).toEqual([]);
  expect(personal.messages).toEqual([{ type: "open-push", item, profile: "personal" }]);
  expect(personal.focusedCount).toBe(1);
});

test("a click with no window on that profile opens that profile's Inbox, not Jira", async () => {
  const work = client("http://127.0.0.1:4747/board/1/all", true);
  const { work: done, opened } = click(
    { item: { id: "n-1", key: "TEST-1", link: "https://example.atlassian.net/browse/TEST-1" }, profile: "personal", path: "/p/personal" },
    [work],
  );
  await done;

  expect(opened).toEqual(["/p/personal/inbox"]);
  expect(work.messages).toEqual([]);
});

test("the default profile's click does not land in an isolated profile's window", async () => {
  const work = client("http://127.0.0.1:4747/board/1/all");
  const personal = client("http://127.0.0.1:4747/p/personal/inbox", true);
  const { work: done } = click({ item: { id: "n-1", key: "TEST-1" }, profile: "default", path: "" }, [personal, work]);
  await done;

  expect(work.messages).toHaveLength(1);
  expect(personal.messages).toEqual([]);
});

test("an external target opens in the browser, whatever profile is showing", async () => {
  const target = "https://example.atlassian.net/wiki/spaces/ENG/pages/1";
  const { work: done, opened } = click({ target, item: { id: "n-1" }, profile: "personal" }, [
    client("http://127.0.0.1:4747/p/personal/inbox", true),
  ]);
  await done;

  expect(opened).toEqual([target]);
});

test("a click with no profile data falls back to the default profile's window", async () => {
  const work = client("http://127.0.0.1:4747/board/1/all");
  const { work: done } = click({ item: { id: "n-1", key: "TEST-1" } }, [work]);
  await done;

  expect(work.messages).toHaveLength(1);
});
