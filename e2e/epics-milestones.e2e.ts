import type { Page } from "@playwright/test";
import { expect, test, type FixtureSettings } from "./app";

/** Project TEST's fix versions with dates, and the issues already on them; TEST-7 and TEST-8 (done) are the epics. */
const milestones: FixtureSettings = {
  writable: true,
  epics: true,
  catalog: { versions: [{ name: "Fixture 1.0", releaseDate: "2026-12-05" }, "Fixture 2.0"] },
  milestones: { "TEST-1": ["Fixture 1.0"], "TEST-2": ["Fixture 1.0", "Fixture 2.0"], "TEST-8": ["Fixture 1.0"] },
};

const boardLoaded = (page: Page) => expect(page.getByRole("grid", { name: "Todo" }).getByRole("row").first()).toBeVisible();
const chord = async (page: Page, first: string, second: string) => {
  await page.keyboard.press(first);
  await page.keyboard.press(second);
};

test("G then P opens the Epics page, J steps its rows, and an epic opens over it as its page", async ({ page, app }) => {
  await app.seed(milestones);
  await boardLoaded(page);

  await chord(page, "g", "p");
  await expect(page).toHaveURL(/\/epics$/);
  await expect(page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Epics" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const rows = page.getByRole("list", { name: "Epics" }).locator("[data-epic-row]");
  // The default order is by name.
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveAttribute("data-epic-row", "TEST-7");
  await expect(rows.last()).toHaveAttribute("data-epic-row", "TEST-8");
  const epic = rows.first();
  await expect(epic).toContainText("Fixture epic");
  await expect(epic.locator("[data-epic-milestones]")).toContainText("Fixture 1.0");
  await expect(epic.locator("[data-epic-milestones]")).toContainText("+1");
  await expect(epic.locator("[data-epic-progress]")).toHaveText("0%");
  await expect(epic.getByTitle("Priority: High")).toBeVisible();

  await page.keyboard.press("j");
  await expect(epic.getByRole("link")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(rows.last().getByRole("link")).toBeFocused();
  await page.keyboard.press("k");
  await expect(epic.getByRole("link")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/issue\/TEST-7/);
  await expect(page.getByRole("textbox", { name: "Issue title" })).toBeVisible();
  // Opened afresh: no counter through the board hidden behind the list.
  await expect(page.getByText(/^\d+ \/ \d+$/)).toHaveCount(0);

  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/epics$/);
  await rows.first().getByRole("link").click();
  await expect(page).toHaveURL(/\/issue\/TEST-7/);
  await page.goBack();
  await expect(page).toHaveURL(/\/epics$/);
  await page.reload();
  await expect(rows).toHaveCount(2);

  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Browser audit" }).click();
  await boardLoaded(page);
  await expect(page.locator("[data-epics-page]")).toHaveCount(0);
});

test("O then P opens an epic by name from anywhere", async ({ page, app }) => {
  await app.seed(milestones);
  await boardLoaded(page);

  await chord(page, "o", "p");
  const switcher = page.getByRole("dialog", { name: "Open epic" });
  await expect(switcher.getByRole("menuitem")).toHaveCount(2);
  await page.keyboard.type("Shipped");
  await expect(switcher.getByRole("menuitem")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(switcher).toHaveCount(0);
  await expect(page).toHaveURL(/\/issue\/TEST-8/);
});

test("grouping by milestone puts each issue under its fix versions, with release dates and progress in the headers", async ({ page, app }) => {
  await app.seed(milestones);
  await boardLoaded(page);

  await page.keyboard.press("Alt+Shift+KeyG");
  await page.keyboard.type("Milestone");
  await page.keyboard.press("Enter");

  const first = page.locator('[data-board-column="Fixture 1.0"]');
  await expect(first.getByRole("heading")).toContainText("Fixture 1.0");
  // TEST-1, TEST-2 and the done TEST-8: progress counts every issue on the milestone.
  await expect(first.locator("[data-milestone-progress]")).toHaveText("33% of 3");
  await expect(first.locator("[data-milestone-release]")).toHaveText(/Dec 5/);
  await expect(page.locator('[data-board-column="Fixture 2.0"]').locator("[data-milestone-progress]")).toHaveText("0% of 1");
  await expect(page.getByRole("grid", { name: "Fixture 2.0" }).getByRole("row", { name: "TEST-2 Browser fixture 2", exact: true })).toBeVisible();
  await expect(page.getByRole("grid", { name: "Fixture 1.0" }).getByRole("row", { name: "TEST-2 Browser fixture 2", exact: true })).toBeVisible();
  await expect(page.getByRole("grid", { name: "No milestone" }).getByRole("row", { name: "TEST-3 Browser fixture 3", exact: true })).toBeVisible();

  // Milestones are read-only: a card dragged into another milestone stays where it was, and nothing goes to Jira.
  await page
    .getByRole("grid", { name: "Fixture 1.0" })
    .getByRole("row", { name: "TEST-1 Rich browser fixture", exact: true })
    .getByText("Rich browser fixture", { exact: true })
    .dragTo(page.getByRole("grid", { name: "Fixture 2.0" }).getByRole("row", { name: "TEST-2 Browser fixture 2", exact: true }));
  await expect(page.getByRole("grid", { name: "Fixture 2.0" }).getByRole("row", { name: "TEST-1 Rich browser fixture", exact: true })).toHaveCount(0);
  expect(await app.jiraWrites()).toEqual([]);

  await page.reload();
  await expect(first.locator("[data-milestone-progress]")).toHaveText("33% of 3");

  // The list draws the same header line.
  await page.keyboard.press("ControlOrMeta+b");
  const group = page.locator('[data-list-group="Fixture 1.0"]');
  await expect(group.locator("[data-milestone-progress]")).toHaveText("33% of 3");
});

test("filters by epic properties and finds by title or key without changing the board view", async ({ page, app }) => {
  await app.seed(milestones);
  await boardLoaded(page);
  await chord(page, "g", "p");

  const filter = page.getByRole("button", { name: "Add filter", exact: true });
  const rows = page.locator("[data-epic-row]");
  await filter.click();
  await page.getByRole("menuitem", { name: "Priority", exact: true }).hover();
  await page.getByRole("menuitem", { name: "High", exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveAttribute("data-epic-row", "TEST-7");

  await page.getByRole("button", { name: "Priority operator" }).click();
  await page.getByRole("menuitem", { name: "is not", exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveAttribute("data-epic-row", "TEST-8");
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(rows).toHaveCount(2);

  await page.keyboard.press("f");
  await page.getByRole("menuitem", { name: "Milestones", exact: true }).hover();
  await page.getByRole("menuitem", { name: "Fixture 2.0", exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveAttribute("data-epic-row", "TEST-7");
  await page.getByRole("button", { name: "Remove milestones filter" }).click();

  await page.keyboard.press("ControlOrMeta+f");
  const find = page.getByPlaceholder("Find in view…");
  await expect(find).toBeFocused();
  await find.fill("test-8");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveAttribute("data-epic-row", "TEST-8");
  await find.fill("fixture epic");
  await expect(rows.first()).toHaveAttribute("data-epic-row", "TEST-7");
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(2);
});

test("orders with the column header, groups, switches to Board, and remembers display on reload", async ({ page, app }) => {
  await app.seed(milestones);
  await boardLoaded(page);
  await chord(page, "g", "p");

  const rows = page.locator("[data-epic-row]");
  const priority = page.getByRole("button", { name: "Order by Priority" });
  await priority.click();
  await expect(rows.first()).toHaveAttribute("data-epic-row", "TEST-7");
  await priority.click();
  await expect(rows.first()).toHaveAttribute("data-epic-row", "TEST-8");
  await page.reload();
  await expect(priority).toHaveAttribute("aria-pressed", "true");
  await expect(rows.first()).toHaveAttribute("data-epic-row", "TEST-8");

  const displayButton = page.getByRole("button", { name: "Display options" });
  const display = page.getByRole("dialog", { name: "Display options" });
  const choose = async (label: string, choice: string) => {
    await display.getByRole("button", { name: new RegExp(`^${label}:`) }).click();
    await page.getByRole("option", { name: choice, exact: true }).click();
  };
  await displayButton.click();
  await choose("Grouping", "Priority");
  await page.keyboard.press("Escape");
  const highGroup = page.locator('[data-epic-group="High"]');
  await expect(highGroup.locator("[data-epic-row]")).toBeVisible();
  await highGroup.getByRole("button", { name: "Collapse high section" }).click();
  await expect(highGroup.locator("[data-epic-row]")).toHaveCount(0);
  await page.keyboard.press("j");
  await expect(page.locator('[data-epic-row="TEST-8"]').getByRole("link")).toBeFocused();

  await displayButton.click();
  await display.getByRole("tab", { name: "Board" }).click();
  await display.getByRole("button", { name: "ID", exact: true }).click();
  await display.getByRole("button", { name: "Milestones", exact: true }).click();
  await choose("Show closed epics", "None");
  await page.keyboard.press("Escape");

  const board = page.getByRole("region", { name: "Epics board" });
  await expect(board.locator('[data-epic-column="High"]')).toContainText("Fixture epic");
  await expect(board.locator("[data-epic-row]")).toHaveCount(1);
  await expect(board).not.toContainText("TEST-7");
  await expect(board.locator("[data-epic-milestones]")).toHaveCount(0);
  await page.reload();
  await expect(board.locator('[data-epic-column="High"]')).toContainText("Fixture epic");
  await expect(board.locator("[data-epic-row]")).toHaveCount(1);
  await expect(board).not.toContainText("TEST-7");
  await expect(board.locator("[data-epic-milestones]")).toHaveCount(0);
});

test("Workspace collapses, New epic selects the Epic type, and row controls act on Jira without opening the issue", async ({ page, app }) => {
  await app.seed({ ...milestones, jiraEdits: true, createSuccess: true });
  await boardLoaded(page);

  const sidebar = page.getByRole("navigation", { name: "Main navigation" });
  await sidebar.getByRole("button", { name: "Collapse workspace section" }).click();
  await expect(sidebar.getByRole("link", { name: "Epics" })).toHaveCount(0);
  await chord(page, "g", "p");
  await sidebar.getByRole("button", { name: "Expand workspace section" }).click();
  await expect(sidebar.getByRole("link", { name: "Epics" })).toHaveAttribute("aria-current", "page");

  const epic = page.locator('[data-epic-row="TEST-7"]');
  await epic.getByRole("button", { name: "Priority on TEST-7" }).click();
  await page.getByRole("dialog", { name: "Set priority" }).getByRole("menuitem", { name: /^Low/ }).click();
  await expect(epic.getByTitle("Priority: Low")).toBeVisible();
  await expect.poll(async () => (await app.jiraIssue("TEST-7")).issue.priority).toBe("Low");

  for (const [control, dialog] of [["Lead", "Assign issue"], ["Target date", "Due date"], ["Status", "Change status"]] as const) {
    await epic.getByRole("button", { name: `${control} on TEST-7` }).click();
    await expect(page.getByRole("dialog", { name: dialog, exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
  }
  await epic.getByRole("link").focus();
  for (const [key, dialog] of [["p", "Set priority"], ["a", "Assign issue"], ["d", "Due date"]] as const) {
    await page.keyboard.press(key);
    await expect(page.getByRole("dialog", { name: dialog, exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
  }
  await page.keyboard.press("s");
  await page.getByRole("dialog", { name: "Change status" }).getByRole("menuitem", { name: /^Doing/ }).click();
  await expect.poll(async () => (await app.jiraIssue("TEST-7")).issue.status).toBe("doing");

  await epic.getByRole("link").click({ button: "right" });
  await expect(page.getByRole("dialog", { name: "Issue options" }).getByRole("menuitem", { name: "Status", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/epics$/);

  await page.getByRole("button", { name: "New epic" }).click();
  const composer = page.getByRole("dialog", { name: "Create issue" });
  await expect(composer.getByRole("button", { name: "Issue type: Epic" })).toBeVisible();
  await composer.getByRole("textbox", { name: "Issue title" }).fill("New fixture epic");
  await composer.getByRole("button", { name: "Create issue" }).click();
  await expect(page.getByRole("link", { name: /New fixture epic/ })).toBeVisible();
  await expect.poll(async () => (await app.jiraIssue("TEST-90")).issue.type).toBe("Epic");
});
