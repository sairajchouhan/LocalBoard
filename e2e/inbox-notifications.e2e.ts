import type { Page } from "@playwright/test";
import { expect, test, type App } from "./app";

/** The groups Jira's bell holds unread now, as the fixture's feed lists them. */
const jiraUnread = async (fixtureUrl: string) => {
  const feed = (await (await fetch(`${fixtureUrl}/api/inbox`)).json()) as { unread: { id: string }[] };
  return feed.unread.map((u) => u.id).sort();
};
const group = (n: number) => `ari:cloud:jira:fixture:issue/${n}`;
/** Every inbox write Jira received from the app since the seed, in order. */
const inboxWrites = async (app: App) =>
  (await app.requests())
    .filter((r) => r.method === "POST" && r.path === "/api/inbox")
    .map((r) => r.body as { action: string; groups?: string[] });
const inboxLink = (page: Page) => page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: /^Inbox/ });
const row = (page: Page, state: "Read" | "Unread", key: string) =>
  page.getByRole("region", { name: "Inbox" }).getByRole("link", { name: new RegExp(`^${state} ${key} `) });

test("52. the inbox lists notifications, and opening one marks it read in Jira", async ({ page, app, fixtureUrl }) => {
  await app.seed({ writable: true });
  await inboxLink(page).click();

  for (const key of ["TEST-2", "TEST-1", "TEST-3", "TEST-6", "OUT-9"]) await expect(row(page, "Unread", key)).toBeVisible();
  for (const key of ["TEST-4", "TEST-5"]) await expect(row(page, "Read", key)).toBeVisible();
  await expect(page.getByRole("heading", { name: "No notification selected" })).toBeVisible();
  await expect(inboxLink(page)).toHaveAccessibleName("Inbox 5");

  await row(page, "Unread", "TEST-1").click();

  await expect(page.getByRole("textbox", { name: "Issue title" })).toHaveValue("Rich browser fixture");
  await expect(row(page, "Read", "TEST-1")).toBeVisible();
  await expect(inboxLink(page)).toHaveAccessibleName("Inbox 4");
  await expect.poll(() => jiraUnread(fixtureUrl)).toEqual([2, 3, 6, 9].map(group).sort());
  expect(await inboxWrites(app)).toContainEqual({ action: "read", groups: [group(1)] });

  await page.reload();
  await expect(row(page, "Read", "TEST-1")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Issue title" })).toHaveValue("Rich browser fixture");
  await expect(inboxLink(page)).toHaveAccessibleName("Inbox 4");

  await page.getByRole("button", { name: "Delete notification", exact: true }).click();
  await expect(row(page, "Read", "TEST-1")).toHaveCount(0);
  await expect(row(page, "Read", "TEST-4")).toBeVisible();
});

test("52. a notification marked unread offline stays unread, and Jira gets it once the browser is back online", async ({ page, app, fixtureUrl }) => {
  await app.seed({ writable: true });
  await inboxLink(page).click();
  await row(page, "Read", "TEST-4").click();
  await expect(page.getByRole("textbox", { name: "Issue title" })).toBeVisible();
  const unreadWrites = async () => (await inboxWrites(app)).filter((w) => w.action === "unread");

  await page.context().setOffline(true);
  await page.keyboard.press("u");

  // Linear keeps the mark and queues the write (startup-entry `CF.markAllAsUnread`: `markAsUnread()` then a plain `save()`).
  await expect(row(page, "Unread", "TEST-4")).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(row(page, "Unread", "TEST-4")).toBeVisible();
  await expect(page.getByText("Update failed")).toHaveCount(0);
  expect(await unreadWrites()).toEqual([]);

  await page.context().setOffline(false);
  await expect.poll(unreadWrites).toEqual([{ action: "unread", groups: [group(4)] }]);
  await expect.poll(() => jiraUnread(fixtureUrl)).toContain(group(4));

  await page.reload();
  await expect(row(page, "Unread", "TEST-4")).toBeVisible();
  expect(await unreadWrites()).toEqual([{ action: "unread", groups: [group(4)] }]);
});

test("52. a mark made while the server can't reach Jira stays, and goes again until Jira takes it once", async ({ page, app, fixtureUrl }) => {
  // With the server on this machine, a dropped connection reaches the server but not Jira: it answers 503 `retry`.
  await app.seed({ writable: true, inboxNoAnswer: 1 });
  await inboxLink(page).click();
  await row(page, "Read", "TEST-4").click();
  await expect(page.getByRole("textbox", { name: "Issue title" })).toBeVisible();
  const unreadWrites = async () =>
    (await app.requests())
      .filter((r) => r.method === "POST" && r.path === "/api/inbox" && (r.body as { action: string }).action === "unread")
      .map((r) => ({ status: r.status, body: r.body }));

  await page.keyboard.press("u");

  await expect.poll(unreadWrites).toEqual([{ status: 503, body: { action: "unread", groups: [group(4)] } }]);
  await expect(row(page, "Unread", "TEST-4")).toBeVisible();
  await expect(page.getByText("Update failed")).toHaveCount(0);
  await expect
    .poll(unreadWrites, { timeout: 10_000 })
    .toEqual([
      { status: 503, body: { action: "unread", groups: [group(4)] } },
      { status: 200, body: { action: "unread", groups: [group(4)] } },
    ]);
  await expect.poll(() => jiraUnread(fixtureUrl)).toContain(group(4));
  await expect(row(page, "Unread", "TEST-4")).toBeVisible();
});

test("53. mark all as read offline, then undo offline: each reaches Jira once the browser is back online", async ({ page, app, fixtureUrl }) => {
  await app.seed({ writable: true });
  const before = [1, 2, 3, 6, 9].map(group).sort();
  await inboxLink(page).click();
  await expect(row(page, "Unread", "TEST-1")).toBeVisible();
  const writesOf = async (action: string) => (await inboxWrites(app)).filter((w) => w.action === action);

  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Notification actions" }).click();
  await page.getByRole("menuitem", { name: /Mark all as read/ }).click();
  for (const key of ["TEST-2", "TEST-1", "TEST-3", "TEST-6", "OUT-9"]) await expect(row(page, "Read", key)).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(row(page, "Read", "TEST-1")).toBeVisible();
  await expect(page.getByText("Update failed")).toHaveCount(0);
  await page.context().setOffline(false);
  await expect.poll(() => jiraUnread(fixtureUrl)).toEqual([]);
  expect(await writesOf("read-all")).toEqual([{ action: "read-all" }]);

  await page.context().setOffline(true);
  await page.keyboard.press("z");
  for (const key of ["TEST-2", "TEST-1", "TEST-3", "TEST-6", "OUT-9"]) await expect(row(page, "Unread", key)).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.getByText("Update failed")).toHaveCount(0);
  expect(await writesOf("unread")).toEqual([]);
  await page.context().setOffline(false);
  await expect.poll(() => jiraUnread(fixtureUrl)).toEqual(before);
  expect(await writesOf("read-all")).toEqual([{ action: "read-all" }]);
});

