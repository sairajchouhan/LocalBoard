import type { Page } from "@playwright/test";
import type { InboxContext } from "@/shared/inbox-context";
import { expect, test } from "./app";

/**
 * Opening a notification from Inbox paints the issue from the local mirror, then reads `/api/inbox/context` for the rest of
 * the notification's context (every pull request, the changelog's field changes). That read must not move the issue's title
 * or description: the card is mounted with what the row already carries, and the read only fills it in.
 */
const inboxLink = (page: Page) =>
  page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: /^Inbox/ });
const inboxRow = (page: Page, key: string) =>
  page.getByRole("region", { name: "Inbox" }).getByRole("link", { name: new RegExp(`^(Unread|Read) ${key} `) });
/** The issue title's top, in the viewport. */
const titleTop = (page: Page) => page.locator("#summary").evaluate((el) => el.getBoundingClientRect().top);
/** The description's top, so a card inserted under the title would show too. */
const descriptionTop = (page: Page) =>
  page.locator(".issue-detail-content").evaluate((el) => el.getBoundingClientRect().top);
const tops = async (page: Page) => ({ title: await titleTop(page), description: await descriptionTop(page) });

/** The context the app's server computes for TEST-1's mention. */
const mentionContext = (): InboxContext => {
  const at = new Date(Date.now() - 30 * 60_000).toISOString();
  return {
    kind: "jira",
    key: "TEST-1",
    currentStatus: "To Do",
    currentStatusCategory: "new",
    settled: false,
    prs: [
      { number: "#12", status: "open" },
      { number: "#9", status: "merged" },
    ],
    fieldDiffs: [
      { field: "Priority", before: "Medium", after: "High", actor: "Sam", at },
      { field: "Labels", before: "ui", after: "+payments", actor: "Sam", at },
    ],
    attachmentsAdded: 0,
    addedChildren: [],
    suppressedNoteIds: [],
    mention: { actor: "Alex", at, comment: "Can you check this?", repliedByMe: false, issueSettled: false },
    summaryLine: "Alex mentioned you: Can you check this?",
    stateBadge: { label: "Needs reply", tone: "accent" },
    actionHint: "Reply to Alex's mention.",
  };
};

/** Another row's context, so a pane that kept the last row's read would show it. */
const statusContext = (): InboxContext => {
  const at = new Date(Date.now() - 120 * 60_000).toISOString();
  return {
    kind: "jira",
    key: "TEST-3",
    currentStatus: "Doing",
    currentStatusCategory: "indeterminate",
    settled: false,
    prs: [{ number: "#3121", status: "open" }],
    fieldDiffs: [],
    attachmentsAdded: 0,
    addedChildren: [],
    suppressedNoteIds: [],
    milestone: {
      actor: "Sam",
      at,
      fromStatus: "Doing",
      toStatus: "Done",
      attachmentsAdded: 0,
      addedLinks: [],
      mergedCount: 1,
    },
    summaryLine: "Sam → Done",
    stateBadge: { label: "Doing", tone: "muted" },
  };
};

/** Answers the context read with the row's own context; the first TEST-1 read waits for `release`. */
async function contextReads(page: Page) {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let held = false;
  const keys: string[] = [];
  await page.route("**/api/inbox/context", async (route) => {
    const key = (route.request().postDataJSON() as { item?: { key?: string } } | null)?.item?.key ?? "";
    keys.push(key);
    const payload = key === "TEST-1" ? mentionContext() : key === "TEST-3" ? statusContext() : null;
    // The first read of the cold row arrives after the issue has painted, as a slow server's does.
    if (key === "TEST-1" && !held) {
      held = true;
      await gate;
    }
    await route.fulfill(
      payload
        ? { status: 200, contentType: "application/json", body: JSON.stringify(payload) }
        : { status: 204 },
    );
  });
  return { release, keys };
}

test("an inbox notification's context lands without moving the issue title or description", async ({ page, app }) => {
  const reads = await contextReads(page);
  await app.seed({ pullRequests: true });
  await inboxLink(page).click();
  await inboxRow(page, "TEST-1").click();

  const title = page.getByRole("textbox", { name: "Issue title" });
  await expect(title).toHaveValue("Rich browser fixture");
  // The card is already there, from the notification's own mention, before the read is answered.
  const card = page.locator("[data-inbox-jira-context]");
  await expect(card).toBeVisible();
  await expect(card).toContainText("Alex mentioned you");
  await expect.poll(() => reads.keys).toContain("TEST-1");
  const cold = await tops(page);

  reads.release();
  // The read fills in what only the mirror knows: both pull requests and the changelog's field changes.
  await expect(card).toContainText("#9 merged");
  await expect(card).toContainText("2 field changes");
  const enriched = await tops(page);
  console.log("cold context: title/description top before", cold, "after", enriched);
  expect(enriched).toEqual(cold);

  // The field changes stay expandable, on demand, where the layout may move.
  await page.getByRole("button", { name: /2 field changes/ }).click();
  await expect(card.locator("table")).toContainText("Priority");
  await expect(card.locator("table")).toContainText("High");
  await page.getByRole("button", { name: /2 field changes/ }).click();

  // Another row paints its own card at once, never the previous row's read.
  await inboxRow(page, "TEST-3").click();
  await expect(page.getByRole("textbox", { name: "Issue title" })).toHaveValue("Browser fixture 3");
  await expect(card).not.toContainText("Alex mentioned you");
  await expect(card).toContainText("Sam");

  // Back to the first row: its read is cached, so the card is complete without moving the issue again.
  await inboxRow(page, "TEST-1").click();
  await expect(page.getByRole("textbox", { name: "Issue title" })).toHaveValue("Rich browser fixture");
  await expect(card).toContainText("Alex mentioned you");
  await expect(card).not.toContainText("3121");
  await expect(card).toContainText("#9 merged");
  expect(await tops(page)).toEqual(enriched);
  // A warm row reads nothing again: the cached context fills the card.
  expect(reads.keys).toEqual(["TEST-1", "TEST-3"]);

  // Selecting two rows quickly leaves the second one's card, with no stale context from the first.
  await inboxRow(page, "TEST-3").click();
  await inboxRow(page, "TEST-1").click();
  await expect(page.getByRole("textbox", { name: "Issue title" })).toHaveValue("Rich browser fixture");
  await expect(card).not.toContainText("3121");
  await expect(card).toContainText("Alex mentioned you");
  expect(await tops(page)).toEqual(cold);
});
