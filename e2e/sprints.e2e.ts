import { expect, test } from "./app";

test("opens all active sprints and the whole board, then follows the keyboard focus chain", async ({ app, page }) => {
  await app.seed({ sprints: true });
  await page.getByText("Delivery board", { exact: true }).first().click();
  await page.getByRole("button", { name: "Active sprints", exact: true }).click();
  await expect(page.getByRole("progressbar", { name: "Launch sprint progress" })).toHaveAttribute("aria-valuenow", "1");
  await expect(page.getByText("7 days overdue")).toBeVisible();
  await expect(page.getByText("Ship welcome screen", { exact: true })).toBeVisible();
  await expect(page.getByText("Finish onboarding", { exact: true })).toBeVisible();
  await expect(page.getByText("Check partner integration", { exact: true })).toBeVisible();
  await expect(page.getByText("Sketch settings page", { exact: true })).toHaveCount(0);
  await expect(page.getByText("5 pts", { exact: true })).toBeVisible();

  await page.keyboard.press("j");
  await expect(page.locator("[data-focus-visible='true']")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/issue\/PLAN-/i);
  await page.keyboard.press("Escape");
  await page.keyboard.press("j");
  await expect(page.locator("[data-focus-visible='true']")).toHaveCount(1);
  await page.getByRole("button", { name: "All issues", exact: true }).click();
  await expect(page.getByText("Sketch settings page", { exact: true })).toBeVisible();
  await expect(page.getByText("File old notes", { exact: true })).toBeVisible();
});

test("plans in backlog, reads closed sprint membership, and returns to upcoming from the sidebar", async ({ app, page }) => {
  await app.seed({ sprints: true });
  await page.getByRole("link", { name: "Upcoming sprint", exact: true }).click();
  await expect(page).toHaveURL(/sprint-32$/);
  await expect(page.getByText("Improve onboarding.", { exact: true })).toBeVisible();
  await expect(page.getByText("Add feedback form", { exact: true })).toBeVisible();
  await expect(page.getByText("Sketch settings page", { exact: true })).toHaveCount(0);

  await page.keyboard.press("g");
  await page.keyboard.press("b");
  await expect(page).toHaveURL(/\/backlog$/);
  await expect(page.locator("[data-list-group='Follow-up sprint']")).toContainText("2 story points");
  await expect(page.locator("[data-list-group='Follow-up sprint']")).toContainText("No dates");
  await expect(page.getByText("Sketch settings page", { exact: true })).toBeVisible();
  await expect(page.getByText("Review help copy", { exact: true })).toBeVisible();
  await expect(page.getByText("File old notes", { exact: true })).toHaveCount(0);

  await page.getByRole("link", { name: "Sprints", exact: true }).click();
  await page.getByRole("region", { name: "Past sprints" }).getByRole("button", { name: "Launch prep", exact: true }).click();
  await expect(page).toHaveURL(/sprint-30$/);
  await expect(page.getByText("Prepare launch checklist", { exact: true })).toBeVisible();
  await page.getByText("Finish onboarding", { exact: true }).click();
  await expect(page.locator("#prop-sprint")).toHaveText("Launch sprint");
  await expect(page.locator("#prop-sprint-30")).toHaveText("Launch prep");
});

test("filters by sprint and shows sprint as a board grouping", async ({ app, page }) => {
  await app.seed({ sprints: true });
  await page.getByText("Delivery board", { exact: true }).first().click();
  await page.getByRole("button", { name: "All issues", exact: true }).click();
  await page.getByRole("button", { name: "Add filter", exact: true }).click();
  await page.getByRole("menuitem", { name: "Sprint", exact: true }).click();
  await page.getByRole("menuitemcheckbox", { name: /No sprint/ }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Sketch settings page", { exact: true })).toBeVisible();
  await expect(page.getByText("Finish onboarding", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Alt+Shift+KeyG");
  await page.keyboard.type("Sprint");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("grid", { name: "No sprint", exact: true })).toBeVisible();
});