test("53. mark all as read, then undo, and Jira receives both", async ({ page, app, fixtureUrl }) => {
  await app.seed({ writable: true });
  const before = [1, 2, 3, 6, 9].map(group).sort();
  await inboxLink(page).click();
  await expect(row(page, "Unread", "TEST-1")).toBeVisible();
  await expect(page.locator('link[rel="icon"][data-unread-favicon]')).toHaveCount(1);
  expect(await jiraUnread(fixtureUrl)).toEqual(before);

  await page.getByRole("button", { name: "Notification actions" }).click();
  await page.getByRole("menuitem", { name: /Mark all as read/ }).click();

  for (const key of ["TEST-2", "TEST-1", "TEST-3", "TEST-6", "OUT-9"]) await expect(row(page, "Read", key)).toBeVisible();
  await expect(inboxLink(page)).toHaveAccessibleName("Inbox");
  await expect(page.locator('link[rel="icon"][data-unread-favicon]')).toHaveCount(0);
  await expect(page.locator('link[rel="icon"]:not([data-unread-favicon])').first()).toBeAttached();
  await expect.poll(() => jiraUnread(fixtureUrl)).toEqual([]);
  expect(await inboxWrites(app)).toContainEqual({ action: "read-all" });

  await page.keyboard.press("z");

  for (const key of ["TEST-2", "TEST-1", "TEST-3", "TEST-6", "OUT-9"]) await expect(row(page, "Unread", key)).toBeVisible();
  await expect(inboxLink(page)).toHaveAccessibleName("Inbox 5");
  await expect(page.locator('link[rel="icon"][data-unread-favicon]')).toHaveCount(1);
  await expect.poll(() => jiraUnread(fixtureUrl)).toEqual(before);
  expect((await inboxWrites(app)).filter((s) => s.action === "unread").flatMap((s) => s.groups!).sort()).toEqual(before);

  await page.reload();
  for (const key of ["TEST-2", "TEST-1", "TEST-3", "TEST-6", "OUT-9"]) await expect(row(page, "Unread", key)).toBeVisible();
  await expect(page.getByRole("heading", { name: "No notification selected" })).toBeVisible();
  await expect(inboxLink(page)).toHaveAccessibleName("Inbox 5");
});

