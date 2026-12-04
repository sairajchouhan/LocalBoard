import { expect, test } from "bun:test";
import { createGitHubInbox, mergeGitHubInbox } from "./github-inbox";
import type { NotificationObservation } from "@/shared/notification-activity";

test("a GitHub review-request thread appears in Priority and conditional polling honors the provider interval", async () => {
  const observed: NotificationObservation[] = [];
  const headers: Headers[] = [];
  let now = 1000;
  const inbox = createGitHubInbox({
    token: async () => "fixture-token",
    record: (events) => observed.push(...events),
    health: () => {},
    changed: () => {},
    now: () => now,
    fetch: async (input, init) => {
      if (String(input).endsWith("/user")) return Response.json({ id: 15 });
      headers.push(new Headers(init?.headers));
      const responseHeaders = { "x-poll-interval": "90", "last-modified": "Tue, 01 Dec 2026 12:00:00 GMT" };
      if (headers.length > 1) return new Response(null, { status: 304, headers: responseHeaders });
      return Response.json([{
        id: "33",
        reason: "review_requested",
        unread: true,
        updated_at: "2026-12-01T12:00:00Z",
        repository: { full_name: "example/demo" },
        subject: { type: "PullRequest", title: "Improve search", url: "https://api.github.com/repos/example/demo/pulls/99" },
      }], { headers: responseHeaders });
    },
  });
  await inbox.poll();
  const page = mergeGitHubInbox({ items: [], more: false, unseen: 0, unread: [] }, inbox.rows(), "direct");
  expect(page.items[0]).toMatchObject({ category: "direct", url: "https://github.com/example/demo/pull/99", space: "example/demo" });
  expect(page.unread).toHaveLength(1);
  expect(observed).toHaveLength(1);
  now += 60_000;
  await inbox.poll();
  expect(headers).toHaveLength(1);
  now += 30_000;
  await inbox.poll();
  expect(headers[1]?.get("if-modified-since")).toBe("Tue, 01 Dec 2026 12:00:00 GMT");
  expect(observed).toHaveLength(1);
  expect(inbox.rows()).toHaveLength(1);
});
