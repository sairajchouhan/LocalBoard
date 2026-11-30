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
  // Open epics first, then the done one.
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
  await expect(epic).toBeFocused();
  await page.keyboard.press("j");
  await expect(rows.last()).toBeFocused();
  await page.keyboard.press("k");
  await expect(epic).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/issue\/TEST-7/);
  await expect(page.getByRole("textbox", { name: "Issue title" })).toBeVisible();
  // Opened afresh: no counter through the board hidden behind the list.
  await expect(page.getByText(/^\d+ \/ \d+$/)).toHaveCount(0);

  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/epics$/);
  await rows.first().click();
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