test("54. a new notification arrives live and the badge updates", async ({ page, app }) => {
  await app.seed({ writable: true });
  await expect(page.getByRole("grid", { name: "Todo" }).getByRole("row").first()).toBeVisible();
  await expect(inboxLink(page)).toHaveAccessibleName("Inbox 5");

  // Group 7 holds no notification yet, so this one adds an unread group rather than replacing one.
  await app.pushInbox({ n: 7, key: "TEST-7", title: "Arrived live", message: "Priya assigned a task to you" });

  await expect(inboxLink(page)).toHaveAccessibleName("Inbox 6");
  await inboxLink(page).click();
  await expect(row(page, "Unread", "TEST-7")).toBeVisible();
  await expect(row(page, "Unread", "TEST-7")).toContainText("Priya assigned the task to you");
  await expect(page.getByRole("heading", { name: "No notification selected" })).toBeVisible();
});

test("55. a comment notification opens the issue at that comment", async ({ page, app }) => {
  await app.seed({ writable: true, threadedComments: true });
  // A long description puts the comments below the fold, so only the jump to the comment brings it into view.
  await app.changeInJira({
    key: "TEST-4",
    description: Array.from({ length: 40 }, (_, i) => `Made-up paragraph ${i + 1} that pushes the activity down.`).join("\n\n"),
  });
  await inboxLink(page).click();

  await row(page, "Read", "TEST-4").click();

  await expect(page.getByRole("textbox", { name: "Issue title" })).toHaveValue("Browser fixture 4");
  await expect(page.getByText("Made-up paragraph 40 that pushes the activity down.", { exact: true })).toBeAttached();
  await expect(page.getByText("Reply made in Jira")).toBeInViewport();
  await expect(page.getByText("Made-up paragraph 1 that pushes the activity down.", { exact: true })).not.toBeInViewport();
  expect(new URL(page.url()).hash).toBe("#comment-10101");
});

test("58. a cold notification click opens the exact issue and comment from its URL alone", async ({ page, app, fixtureUrl }) => {
  await app.seed({ writable: true, threadedComments: true });
  // A long description puts the comments below the fold, so only the jump to the comment brings it into view.
  await app.changeInJira({
    key: "TEST-4",
    description: Array.from({ length: 40 }, (_, i) => `Made-up paragraph ${i + 1} that pushes the activity down.`).join("\n\n"),
  });

  // The notification worker opens this URL when no window shows the profile: the exact target is the URL, not worker
  // memory, so a restarted worker, and a second click of its own, still land here.
  const target = { id: group(4), key: "TEST-4", head: "fixture-4-1560", commentId: "10101", unread: true };
  await page.goto(`${fixtureUrl}/inbox#push=${encodeURIComponent(JSON.stringify(target))}`);

  await expect(page.getByRole("textbox", { name: "Issue title" })).toHaveValue("Browser fixture 4");
  await expect(page.getByText("Reply made in Jira")).toBeInViewport();
  expect(new URL(page.url()).hash).toBe("#comment-10101");
  // The page consumed the hand-off: reloading does not reopen it.
  expect(new URL(page.url()).hash).not.toContain("push=");
});

test("52. a mark Jira couldn't answer survives a page reload and still reaches Jira once", async ({ page, app, fixtureUrl }) => {
  await app.seed({ writable: true, inboxNoAnswer: 2 });
  await inboxLink(page).click();
  await row(page, "Read", "TEST-4").click();
  await expect(page.getByRole("textbox", { name: "Issue title" })).toBeVisible();
  const unreadWrites = async () =>
    (await app.requests())
      .filter((r) => r.method === "POST" && r.path === "/api/inbox" && (r.body as { action: string }).action === "unread")
      .map((r) => r.status);

  await page.keyboard.press("u");
  await expect.poll(unreadWrites).toEqual([503]);
  await expect(row(page, "Unread", "TEST-4")).toBeVisible();

  // Reload while Jira is still unreachable (second 503): the mark stays unread and retries after reload until 200.
  await page.reload();
  await expect(row(page, "Unread", "TEST-4")).toBeVisible();
  await expect.poll(unreadWrites, { timeout: 10_000 }).toEqual([503, 503, 200]);
  await expect.poll(() => jiraUnread(fixtureUrl)).toContain(group(4));

  await page.reload();
  await expect(row(page, "Unread", "TEST-4")).toBeVisible();
});

