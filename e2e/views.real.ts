import { expect, openBoard, runId, test } from "./jira";

test("saved view changes require Save to view and Reset restores the saved settings", async ({ page, jira }) => {
  await openBoard(page, "SAM1-8", jira.before("SAM1-8"));
  const client = await (await page.request.get("/api/client")).json();
  expect(new URL(client.site).hostname).not.toBe("contentstack.atlassian.net");
  expect(client.writable).toBe(true);
  const name = `View changes ${runId()}`;
  const sidebar = page.getByRole("navigation", { name: "Main navigation" });
  let id: string | undefined;
  try {
    await sidebar.getByRole("button", { name: "New view", exact: true }).click();
    await page.getByRole("textbox", { name: "View name" }).fill(name);
    const created = page.waitForResponse((r) => r.url().endsWith("/api/views") && r.request().method() === "POST");
    await page.getByRole("button", { name: "Create view" }).click();
    const saved = await (await created).json();
    id = saved.id;
    await expect(sidebar.getByRole("link", { name, exact: true })).toBeVisible();
    const changes = page.getByRole("group", { name: "Unsaved view changes" });
    const temporary = page.getByRole("group", { name: "Temporary filters" });
    const display = page.getByRole("dialog", { name: "Display options" });
    const openDisplay = async () => {
      await page.getByRole("button", { name: "Display options", exact: true }).click();
      await expect(display).toBeVisible();
    };
    const closeDisplay = async () => {
      await page.keyboard.press("Escape");
      await expect(display).toHaveCount(0);
    };
    await expect(changes).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+b");
    await expect(changes).toBeVisible();
    await page.keyboard.press("ControlOrMeta+b");
    await expect(changes).toHaveCount(0);
    // A manual undo is clean, and the next edit still works.
    await page.getByRole("button", { name: "Add filter", exact: true }).click();
    await page.getByRole("menuitem", { name: "Priority", exact: true }).click();
    await page.getByRole("menuitemcheckbox").first().click();
    await page.keyboard.press("Escape");
    await expect(changes).toBeVisible();
    await expect(temporary).toBeVisible();
    await page.keyboard.press("ControlOrMeta+b");
    await page.reload();
    await expect(changes).toBeVisible();
    const unchanged = await (await page.request.get("/api/views")).json();
    expect(unchanged.find((v: { id: string }) => v.id === id)).toEqual(saved);
    await changes.getByRole("button", { name: "Reset", exact: true }).click();
    await expect(changes).toHaveCount(0);
    await expect(temporary).toHaveCount(0);
    await openDisplay();
    await expect(display.getByRole("tab", { name: "List", exact: true })).toHaveAttribute("aria-selected", "true");
    await closeDisplay();
    await openDisplay();
    await display.getByRole("button", { name: "Labels", exact: true }).click();
    await expect(display.getByRole("button", { name: "Labels", exact: true })).toHaveAttribute("aria-pressed", "false");
    await closeDisplay();
    await expect(changes).toBeVisible();
    const savedResponse = page.waitForResponse((r) => r.url().endsWith(`/api/views/${id}`) && r.request().method() === "PUT");
    await changes.getByRole("button", { name: "Save to view", exact: true }).click();
    expect((await savedResponse).ok()).toBe(true);
    await expect(changes).toHaveCount(0);
    await page.reload();
    await expect(changes).toHaveCount(0);
    await openDisplay();
    await expect(display.getByRole("button", { name: "Labels", exact: true })).toHaveAttribute("aria-pressed", "false");
    await closeDisplay();
    // One more edit after reload proves the saved baseline advanced.
    await openDisplay();
    await display.getByRole("button", { name: "Labels", exact: true }).click();
    await closeDisplay();
    await expect(changes).toBeVisible();
    await changes.getByRole("button", { name: "Reset", exact: true }).click();
    await openDisplay();
    await expect(display.getByRole("button", { name: "Labels", exact: true })).toHaveAttribute("aria-pressed", "false");
    await closeDisplay();
    await page.keyboard.press("j");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("textbox", { name: "Issue title", exact: true })).toBeVisible();
    expect(await page.locator("[data-selected='true']").count()).toBeLessThanOrEqual(1);
    expect(await page.locator("[data-focus-visible='true']").count()).toBeLessThanOrEqual(1);
  } finally {
    if (id) {
      const response = await page.request.delete(`/api/views/${id}`);
      expect(response.ok()).toBe(true);
      const remaining = await (await page.request.get("/api/views")).json();
      expect(remaining.some((view: { id: string }) => view.id === id)).toBe(false);
    }
  }
});
