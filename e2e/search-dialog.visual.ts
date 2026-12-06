import type { Locator } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "./app";

async function capture(dialog: Locator, name: string) {
  await expect(dialog).toBeVisible();
  const directory = process.env.SEARCH_VISUAL_CAPTURE;
  if (directory) {
    await mkdir(directory, { recursive: true });
    await dialog.screenshot({ path: join(directory, `${test.info().project.name}-${name}.png`), animations: "disabled" });
  } else {
    await expect(dialog).toHaveScreenshot(`${name}.png`, { animations: "disabled" });
  }
}

test.use({ viewport: { width: 1440, height: 900 }, colorScheme: "dark", deviceScaleFactor: 1 });

test("search dialog visual states and keyboard navigation", async ({ page, app }) => {
  await app.seed({ bulk: 30 });
  await expect(page.getByRole("grid").first()).toBeVisible();
  await page.route("**/api/search?*", (route) => route.fulfill({ json: [] }));
  await page.keyboard.press("/");
  const dialog = page.getByRole("dialog", { name: "Search issues", exact: true });
  const search = dialog.getByRole("textbox", { name: "Search issues", exact: true });
  await expect(search).toBeFocused();
  await capture(dialog, "open");
  await dialog.getByRole("menu").hover();
  await page.mouse.wheel(0, 600);
  await expect.poll(() => dialog.locator(".menu-list").evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  await capture(dialog, "scroll");
  await search.fill("fixture 5");
  const result = dialog.getByRole("menuitem", { name: /^TEST-5 Browser fixture 5\b/ });
  await expect(result).toBeVisible();
  await expect(dialog.getByText("Searching Jira…")).toHaveCount(0);
  await capture(dialog, "results");
  await result.hover();
  await expect(result).toHaveAttribute("data-focused");
  await capture(dialog, "hover");
  await search.press("ArrowRight");
  await expect(dialog.getByRole("complementary", { name: "Quick look" })).toContainText("Browser fixture 5");
  await capture(dialog, "quick-look");
  await search.press("Alt+Enter");
  const actions = page.getByRole("dialog", { name: "More actions", exact: true });
  await capture(actions, "more-actions");
  await page.keyboard.press("Escape");
  await expect(search).toBeFocused();
  // Left exits quick look; Escape now dismisses the entire dialog, as live does.
  await search.press("ArrowLeft");
  await expect(dialog.getByRole("complementary", { name: "Quick look" })).toHaveCount(0);
  await search.fill("no-such-synthetic-issue");
  await expect(dialog.getByText("Searching Jira…")).toHaveCount(0);
  await expect(dialog.getByText("No additional issues in Jira", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("menuitem")).toHaveCount(1);
  await capture(dialog, "empty");

  await search.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+k");
  const commands = page.getByRole("dialog", { name: "Search issues and commands", exact: true });
  await capture(commands, "commands");
  await commands.getByRole("textbox").press("Escape");
  await expect(commands).toHaveCount(0);
});

test("search dialog loading and recent history", async ({ page, app }) => {
  await app.seed();
  await expect(page.getByRole("grid").first()).toBeVisible();
  const release = Promise.withResolvers<void>();
  await page.route("**/api/search?*", async (route) => {
    await release.promise;
    await route.fulfill({ json: [] });
  });
  await page.keyboard.press("/");
  const dialog = page.getByRole("dialog", { name: "Search issues", exact: true });
  const search = dialog.getByRole("textbox");
  try {
    await search.fill("fixture 5");
    await expect(dialog.getByText("Searching Jira…")).toBeVisible();
    await capture(dialog, "loading");
  } finally {
    release.resolve();
  }
  await expect(dialog.getByText("Searching Jira…")).toHaveCount(0);
  await dialog.getByRole("menuitem", { name: /^TEST-5 Browser fixture 5\b/ }).click();
  await expect(page.getByRole("textbox", { name: "Issue title" })).toHaveValue("Browser fixture 5");
  await page.keyboard.press("Escape");
  await page.keyboard.press("/");
  await expect(dialog.getByText("Recent", { exact: true })).toBeVisible();
  await capture(dialog, "recent");
});
