import { expect, test } from "./app";

test("the board switcher opens on O then B, not O then S, and Enter opens the picked board", async ({ page, app }) => {
  await app.seed({ sharedBoards: true });
  await expect(page.getByRole("grid", { name: "Todo" }).getByRole("row").first()).toBeVisible();

  // O then B opens Linear's "Open board" picker on this board's list, the search focused.
  await page.keyboard.press("o");
  await page.keyboard.press("b");
  const dialog = page.getByRole("dialog", { name: "Open board" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Open board" })).toBeFocused();
  await expect(dialog.getByRole("menuitem", { name: "Browser audit" })).toBeVisible();
  await expect(dialog.getByRole("menuitem", { name: "Squad board" })).toBeVisible();

  // O then S opens nothing: the old chord is gone, and the board stays live for the next key.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("o");
  await page.keyboard.press("s");
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("j");
  await expect(page.locator("[role='row'][data-selected='true']")).toHaveCount(1);
  await expect(dialog).toHaveCount(0);

  // O then B, type the board's name, and Enter picks it: the board opens with that board's issues.
  await page.keyboard.press("o");
  await page.keyboard.press("b");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", { name: "Open board" }).fill("Squad");
  await expect(dialog.getByRole("menuitem", { name: "Squad board" })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Squad board" })).toBeVisible();

  // One step past the transition: j moves the selection into the new board with a single ring, and Enter opens that issue.
  await page.keyboard.press("j");
  await expect(page.locator("[role='row'][data-selected='true']")).toHaveCount(1);
  await expect(page.locator("[role='row'][data-focus-visible='true']")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Issue title" })).toHaveValue("Browser fixture 2");
});
