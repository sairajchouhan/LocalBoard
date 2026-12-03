import { expect, test } from "./app";
import { percentile, readDataset, type Dataset } from "./speed";

/** Frame budget: every core keyboard action must commit its rendered result within one 60Hz frame (16 ms) on a
 *  VB-shaped 7-column Kanban board with ~3,100 issues loaded. Measured inside the page via `performance.mark` /
 *  `performance.measure` (`kb:<action>`) from the triggering `keydown` event's `timeStamp` through React's DOM commit. */
const FRAME_BUDGET_MS = 16;
const RUNS = 7;
const SEED = { vbBoard: 3100, bulkVariety: 40, writable: true };

test.describe.configure({ timeout: 120_000 });

async function clearMeasures(page: import("@playwright/test").Page, name: string) {
  await page.evaluate((n) => {
    performance.clearMarks(`${n}:start`);
    performance.clearMarks(`${n}:end`);
    performance.clearMeasures(n);
  }, name);
}

async function lastMeasure(page: import("@playwright/test").Page, name: string): Promise<number> {
  const duration = await page.evaluate((n) => {
    const entries = performance.getEntriesByName(n, "measure");
    return entries.at(-1)?.duration ?? null;
  }, name);
  if (duration === null) throw new Error(`Missing performance measure "${name}"`);
  return duration;
}

function assertFrameBudget(label: string, samples: number[]) {
  const med = percentile(samples, 0.5);
  const p95 = percentile(samples, 0.95);
  const min = Math.min(...samples);
  const max = Math.max(...samples);
  const summary = `${label}: median ${med.toFixed(2)}ms (min ${min.toFixed(2)}, p95 ${p95.toFixed(2)}, max ${max.toFixed(2)}) [${samples.map((s) => s.toFixed(1)).join(", ")}]`;
  console.log(summary);
  test.info().annotations.push({ type: "frame-budget", description: summary });
  expect(med, summary).toBeLessThanOrEqual(FRAME_BUDGET_MS);
}

let data: Dataset;

test.beforeEach(async ({ page, app, fixtureUrl }) => {
  await app.seed(SEED);
  // Seed a realistic saved view on the VB board as well.
  await fetch(`${fixtureUrl}/api/views`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "High priority VB",
      scope: "board",
      boardId: 1,
      filters: { op: "and", children: [{ id: "f1", field: "priority", op: "is", values: ["High", "Urgent"] }] },
      display: {},
    }),
  });
  data = await readDataset(fixtureUrl);
  expect(data.total).toBe(3100);
  await page.goto(`${fixtureUrl}/board/1/all`);
  await expect(page.getByRole("grid", { name: "Backlog" })).toBeVisible();
  await expect(page.getByRole("grid", { name: "In Progress" })).toBeVisible();
  await expect(page.getByRole("grid", { name: "Done" })).toBeVisible();
});

test("frame budget (<=16ms): moving a card with 1-7", async ({ page }) => {
  // Select the first visible card in Selected for Development or Backlog.
  const firstRow = page.getByRole("grid", { name: "Backlog" }).getByRole("row").first();
  await expect(firstRow).toBeVisible();
  const label = (await firstRow.getAttribute("aria-label"))!;
  const key = label.split(" ")[0]!;

  // Focus the card by pressing j so it becomes the active selection.
  await page.keyboard.press("j");
  const selectedKey = await page.evaluate(() => {
    const el = document.querySelector("[role=row][data-selected=true], [role=row][aria-selected=true]");
    return el?.getAttribute("data-key") ?? null;
  });
  const targetKey = selectedKey ?? key;

  // Alternate between column 3 ("In Progress") and column 4 ("Review") using S then 3 / 4.
  const targets = [
    { digit: "3", status: "In Progress" },
    { digit: "4", status: "Review" },
  ] as const;

  const samples: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const target = targets[i % 2]!;
    await page.keyboard.press("s");
    const statusMenu = page.getByRole("dialog", { name: "Change status" });
    await expect(statusMenu).toBeVisible();

    await clearMeasures(page, "kb:status-move");
    await page.keyboard.press(target.digit);

    // Verify the card moved into the target column in the DOM.
    const movedControl = page.locator(`[aria-label="Status on ${targetKey}"]`);
    await expect(movedControl).toHaveAttribute("title", target.status);
    await expect(page.getByRole("grid", { name: target.status }).locator(`[data-key="${targetKey}"]`)).toBeVisible();
    samples.push(await lastMeasure(page, "kb:status-move"));
  }

  assertFrameBudget("status-move (1-7)", samples);
});

test("frame budget (<=16ms): opening an issue with Enter", async ({ page }) => {
  await page.keyboard.press("j");
  const samples: number[] = [];

  for (let i = 0; i < RUNS; i++) {
    if (i > 0) await page.keyboard.press("j");
    const key = await page.evaluate(() => {
      const el = document.querySelector("[role=row][data-selected=true], [role=row][aria-selected=true]");
      return el?.getAttribute("data-key") ?? null;
    });
    expect(key).toBeTruthy();
    const expectedTitle = data.issues.get(key!)!.summary;

    await clearMeasures(page, "kb:open-issue");
    await page.keyboard.press("Enter");

    const titleBox = page.locator('textarea[aria-label="Issue title"]');
    await expect(titleBox).toBeVisible();
    await expect(titleBox).toHaveValue(expectedTitle);
    samples.push(await lastMeasure(page, "kb:open-issue"));

    await page.keyboard.press("Escape");
    await expect(titleBox).toHaveCount(0);
  }

  assertFrameBudget("open-issue (Enter)", samples);
});

test("frame budget (<=16ms): switching views (Active / All)", async ({ page }) => {
  const samples: number[] = [];
  const views = [
    { key: "a", path: "/board/1/active", hiddenCol: "Backlog" },
    { key: "e", path: "/board/1/all", visibleCol: "Backlog" },
  ] as const;

  for (let i = 0; i < RUNS; i++) {
    const next = views[i % 2]!;
    await clearMeasures(page, "kb:switch-view");
    await page.keyboard.press("g");
    await page.keyboard.press(next.key);

    await expect(page).toHaveURL(new RegExp(`${next.path}$`));
    if ("hiddenCol" in next) {
      await expect(page.getByRole("grid", { name: next.hiddenCol })).toHaveCount(0);
      await expect(page.getByRole("grid", { name: "In Progress" })).toBeVisible();
    } else {
      await expect(page.getByRole("grid", { name: next.visibleCol })).toBeVisible();
    }
    samples.push(await lastMeasure(page, "kb:switch-view"));
  }

  assertFrameBudget("switch-view (G A / G E)", samples);
});

test("frame budget (<=16ms): opening the Cmd+K command palette", async ({ page }) => {
  // Select a card on the board first so ⌘K also builds issue-scoped commands (realistic state).
  await page.keyboard.press("j");
  const samples: number[] = [];

  for (let i = 0; i < RUNS; i++) {
    await clearMeasures(page, "kb:open-palette");
    await page.keyboard.press("ControlOrMeta+k");

    const dialog = page.getByRole("dialog", { name: "Search issues and commands" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("textbox", { name: "Search issues and commands" })).toBeFocused();
    samples.push(await lastMeasure(page, "kb:open-palette"));

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }

  assertFrameBudget("open-palette (Cmd+K)", samples);
});