test("52. offline status shows Linear's Offline count across inbox marks and issue edits", async ({ page, app, fixtureUrl }) => {
  await app.seed({ writable: true, jiraEdits: true });
  await inboxLink(page).click();
  await row(page, "Read", "TEST-4").click();
  await expect(page.getByRole("textbox", { name: "Issue title" })).toBeVisible();
  const offlineStatus = page.getByRole("contentinfo").getByRole("button", { name: /^Offline/ });
  const saveStatus = page.getByRole("status", { name: "Jira save status" });

  await page.context().setOffline(true);
  await expect(offlineStatus).toHaveText("Offline");

  await page.keyboard.press("u");
  await expect(row(page, "Unread", "TEST-4")).toBeVisible();
  await expect(offlineStatus).toHaveText("Offline 1");
  await expect(saveStatus).toHaveAttribute("data-jira-pending", "1");

  await page.keyboard.press("p");
  await page.getByRole("menuitem", { name: /High/ }).click();
  await expect(offlineStatus).toHaveText("Offline 2");
  await expect(saveStatus).toHaveAttribute("data-jira-pending", "2");

  await page.context().setOffline(false);
  await expect(offlineStatus).toHaveCount(0);
  await expect(saveStatus).toHaveText("Saved to Jira", { timeout: 10_000 });
  await expect.poll(() => jiraUnread(fixtureUrl)).toContain(group(4));
  await expect.poll(async () => (await app.jiraIssue("TEST-4")).issue.priority).toBe("High");
});

test("52. opening the inbox offline with no cached feed shows Linear's Network error and Retry loads it back online", async ({ page, app }) => {
  // Block GET /api/inbox before the first fetch completes so no feed is cached locally.
  await page.route("**/api/inbox*", (route) => route.abort("internetdisconnected"));
  await app.seed({ writable: true });
  await expect(page.getByRole("grid", { name: "Todo" }).getByRole("row").first()).toBeVisible();

  await inboxLink(page).click();
  await expect(page.getByRole("heading", { name: "Network error" })).toBeVisible();
  await expect(page.getByText("Something might be wrong with your internet connection.")).toBeVisible();
  await expect(page.getByText("Failed to fetch")).toHaveCount(0);

  await page.unroute("**/api/inbox*");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(row(page, "Unread", "TEST-1")).toBeVisible();
});

test("56. a page notification's pane scrolls through every grouped update, each comment whole", async ({ page, app }) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await app.seed({ inboxPage: 25 });
  await inboxLink(page).click();
  await page.getByRole("region", { name: "Inbox" }).getByRole("link", { name: /^Read Made-up design notes / }).click();
  await page.getByRole("button", { name: "Show grouped notifications" }).click();
  const more = page.getByRole("button", { name: "Show more" });
  const notes = page.getByRole("list", { name: "Notifications on this issue" }).getByRole("listitem");
  // "Show more" reads as "Loading…" while a later page is fetched.
  await expect(async () => {
    if (await more.isVisible()) await more.click();
    await expect(notes).toHaveCount(25, { timeout: 500 });
  }).toPass();

  // Linear's pane is the document itself (Inbox `documentId` → DocumentInboxView), a page that scrolls; a wheel over it
  // reaches the last update.
  const last = notes.last();
  await expect(last).not.toBeInViewport();
  await page.getByRole("heading", { name: "Made-up design notes" }).hover();
  for (let i = 0; i < 40 && !(await last.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight)); i++)
    await page.mouse.wheel(0, 600);
  await expect(last).toBeInViewport();
  // A long reply reads whole, as a comment in Linear's thread, not cut to three lines.
  const reply = notes.nth(1).locator("[data-comment-card] > div");
  await expect(reply).toContainText("Made-up note 2");
  expect(await reply.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
});

