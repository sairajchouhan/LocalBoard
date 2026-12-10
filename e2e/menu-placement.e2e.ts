import { expect, test } from "./app";
import type { Page } from "@playwright/test";

/**
 * A dropdown's position is decided when it opens, not by how tall it is at the moment. Filtering a
 * picker's search rebuilds its list, and a menu whose top is worked out from its own height slid up or
 * down the window as the list shrank (LocalBoard's labels menu, which its report calls out for every
 * dropdown). These journeys type into two pickers and require the menu and its search row to stay put.
 */

/** Enough labels that the picker is cut by the window and its list changes size on every keystroke. */
const LABELS = [
  ...Array.from({ length: 40 }, (_, i) => `alpha-label-${String(i).padStart(2, "0")}`),
  ...Array.from({ length: 10 }, (_, i) => `aisdlc-${String(i).padStart(2, "0")}`),
  "ai-sdlc",
  "ai-sdlc-check",
];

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

/** Where a menu and its search row are, and how big the menu is: the two things filtering must not move. */
async function placed(menu: ReturnType<Page["getByRole"]>) {
  const box = await menu.boundingBox();
  const input = await menu.locator("input").first().boundingBox();
  if (!box || !input) throw new Error("The menu is not laid out");
  return { top: Math.round(box.y), height: Math.round(box.height), inputTop: Math.round(input.y), bottom: Math.round(box.y + box.height) };
}

test("25 a picker's menu and its search stay where they opened while the list filters", async ({ page, app }) => {
  // A short window, so the picker's list is cut by the window's edge and its height changes most on typing.
  await page.setViewportSize({ width: 1440, height: 700 });
  await app.seed({ writable: true, jiraEdits: true, catalog: { priorities: [], labels: LABELS, users: [], versions: [] } });
  await openIssue(page, "TEST-4", "Browser fixture 4");
  await page.keyboard.press("l");

  const menu = page.getByRole("dialog", { name: "Change labels" });
  await expect(menu).toBeVisible();
  const opened = await placed(menu);

  let previous = opened;
  for (const query of ["a", "ai", "ais", "aisd"]) {
    await page.keyboard.type(query.at(-1)!);
    await expect(menu.locator("input").first()).toHaveValue(query);
    const now = await placed(menu);
    expect(Math.abs(now.top - opened.top), `menu top after "${query}"`).toBeLessThanOrEqual(1);
    expect(Math.abs(now.inputTop - opened.inputTop), `search row after "${query}"`).toBeLessThanOrEqual(1);
    previous = now;
  }
  // The list really did change size, so the two checks above were made against a moving menu.
  expect(Math.abs(previous.height - opened.height)).toBeGreaterThan(15);
  // The menu is still whole: inside the window, its list cut at the bottom edge rather than moved off it.
  const height = await page.evaluate(() => innerHeight);
  expect(previous.bottom).toBeLessThanOrEqual(height - 11);

  // Clearing the filter grows the list back: the menu still does not move (the report's jump happened when it grew).
  for (let back = 0; back < 4; back++) await page.keyboard.press("Backspace");
  await expect(menu.locator("input").first()).toHaveValue("");
  const cleared = await placed(menu);
  expect(Math.abs(cleared.top - opened.top), "menu top once the filter is cleared").toBeLessThanOrEqual(1);
  expect(Math.abs(cleared.inputTop - opened.inputTop), "search row once the filter is cleared").toBeLessThanOrEqual(1);
  await expect(page.locator('[data-surface="menu"]')).toHaveCount(1);

  // Escape still closes it and hands focus back to the page.
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});

test("25 the status picker keeps its place while its search filters the list", async ({ page, app }) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  await app.seed({ writable: true, jiraEdits: true });
  const detail = await openIssue(page, "TEST-4", "Browser fixture 4");
  await detail.getByRole("button", { name: "Todo", exact: true }).hover();
  await page.keyboard.press("s");

  const menu = page.getByRole("dialog", { name: "Change status" });
  await expect(menu).toBeVisible();
  const opened = await placed(menu);
  for (const [query, key] of [
    ["d", "d"],
    ["do", "o"],
    ["doi", "i"],
  ] as const) {
    await page.keyboard.type(key);
    await expect(menu.locator("input").first()).toHaveValue(query);
    const now = await placed(menu);
    expect(Math.abs(now.top - opened.top), `menu top after "${query}"`).toBeLessThanOrEqual(1);
    expect(Math.abs(now.inputTop - opened.inputTop), `search row after "${query}"`).toBeLessThanOrEqual(1);
  }
  await expect(page.locator('[data-surface="menu"]')).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});
