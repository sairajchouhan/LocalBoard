import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { createNotifications, groupsToPrefetch, NoAnswer } from "./notifications";

let inbox: ReturnType<typeof createNotifications>;
beforeEach(() => {
  inbox = createNotifications({
    auth: () => ({ site: "https://fixture.atlassian.net", email: "sam@example.com", token: "token" }),
    canWrite: () => true,
  });
});

const realFetch = globalThis.fetch;
afterEach(() => void (globalThis.fetch = realFetch));
/** Jira's site answers its tenant info, and the gateway as `gateway` says. */
const jiraAnswers = (gateway: () => Promise<Response>) =>
  void (globalThis.fetch = (async (url: string | URL | Request) =>
    String(url).endsWith("/_edge/tenant_info") ? Response.json({ cloudId: "cloud-1" }) : gateway()) as typeof fetch);

test("a site that can't be reached for its tenant info is NoAnswer too", async () => {
  globalThis.fetch = (() => Promise.reject(new TypeError("fetch failed"))) as unknown as typeof fetch;
  await expect(inbox.mark(["group-1"], false)).rejects.toBeInstanceOf(NoAnswer);
});

test("a mark Jira gives no answer to is NoAnswer, so the tab sends it again", async () => {
  jiraAnswers(() => Promise.reject(new TypeError("fetch failed")));
  await expect(inbox.mark(["group-1"], true)).rejects.toBeInstanceOf(NoAnswer);
});

test("a mark Jira refuses is not NoAnswer: the tab rolls it back", async () => {
  jiraAnswers(async () => Response.json({ errors: [{ message: "Not allowed" }] }, { status: 403 }));
  const failure = await inbox.mark(["group-1"], true).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(Error);
  expect(failure).not.toBeInstanceOf(NoAnswer);
});

test("notification queries and mutations match Jira's bell without productFilter: \"jira\"", async () => {
  const sent: { operationName: string; query: string }[] = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).endsWith("/_edge/tenant_info")) return Response.json({ cloudId: "cloud-1" });
    const body = JSON.parse(String(init?.body ?? "{}")) as { operationName: string; query: string };
    sent.push(body);
    return Response.json({
      data: {
        notifications: {
          unseenNotificationCount: 0,
          notificationFeed: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
          notificationGroup: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
          markNotificationsAsRead: "",
          clearUnseenCount: "",
        },
      },
    });
  }) as typeof fetch;

  await inbox.feed("direct");
  await inbox.group("ari:cloud:confluence:cloud-1:page/1");
  await inbox.unreadGroups();
  await inbox.markAllRead();
  await inbox.clearUnseen();

  expect(sent.map((s) => s.operationName)).toEqual([
    "InboxFeed",
    "InboxGroup",
    "InboxUnread",
    "InboxMarkAllRead",
    "InboxSeen",
  ]);
  for (const call of sent) {
    expect(call.query).not.toContain('productFilter: "jira"');
    expect(call.query).not.toContain('product: "jira"');
  }
});

test("unreadGroups reads per-group unread counts from groupSize and stops on a short page", async () => {
  let calls = 0;
  globalThis.fetch = (async (url: string | URL | Request) => {
    if (String(url).endsWith("/_edge/tenant_info")) return Response.json({ cloudId: "cloud-1" });
    calls++;
    return Response.json({
      data: {
        notifications: {
          notificationFeed: {
            pageInfo: { hasNextPage: true, endCursor: "cursor-1" },
            nodes: [
              { groupId: "g1", groupSize: 2, headNotification: { notificationId: "h1" } },
              { groupId: "g2", groupSize: 3, headNotification: { notificationId: "h2" } },
            ],
          },
        },
      },
    });
  }) as typeof fetch;

  const groups = await inbox.unreadGroups();
  expect(calls).toBe(1);
  expect(groups).toEqual([
    { id: "g1", head: "h1", count: 2 },
    { id: "g2", head: "h2", count: 3 },
  ]);
});

test("groupsToPrefetch prioritizes unread multi-item groups and caps read prefetch to one chunk", () => {
  const nodes = Array.from({ length: 20 }, (_, i) => ({
    groupId: `g${i}`,
    groupSize: i === 0 ? 1 : 3,
    readStates: i === 12 || i === 15 ? ["unread"] : ["read"],
  }));
  // Unread g12, g15 come first, then top read grouped nodes fill up to minTop (6), skipping g0 (size 1).
  expect(groupsToPrefetch(nodes)).toEqual(["g12", "g15", "g1", "g2", "g3", "g4"]);
});