test("57. a notification that only says a work item was updated names the change from the issue's history", async ({ page, app }) => {
  const at = (ms: number) => new Date(Date.now() - ms).toISOString();
  const sam = { id: "sam", name: "Sam" };
  await app.seed({
    history: {
      "TEST-2": [
        { id: "h1", at: at(3 * 3_600_000), actor: sam, items: [{ field: "priority", fieldId: "priority", from: "3", fromText: "Medium", to: "2", toText: "High" }] },
        // Jira writes the change a moment before its notification (TEST-2's head, 5 minutes ago).
        { id: "h2", at: at(5 * 60_000 + 400), actor: sam, items: [{ field: "Component", fieldId: "components", from: null, fromText: null, to: "10500", toText: "Payments" }] },
      ],
    },
  });
  await inboxLink(page).click();
  const test2 = row(page, "Unread", "TEST-2");
  await expect(test2).toContainText("Sam added component Payments");
  await expect(test2).toHaveAccessibleName(/Sam added component Payments/);
  await expect(row(page, "Unread", "OUT-9")).toContainText("Sam updated a task");
  // Rows read the history of mirrored issues only: one read for TEST-2, none for OUT-9 outside the mirror.
  const historyReads = async () =>
    (await app.requests()).filter((r) => r.method === "GET" && r.path.endsWith("/history")).map((r) => r.path);
  expect(await historyReads()).toEqual(["/api/issues/TEST-2/history"]);
});

test("D1. a notification whose issue was deleted in Jira becomes the notification, not a live issue", async ({ page, app, fixtureUrl }) => {
  await app.seed({ writable: true });
  await inboxLink(page).click();
  await row(page, "Unread", "TEST-1").click();
  await expect(page.getByRole("textbox", { name: "Issue title" })).toHaveValue("Rich browser fixture");

  await app.changeInJira({ key: "TEST-1", delete: true });

  // The pane says why, with no issue page and no composer behind it, and no reload needed.
  await expect(page.getByText("Jira has no such issue, or you can't see it. It may have been deleted.")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Issue title" })).toHaveCount(0);
  // The issue left the mirror too, not only the pane.
  await expect
    .poll(async () => {
      const issues = (await (await fetch(`${fixtureUrl}/api/issues`)).json()) as { key: string }[];
      return issues.some((issue) => issue.key === "TEST-1");
    })
    .toBe(false);
});

test("D8. a comment deleted after Jira sent its notification says so, and opens no missing anchor", async ({ page, app }) => {
  // Jira keeps the notification of a comment its author deleted afterwards; the issue's comments are the only word on it.
  // The row's enrichment is what says so, so every feed read here carries it (the server computes it in the same words).
  await page.route("**/api/inbox*", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const body = (await response.json()) as { items?: { id: string }[] };
    body.items = (body.items ?? []).map((item) =>
      item.id === group(4) ? { ...item, enrichment: { commentDeleted: true } } : item,
    );
    await route.fulfill({ response, body: JSON.stringify(body) });
  });
  await app.seed({ writable: true });
  await app.pushInbox({
    n: 4,
    key: "TEST-4",
    title: "Browser fixture 4",
    type: "comment",
    message: "Sam commented on a task",
    comment: "Looks good to me",
    commentId: "99999",
  });
  await inboxLink(page).click();

  const deleted = row(page, "Unread", "TEST-4");
  await expect(deleted).toContainText("Sam commented (comment deleted)");
  await expect(deleted).not.toContainText("Looks good to me");

  await deleted.click();
  await expect(page.getByRole("textbox", { name: "Issue title" })).toHaveValue("Browser fixture 4");
  expect(new URL(page.url()).hash).not.toContain("#comment-");
});


test("8. unread-only holds every unread row Jira counts, not just the first page", async ({ page, app }) => {
  await app.seed({ writable: true, inboxExtra: 40, inboxExtraUnread: true });
  await inboxLink(page).click();
  // 5 fixture rows and the 40 older ones, more than the 20 rows of a page.
  await expect(page.getByRole("heading", { name: "No notification selected" })).toBeVisible();

  await page.getByRole("button", { name: "Show unreads only" }).click();

  const unread = page.getByRole("region", { name: "Inbox" }).getByRole("link", { name: /^Unread / });
  await expect(unread).toHaveCount(45);
  await expect(inboxLink(page)).toHaveAccessibleName("Inbox 45");
});

