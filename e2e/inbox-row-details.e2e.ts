import type { Page } from "@playwright/test";
import { expect, test } from "./app";

/** Linear's inbox row carries the issue's due date on its second line (`KZn`) and a trash button on hover
 *  ("Delete notification"): both were missing here, so these drive the two through the fixture. */
const inboxLink = (page: Page) =>
  page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: /^Inbox/ });
/** A row by its key, read or unread: clicking one marks it read, which renames it. */
const inboxRow = (page: Page, key: string) =>
  page
    .getByRole("region", { name: "Inbox" })
    .getByRole("link", { name: new RegExp(`^(Unread|Read) ${key} `) });
const due = (page: Page, key: string) => inboxRow(page, key).locator("[data-inbox-due]");
/** A local calendar day as Jira's due field holds it. */
const isoDay = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
/** The row's short-date wording: "Dec 18", with the year once it isn't this year's. */
const shortDay = (iso: string) => {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(year!, month! - 1, day);
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
  }).format(date);
};

test("an inbox row's second line shows the issue's due date as Linear words it", async ({ page, app }) => {
  await app.seed({ writable: true, jiraEdits: true });
  await inboxLink(page).click();
  await expect(inboxRow(page, "TEST-2")).toBeVisible();
  await expect(due(page, "TEST-2")).toHaveCount(0);

  await app.changeInJira({ key: "TEST-2", due: isoDay(-1) });
  await expect(due(page, "TEST-2")).toHaveText("Overdue");

  await app.changeInJira({ key: "TEST-2", due: isoDay(0) });
  await expect(due(page, "TEST-2")).toHaveText("Due today");

  await app.changeInJira({ key: "TEST-2", due: isoDay(3) });
  await expect(due(page, "TEST-2")).toHaveText("3 days");

  const week = isoDay(8);
  await app.changeInJira({ key: "TEST-2", due: week });
  await expect(due(page, "TEST-2")).toHaveText(shortDay(week));

  await app.changeInJira({ key: "TEST-2", due: null });
  await expect(due(page, "TEST-2")).toHaveCount(0);
});

test("hovering an inbox row shows Linear's delete button, which deletes the notification without opening the row", async ({
  page,
  app,
}) => {
  await app.seed({ writable: true });
  await inboxLink(page).click();
  const row = inboxRow(page, "TEST-2");
  const trash = row.getByRole("button", { name: "Delete notification" });
  const title = row.getByText("Browser fixture 2");
  await expect(trash).toBeHidden();
  const before = { row: await row.boundingBox(), title: await title.boundingBox() };

  await row.hover();
  await expect(trash).toBeVisible();
  // The button sits over the row's top-right corner and takes no space: nothing moves.
  expect({ row: await row.boundingBox(), title: await title.boundingBox() }).toEqual(before);
  await expect(trash).toHaveCSS("width", "24px");
  await expect(trash).toHaveCSS("height", "24px");
  await expect(trash).toHaveAttribute("title", "Delete notification");

  await trash.click();
  await expect(row).toHaveCount(0);
  // The click deleted the row instead of opening it: no issue pane, just Linear's toast.
  await expect(page.getByRole("textbox", { name: "Issue title" })).toHaveCount(0);
  await expect(page.getByText("Notification deleted")).toBeVisible();
  await expect(page.getByRole("heading", { name: "No notification selected" })).toBeVisible();

  // The same undo path as ⌫.
  await page.keyboard.press("z");
  await expect(row).toBeVisible();
});

test("the row's delete button keeps the open notification and leaves one selection ring", async ({ page, app }) => {
  await app.seed({ writable: true });
  await inboxLink(page).click();
  const open = inboxRow(page, "TEST-1");
  await open.click();
  const pane = page.getByRole("textbox", { name: "Issue title" });
  await expect(pane).toHaveValue("Rich browser fixture");

  const other = inboxRow(page, "TEST-3");
  await other.hover();
  await other.getByRole("button", { name: "Delete notification" }).click();
  await expect(other).toHaveCount(0);
  // The notification that was open stays open, and is the only selected row.
  await expect(pane).toHaveValue("Rich browser fixture");
  await expect(open).toHaveAttribute("aria-current", "true");
  await expect(page.locator('[aria-current="true"]')).toHaveCount(1);

  // One step past the delete: j moves to exactly one row, with one focus ring.
  await page.keyboard.press("j");
  await expect(page.locator('[aria-current="true"]')).toHaveCount(1);
  await expect(inboxRow(page, "TEST-1")).not.toHaveAttribute("aria-current", "true");
});
