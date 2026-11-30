import { expect, test } from "./app";

test("dragged spaces and views keep their order after reload and space shortcuts follow it", async ({ page, app }) => {
  await app.seed({ sharedBoards: true, writable: true });
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  const link = (name: string) => nav.getByRole("link", { name, exact: true });
  for (const name of ["First view", "Second view"]) {
    await nav.getByRole("button", { name: "New view" }).click();
    await page.getByRole("textbox", { name: "View name" }).fill(name);
    await page.getByRole("button", { name: "Create view" }).click();
    await expect(link(name)).toBeVisible();
  }
  const swap = async (a: string, b: string) => {
    const first = await link(a).boundingBox();
    const second = await link(b).boundingBox();
    if (!first || !second) throw new Error("Missing sidebar link");
    const x = first.x + 24, y = first.y + first.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, second.y + second.height / 2, { steps: 12 });
    await page.mouse.up();
  };
  const rows = (name: string) => nav.locator(".ui-sortable").filter({ has: page.getByRole("link", { name, exact: true }) }).getByRole("link");
  const viewOrder = await rows("First view").allTextContents();
  await swap("Browser audit", "Squad board");
  await swap("First view", "Second view");
  await page.reload();
  await expect(rows("Squad board").first()).toHaveAccessibleName("Squad board");
  await expect(rows("First view")).toHaveText([...viewOrder].reverse());
  await page.keyboard.press("Control+Shift+1");
  await expect(page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Squad board" })).toBeVisible();
});