test("45. a read write that cancels a page read never leaves the inbox loading forever", async ({ page, app }) => {
  // Every feed read takes 400 ms and the read-all write 1 s, so the write's cancellation lands on a page read in flight.
  await app.seed({ writable: true, inboxExtra: 40, inboxDelay: 400, inboxWriteDelays: [1_000] });
  await inboxLink(page).click();
  await expect(row(page, "Unread", "TEST-1")).toBeVisible();
  const list = page.locator('[data-scroll-restoration-id="inbox-list"]');
  const toEnd = () => list.evaluate((el) => void (el.scrollTop = el.scrollHeight));

  await toEnd();
  await page.getByRole("button", { name: "Notification actions" }).click();
  await page.getByRole("menuitem", { name: /Mark all as read/ }).click();
  await toEnd();

  await page.getByRole("button", { name: "Show unreads only" }).click();
  await expect(page.getByText("No unreads")).toBeVisible();
  await expect(page.getByText("Loading notifications…")).toHaveCount(0);

  // The cancelled page read left nothing waiting: the end of the list still brings the older pages in.
  await page.getByRole("button", { name: "Show read" }).click();
  await expect
    .poll(async () => {
      await toEnd();
      return page.locator("[data-inbox-row]").count();
    })
    .toBeGreaterThan(40);
  await expect(row(page, "Read", "OLD-40")).toBeVisible();
});

test("53. undo after mark all as read brings the count back at once, while Jira's bell still reads empty", async ({ page, app, fixtureUrl }) => {
  await app.seed({ writable: true });
  await inboxLink(page).click();
  await expect(row(page, "Unread", "TEST-1")).toBeVisible();
  await expect(inboxLink(page)).toHaveAccessibleName("Inbox 5");

  await page.getByRole("button", { name: "Notification actions" }).click();
  await page.getByRole("menuitem", { name: /Mark all as read/ }).click();
  await expect(inboxLink(page)).toHaveAccessibleName("Inbox");

  // Jira applies a read-all in its own time, and its bell page can still answer with every group read after it: from the undo
  // on, every feed read answers the page from before the undo, until the test lets it through.
  const stale = (await (await fetch(`${fixtureUrl}/api/inbox`)).json()) as unknown;
  let lagging = false;
  await page.route("**/api/inbox**", async (route) => {
    if (!lagging || route.request().method() !== "GET") return route.fallback();
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(stale) });
  });

  lagging = true;
  await page.keyboard.press("z");
  await expect
    .poll(async () => (await inboxWrites(app)).filter((w) => w.action === "unread").length, { timeout: 5_000 })
    .toBeGreaterThan(0);
  // The badge is back while Jira's page still reads as it did before the undo.
  for (const key of ["TEST-2", "TEST-1", "TEST-3", "TEST-6", "OUT-9"]) await expect(row(page, "Unread", key)).toBeVisible();
  await expect(inboxLink(page)).toHaveAccessibleName("Inbox 5");

  // Once the bell catches up, the count is Jira's again and still right.
  lagging = false;
  await page.reload();
  await expect(inboxLink(page)).toHaveAccessibleName("Inbox 5");
});

test("11. the display options carry no Show read toggle: the header eye is the only switch", async ({ page, app }) => {
  await app.seed({ writable: true });
  await inboxLink(page).click();
  await page.getByRole("button", { name: "Display options" }).click();
  const display = page.getByRole("dialog", { name: "Display options" });
  await expect(display).toBeVisible();
  await expect(display.getByText("Show read", { exact: true })).toHaveCount(0);
  for (const label of ["Enable priority inbox", "Group unreads by", "Ordering", "Show snoozed", "Show unread first"])
    await expect(display.getByText(label, { exact: true })).toBeVisible();
  // The eye is the switch, and the panel follows it.
  await page.getByRole("button", { name: "Display options" }).press("Escape");
  await page.getByRole("button", { name: "Show unreads only" }).click();
  await expect(page.getByRole("button", { name: "Show read" })).toBeVisible();
});

test("63. the notification activity names each actor once", async ({ page, app, fixtureUrl }) => {
  await app.seed();
  // Reading the inbox is what the activity page records; then it lists what it saw.
  await inboxLink(page).click();
  await page.goto(`${fixtureUrl}/inbox?activity=1`);
  await expect(page.getByRole("heading", { name: "Notification activity" })).toBeVisible();
  const lines = page.locator("ol > li p");
  await expect(lines.filter({ hasText: "commented on a task" }).first()).toBeVisible();
  await expect(page.getByText(/Sam Sam|Kim Kim/)).toHaveCount(0);
  await expect(lines.getByText("Sam commented on a task", { exact: true }).first()).toBeVisible();
});

