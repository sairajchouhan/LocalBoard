import { expect, test } from "./app";
import type { Locator, Page } from "@playwright/test";

/**
 * Linear's multi-select label rows, action by action, measured on the live app (Issue Properties › Labels and the card's
 * label badge, 2026-12-10). A plain click on a row and Enter both toggle the label and close the menu; the row's checkbox,
 * Space, Shift+Enter, Cmd/Ctrl+Enter and a Shift, Cmd, Ctrl or Alt held on the click all toggle the label and leave the menu
 * open, its search text kept. These journeys hold our picker to that table, with the menu's box held by nothing: a toggle
 * that adds an issue's first label (or removes its last) replaces the Properties row the menu opened from.
 */

const LABELS = ["alpha", "bravo", "charlie", "delta"];

/** Opens an issue from its Todo card, then rests the pointer on the title so shortcuts act on the open issue, not a card. */
async function openIssue(page: Page, key: string, title: string) {
  await page
    .getByRole("grid", { name: "Todo" })
    .getByRole("row", { name: `${key} ${title}`, exact: true })
    .getByText(title, { exact: true })
    .click();
  const titleBox = page.getByRole("textbox", { name: "Issue title" });
  await expect(titleBox).toHaveValue(title);
  await titleBox.hover();
  return page.getByRole("complementary").filter({ has: titleBox });
}

type Box = { left: number; top: number; right: number };

/** The whole box a toggle must not move: both edges and the top. */
async function boxOf(menu: Locator): Promise<Box> {
  const box = await menu.boundingBox();
  if (!box) throw new Error("The menu is not laid out");
  return { left: Math.round(box.x), top: Math.round(box.y), right: Math.round(box.x + box.width) };
}

function expectHeld(now: Box, opened: Box, when: string) {
  expect(Math.abs(now.left - opened.left), `menu left ${when}`).toBeLessThanOrEqual(1);
  expect(Math.abs(now.top - opened.top), `menu top ${when}`).toBeLessThanOrEqual(1);
  expect(Math.abs(now.right - opened.right), `menu right ${when}`).toBeLessThanOrEqual(1);
}

const rowOf = (menu: Locator, label: string) => menu.locator(`[data-label="${label}"]`);
const focusedRow = (menu: Locator) => menu.locator('[role^="menuitem"][data-focused="true"]');
const search = (menu: Locator) => menu.locator("input").first();

/** Filters the picker to exactly `label`, whose row is then the only one listed and so the highlighted one. */
async function filterTo(menu: Locator, label: string) {
  await search(menu).fill(label);
  await expect(search(menu)).toHaveValue(label);
  await expect(focusedRow(menu)).toHaveAttribute("data-label", label);
}

/** Opens the picker from the labels pill and types `label`, so that row is the highlighted one the keys act on. */
async function pickLabel(page: Page, label: string) {
  await page.keyboard.press("l");
  const menu = page.getByRole("dialog", { name: "Change labels" });
  await expect(menu).toBeVisible();
  await page.keyboard.type(label);
  await expect(search(menu)).toHaveValue(label);
  await expect(focusedRow(menu)).toHaveAttribute("data-label", label);
  return menu;
}

const labels = async (app: { jiraIssue: (key: string) => Promise<{ issue: any }> }) =>
  (await app.jiraIssue("TEST-4")).issue.labels;