test("first pages coalesce per category, share the warm read, and reuse its fresh result", async () => {
  using clock = spyOn(Date, "now");
  const now = Date.now();
  clock.mockReturnValue(now);
  const calls: string[] = [];
  const gateway = Promise.withResolvers<void>();
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).endsWith("/_edge/tenant_info")) return Response.json({ cloudId: "cloud-1" });
    const { operationName, variables } = JSON.parse(String(init?.body));
    calls.push(operationName === "InboxFeed" ? variables.category ?? "all" : operationName);
    await gateway.promise;
    return Response.json({ data: { notifications: { notificationFeed: { nodes: [] } } } });
  }) as typeof fetch;

  inbox.refreshKept();
  const all = inbox.firstPage();
  const direct = inbox.firstPage("direct");
  const watching = inbox.firstPage("watching");
  expect(inbox.firstPage()).toBe(all);
  expect(inbox.firstPage("direct")).toBe(direct);
  expect(inbox.firstPage("watching")).toBe(watching);
  gateway.resolve();
  const [page] = await Promise.all([all, direct, watching]);
  expect(calls.sort()).toEqual(["InboxUnread", "all", "direct", "watching"]);
  expect(await inbox.firstPage()).toBe(page);
  expect(calls).toHaveLength(4);

  clock.mockReturnValue(now + 3_001);
  await inbox.firstPage("direct");
  expect(calls).toHaveLength(5);
  expect(calls.at(-1)).toBe("direct");
});

test("a first page in flight across a write cannot replace the post-write kept page", async () => {
  const old = Promise.withResolvers<Response>();
  const began = Promise.withResolvers<void>();
  let direct = 0;
  const answer = (unseen: number) => Response.json({
    data: { notifications: { unseenNotificationCount: unseen, notificationFeed: { nodes: [] } } },
  });
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).endsWith("/_edge/tenant_info")) return Response.json({ cloudId: "cloud-1" });
    const { variables } = JSON.parse(String(init?.body));
    if (variables.category !== "direct") return answer(0);
    if (++direct === 1) {
      began.resolve();
      return old.promise;
    }
    return answer(2);
  }) as typeof fetch;
  const stale = inbox.firstPage("direct");
  await began.promise;
  await inbox.writing(async () => {});
  await inbox.firstPage(); // The write's warm read shares this request.
  const fresh = await inbox.firstPage("direct");
  expect(fresh.unseen).toBe(2);
  old.resolve(answer(1));
  expect((await stale).unseen).toBe(1);
  expect(inbox.keptFirstPage("direct")).toBe(fresh);
  expect(await inbox.firstPage("direct")).toBe(fresh);
  expect(direct).toBe(2);
});

test("two profiles load and cache their own inboxes with separate write permissions", async () => {
  const readOnly = createNotifications({
    auth: () => ({ site: "https://second.atlassian.net", email: "lee@example.com", token: "two" }),
    canWrite: () => false,
  });
  const requests: string[] = [];
  const respond = async (...[url, init]: Parameters<typeof fetch>) => {
    const { hostname, pathname } = new URL(String(url));
    const second = hostname === "second.atlassian.net";
    const cloudId = second ? "cloud-2" : "cloud-1";
    if (pathname === "/_edge/tenant_info") return Response.json({ cloudId });
    const { operationName, variables } = JSON.parse(String(init?.body));
    requests.push(operationName);
    expect(variables.ari).toBe(`ari:cloud:platform::site/${cloudId}`);
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      "Basic " + btoa(second ? "lee@example.com:two" : "sam@example.com:token"),
    );
    return Response.json({ data: { notifications: { unseenNotificationCount: second ? 2 : 1 } } });
  };
  globalThis.fetch = Object.assign(respond, { preconnect: realFetch.preconnect });

  const [first, second] = await Promise.all([inbox.firstPage("direct"), readOnly.firstPage("direct")]);
  expect([first.unseen, second.unseen]).toEqual([1, 2]);
  expect(inbox.keptFirstPage("direct")).toBe(first);
  expect(readOnly.keptFirstPage("direct")).toBe(second);
  await expect(readOnly.mark(["same-group"], true)).rejects.toThrow("Jira writes are disabled");
  await inbox.mark(["same-group"], true);
  expect(requests).toEqual(["InboxFeed", "InboxFeed", "InboxMark"]);
});