test("62. a Jira reply reads as a reply, and its pane names the comment it answered", async ({ page, app }) => {
  await app.seed();
  // The server seeds a row's reply summary and answers its pane context; both are mocked here, as the fixture keeps no
  // enrichment pipeline. TEST-4's comment is the reply in the fixture's threaded issue.
  await page.route("**/api/inbox", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const res = await route.fetch();
    const json = (await res.json()) as { items?: any[] };
    json.items = (json.items ?? []).map((it) =>
      it.key === "TEST-4" ? { ...it, enrichment: { reply: { toYou: true, author: "Alex", comment: "Looks good to me" } } } : it,
    );
    await route.fulfill({ response: res, body: JSON.stringify(json) });
  });
  await page.route("**/api/inbox/context", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        kind: "jira",
        key: "OUT-9",
        settled: false,
        prs: [],
        fieldDiffs: [],
        attachmentsAdded: 0,
        addedChildren: [],
        suppressedNoteIds: [],
        reply: { actor: "Kim", toYou: false, author: "Alex", comment: "Should this ship?" },
      }),
    }),
  );
  await app.pushInbox({
    n: 9,
    key: "OUT-9",
    title: "Outside the mirror",
    type: "updated",
    message: "Kim commented on a task",
    comment: "Yes, with the flag",
    commentId: "500",
  });
  await inboxLink(page).click();
  // The row words the reply as Linear does, from the server's seeded summary.
  await expect(row(page, "Read", "TEST-4")).toContainText("Sam replied: Looks good to me");
  await expect(row(page, "Read", "TEST-4")).not.toContainText("Sam commented");
  await expect(row(page, "Read", "TEST-4")).toHaveAccessibleName(/Sam replied: Looks good to me/);
  // A pane without the issue in the mirror names the comment that was answered.
  await row(page, "Unread", "OUT-9").click();
  const pane = page.locator("[data-inbox-notification-pane]");
  await expect(pane).toContainText("Kim replied to Alex's comment");
  await expect(pane).toContainText("Should this ship?");
});

test("61. a status change names the new status, and the row still carries the whole move", async ({ page, app }) => {
  await app.seed();
  await inboxLink(page).click();
  const test3 = row(page, "Unread", "TEST-3");
  await expect(test3).toContainText("Moved to Done by Sam");
  await expect(test3).not.toContainText("→");
  // Jira's both names stay on the row: the hover title of its sentence, and the status icon's own.
  await expect(test3.getByText("Moved to Done by Sam")).toHaveAttribute("title", "Doing → Done");
});

test("60. a mention Jira put in the description says where it was, with no dangling colon", async ({ page, app }) => {
  await app.seed();
  await app.pushInbox({
    n: 3,
    key: "TEST-3",
    title: "Browser fixture 3",
    type: "mentioned",
    message: "Sam mentioned you on a task",
  });
  await inboxLink(page).click();
  const test3 = row(page, "Unread", "TEST-3");
  await expect(test3).toContainText("Sam mentioned you in the task description");
  await expect(test3).not.toContainText("mentioned you:");
});

test("59. a time tracking change reads with Jira's own field names, never their ids", async ({ page, app }) => {
  const at = (ms: number) => new Date(Date.now() - ms).toISOString();
  const sam = { id: "sam", name: "Sam" };
  const time = (field: string) => ({ field, fieldId: field, from: null, fromText: null, to: "10800", toText: "3h" });
  await app.seed({
    history: {
      "TEST-2": [{ id: "h1", at: at(5 * 60_000 + 400), actor: sam, items: [time("timeoriginalestimate"), time("timeestimate")] }],
    },
  });
  await inboxLink(page).click();
  const test2 = row(page, "Unread", "TEST-2");
  await expect(test2).toContainText("Sam set the original estimate to 3h and set the remaining estimate to 3h");
  await expect(test2).toHaveAccessibleName(/set the original estimate to 3h/);
  await expect(test2).not.toContainText("timeoriginalestimate");
  await expect(test2).not.toContainText("timeestimate");
});