test("26 the keys and the checkbox that keep Linear's label menu open keep ours open, in place", async ({ page, app }) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  await app.seed({ writable: true, jiraEdits: true, catalog: { priorities: [], labels: LABELS, users: [], versions: [] } });
  const detail = await openIssue(page, "TEST-4", "Browser fixture 4");
  // No labels: the first toggle replaces the Properties row the menu is anchored to, the last one puts it back.
  await app.changeInJira({ key: "TEST-4", labels: [] });
  await expect(detail.locator("#prop-labels")).toHaveAttribute("title", /^Add labels/);

  const menu = await pickLabel(page, "alpha");
  const opened = await boxOf(menu);

  // ⇧↩ adds the issue's first label and leaves the menu open, over the row its anchor became.
  await page.keyboard.press("Shift+Enter");
  await expect(rowOf(menu, "alpha")).toHaveAttribute("aria-checked", "true");
  await expect(menu).toBeVisible();
  expectHeld(await boxOf(menu), opened, "after ⇧↩ adding the first label");
  await expect.poll(() => labels(app)).toEqual(["alpha"]);

  // Space removes that last label and keeps the menu open, with the Properties row back to its pill. Mid-search Space types,
  // as it does in Linear, so it follows ↑/↓ (J4e's `x`) before it toggles the row under the highlight.
  await page.keyboard.press("ArrowDown");
  await expect(focusedRow(menu)).toHaveAttribute("data-label", "alpha");
  await page.keyboard.press("Space");
  await expect(rowOf(menu, "alpha")).toHaveAttribute("aria-checked", "false");
  await expect(menu).toBeVisible();
  expectHeld(await boxOf(menu), opened, "after Space removing the last label");
  await expect.poll(() => labels(app)).toEqual([]);

  // The row's checkbox toggles alone and keeps the menu open (Linear's onCheckboxClick: preventClose).
  await rowOf(menu, "alpha").locator("input.menu-checkbox").click();
  await expect(rowOf(menu, "alpha")).toHaveAttribute("aria-checked", "true");
  await expect(menu).toBeVisible();
  expectHeld(await boxOf(menu), opened, "after clicking the checkbox");
  await expect.poll(() => labels(app)).toEqual(["alpha"]);

  // ⌘↩ and ⌃↩ toggle in place too.
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(rowOf(menu, "alpha")).toHaveAttribute("aria-checked", "false");
  await expect(menu).toBeVisible();
  expectHeld(await boxOf(menu), opened, "after ⌘↩");
  await expect.poll(() => labels(app)).toEqual([]);

  await page.keyboard.press("Control+Enter");
  await expect(rowOf(menu, "alpha")).toHaveAttribute("aria-checked", "true");
  await expect(menu).toBeVisible();
  expectHeld(await boxOf(menu), opened, "after ⌃↩");
  await expect.poll(() => labels(app)).toEqual(["alpha"]);

  // The search text a toggle leaves behind is kept, as Linear keeps it.
  await filterTo(menu, "bravo");
  await page.keyboard.press("Shift+Enter");
  await expect(rowOf(menu, "bravo")).toHaveAttribute("aria-checked", "true");
  await expect(search(menu)).toHaveValue("bravo");
  await expect(menu).toBeVisible();
  expectHeld(await boxOf(menu), opened, "after ⇧↩ on a filtered row");
  await expect.poll(() => labels(app)).toEqual(["alpha", "bravo"]);

  // One step past the toggle: Escape still closes it, and the page takes its shortcuts again.
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await page.keyboard.press("l");
  await expect(page.getByRole("dialog", { name: "Change labels" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});

test("26 a held Shift, Cmd, Ctrl or Alt on a label row toggles it and keeps the menu open, as in Linear", async ({ page, app }) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  await app.seed({ writable: true, jiraEdits: true, catalog: { priorities: [], labels: LABELS, users: [], versions: [] } });
  await openIssue(page, "TEST-4", "Browser fixture 4");
  await app.changeInJira({ key: "TEST-4", labels: [] });

  const menu = await pickLabel(page, "bravo");
  const opened = await boxOf(menu);

  for (const [modifier, key] of [
    ["Shift", "⇧"],
    ["ControlOrMeta", "⌘"],
    ["Alt", "⌥"],
  ] as const) {
    await rowOf(menu, "bravo").click({ modifiers: [modifier] });
    await expect(rowOf(menu, "bravo"), `${key}-click toggled the row`).toHaveAttribute("aria-checked", "true");
    await expect(menu, `${key}-click kept the menu open`).toBeVisible();
    expectHeld(await boxOf(menu), opened, `after a ${key}-click`);
    await expect.poll(() => labels(app)).toEqual(["bravo"]);

    // The next action still works one step past it: a second modifier-click toggles it back.
    await rowOf(menu, "bravo").click({ modifiers: [modifier] });
    await expect(rowOf(menu, "bravo")).toHaveAttribute("aria-checked", "false");
    await expect(menu).toBeVisible();
    expectHeld(await boxOf(menu), opened, `after the second ${key}-click`);
    await expect.poll(() => labels(app)).toEqual([]);
  }

  // The whole list, as the L picker opens on a live workspace: the modifier is the press's, not a filter's.
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await page.keyboard.press("l");
  await expect(menu).toBeVisible();
  await expect(rowOf(menu, "delta")).toBeVisible();
  const whole = await boxOf(menu);
  await rowOf(menu, "delta").click({ modifiers: ["Shift"] });
  await expect(rowOf(menu, "delta"), "⇧-click on the whole list").toHaveAttribute("aria-checked", "true");
  await expect(menu, "⇧-click on the whole list kept the menu open").toBeVisible();
  expectHeld(await boxOf(menu), whole, "after a ⇧-click on the whole list");
  await expect.poll(() => labels(app)).toEqual(["delta"]);

  // A plain click and Enter are the two that close it in Linear, and the toggle still reaches Jira.
  await rowOf(menu, "delta").click();
  await expect(menu).toHaveCount(0);
  await expect.poll(() => labels(app)).toEqual([]);

  await pickLabel(page, "charlie");
  await expect(menu).toBeVisible();
  await rowOf(menu, "charlie").click();
  await expect(menu).toHaveCount(0);
  await expect.poll(() => labels(app)).toEqual(["charlie"]);

  await pickLabel(page, "charlie");
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect.poll(() => labels(app)).toEqual([]);
  await expect(menu).toHaveCount(0);
});

test("26 ⇧↩ on a filtered label row of a card's label badge keeps the search and the menu", async ({ page, app }) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  await app.seed({ writable: true, jiraEdits: true, catalog: { priorities: [], labels: LABELS, users: [], versions: [] } });
  await app.changeInJira({ key: "TEST-4", labels: ["alpha"] });
  const card = page.getByRole("grid", { name: "Todo" }).getByRole("row", { name: "TEST-4 Browser fixture 4", exact: true });
  // The card's label badge opens the same picker (`horizontal-left`); Linear keeps it open on ⇧↩ as well.
  await card.getByRole("button", { name: "Labels on TEST-4" }).click();
  const menu = page.getByRole("dialog", { name: "Change labels" });
  await expect(menu).toBeVisible();
  const opened = await boxOf(menu);
  await expect(rowOf(menu, "alpha")).toHaveAttribute("aria-checked", "true");

  await filterTo(menu, "delta");
  await page.keyboard.press("Shift+Enter");
  await expect(rowOf(menu, "delta")).toHaveAttribute("aria-checked", "true");
  await expect(menu).toBeVisible();
  await expect(search(menu)).toHaveValue("delta");
  expectHeld(await boxOf(menu), opened, "after ⇧↩ on the card's filtered label row");
  await expect.poll(() => labels(app)).toEqual(["alpha", "delta"]);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});
