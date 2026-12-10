import { expect, test } from "./app";
import type { Page } from "@playwright/test";

/**
 * Notification activity is a pager: every page it shows (the newest, and each Older one) re-reads itself on the 10 s tick,
 * and a page keeps the rows it showed while new events arrive above it, so nothing shifts or repeats at the seam.
 */
test.setTimeout(90_000);

const PAGE = 50;
const COVERAGE = [{ source: "Jira", checkedAt: 1, status: "connected", detail: "Watching the bell." }];

type Event = {
  sequence: number;
  source: "Jira";
  id: string;
  thread: string;
  occurredAt: string;
  seenAt: number;
  title: string;
  actor: string;
  message: string;
  preview: string;
  url: string;
  kind: string;
  decision: "Inbox only" | "desktop submitted";
  reason: string;
  repeats: number;
};

function event(sequence: number, decision: Event["decision"] = "Inbox only"): Event {
  return {
    sequence,
    source: "Jira",
    id: `note-${sequence}`,
    thread: `thread-${sequence}`,
    occurredAt: new Date(sequence * 1_000).toISOString(),
    seenAt: sequence * 1_000,
    title: `Event ${sequence}`,
    actor: "Priya",
    message: `Event ${sequence} arrived`,
    preview: "",
    url: "",
    kind: "mentioned",
    decision,
    reason: decision === "desktop submitted"
      ? "Browser accepted the desktop notification request."
      : "Received from the provider feed.",
    repeats: 0,
  };
}

/** The activity API over a head a test can advance, and an "older pages were re-read" flag it can flip. */
async function mockActivity(page: Page, head: { value: number; reread: boolean }, asked: string[]) {
  await page.route(/\/api\/inbox\/activity(\?|$)/, async (route) => {
    const before = new URL(route.request().url()).searchParams.get("before");
    asked.push(before ?? "newest");
    const rows = Array.from({ length: head.value }, (_, i) => event(head.value - i, head.reread && before ? "desktop submitted" : "Inbox only"))
      .filter((e) => before === null || e.sequence < Number(before));
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        events: rows.slice(0, PAGE),
        before: rows.length > PAGE ? rows[PAGE - 1]!.sequence : null,
        coverage: COVERAGE,
      }),
    });
  });
}

const rows = (page: Page) => page.locator("ol > li");
/** Each event's title line (its link or bold name), in page order. */
const titles = (page: Page) =>
  rows(page).evaluateAll((events) => events.map((event) => (event.querySelector("a, strong")?.textContent ?? "").trim()));
const firstTitle = async (page: Page) => (await titles(page))[0];

test("an Older page of Notification activity re-reads itself and keeps its rows in place", async ({ page, app, fixtureUrl }) => {
  await app.seed({ writable: true });
  const head = { value: 130, reread: false };
  const asked: string[] = [];
  await mockActivity(page, head, asked);
  await page.goto(`${fixtureUrl}/inbox?activity=1`);
  await expect(rows(page)).toHaveCount(PAGE);

  // Page 2: events 80..31, below the newest page's 130..81.
  await page.getByRole("button", { name: "Older" }).click();
  await expect.poll(() => firstTitle(page)).toBe("Event 80");
  await expect(rows(page)).toHaveCount(PAGE);
  const shown = await titles(page);
  const count = asked.filter((cursor) => cursor === "81").length;

  // The page re-reads itself: the second read of the same cursor says a notification was submitted for it, and the page shows it.
  head.reread = true;
  await expect
    .poll(() => asked.filter((cursor) => cursor === "81").length, { timeout: 20_000 })
    .toBeGreaterThan(count);
  await expect(rows(page).first()).toContainText("Browser accepted the desktop notification request.", { timeout: 10_000 });
  // Re-reading moved nothing: the same 50 rows, in the same order.
  expect(await titles(page)).toEqual(shown);

  // A new event above page 1 arrives; page 2 keeps exactly the rows it had (no duplicate of page 1's last row, no slip).
  head.value = 131;
  const rereads = asked.filter((cursor) => cursor === "81").length;
  await expect
    .poll(() => asked.filter((cursor) => cursor === "81").length, { timeout: 20_000 })
    .toBeGreaterThan(rereads);
  await expect(rows(page)).toHaveCount(PAGE);
  expect(await titles(page)).toEqual(shown);

  // One step past: the newest page is live again (it has the event that arrived), and paging back lands flush on page 2.
  await page.getByRole("button", { name: "Newer" }).click();
  await expect.poll(() => firstTitle(page)).toBe("Event 131");
  await expect(rows(page)).toHaveCount(PAGE);
  expect((await titles(page)).at(-1)).toBe("Event 82");
  await page.getByRole("button", { name: "Older" }).click();
  await expect.poll(() => firstTitle(page)).toBe("Event 81");
  await expect(rows(page)).toHaveCount(PAGE);
  expect((await titles(page)).at(-1)).toBe("Event 32");
});

test("the newest page of Notification activity keeps refreshing every 10s", async ({ page, app, fixtureUrl }) => {
  await app.seed({ writable: true });
  const head = { value: 120, reread: false };
  const asked: string[] = [];
  await mockActivity(page, head, asked);
  await page.goto(`${fixtureUrl}/inbox?activity=1`);
  await expect(rows(page)).toHaveCount(PAGE);
  await expect.poll(() => asked.filter((cursor) => cursor === "newest").length, { timeout: 20_000 }).toBeGreaterThan(1);
  expect(await firstTitle(page)).toBe("Event 120");
});
