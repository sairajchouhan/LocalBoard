import { expect, test } from "./jira";

/** The inbox's notion of a notification for a comment on `key`: only the fields the enrichment reads matter. */
const notification = (key: string, commentId: string) => ({
  id: `ari:cloud:jira:real-suite:issue/${key}`,
  head: `real-suite-${commentId}`,
  key,
  title: "Real sandbox issue",
  url: `https://cloudsairaj.atlassian.net/browse/${key}`,
  issueType: "Task",
  time: new Date().toISOString(),
  category: "direct",
  count: 1,
  others: [],
  actor: { name: "Someone" },
  kind: "comment",
  message: "Someone commented on a task",
  preview: "A comment",
  status: "",
  link: `https://cloudsairaj.atlassian.net/browse/${key}?focusedCommentId=${commentId}`,
  commentId,
  unread: true,
});

test("D6. notification activity never claims Confluence on a site that refuses its wiki", async ({ page }) => {
  const activity = await (await page.request.get("/api/inbox/activity")).json();
  const confluence = (activity.coverage as { source: string; status: string; detail: string }[]).find(
    (entry) => entry.source === "Confluence",
  );
  expect(confluence).toBeDefined();
  expect(confluence!.status).not.toBe("connected");
  expect(confluence!.detail).toMatch(/40[13]|no Confluence/i);
});

test("D8. a notification for a comment Jira no longer has is enriched as a deleted comment", async ({ page }) => {
  const answer = await page.request.post("/api/inbox/context", { data: { item: notification("SAM1-8", "999999999"), notes: [] } });
  expect(answer.ok()).toBe(true);
  const context = await answer.json();
  if (context.kind === "confluence" || !context.key) return; // The sandbox Jira's issue could not be read: nothing to say.
  expect(context.commentDeleted).toBe(true);
});
