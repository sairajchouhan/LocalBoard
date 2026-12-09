import { expect, test } from "./app";

test("Settings › About checks for updates on demand, then installs the one it finds", async ({ page, app }) => {
  await app.seed();
  await expect(page.getByRole("grid", { name: "Todo" })).toBeVisible();
  await page.keyboard.press("g");
  await page.keyboard.press("s");
  const settings = page.getByRole("dialog", { name: "Preferences" });
  await settings.getByRole("button", { name: "About" }).click();
  await expect(settings.getByRole("heading", { name: "About" })).toBeVisible();
  await expect(settings.getByText("LocalBoard 1.0.0")).toBeVisible();

  // Nothing newer: the check answers in place.
  await settings.getByRole("button", { name: "Check for updates" }).click();
  await expect(settings.getByText("Up to date.")).toBeVisible();

  // A release lands: the next check offers it, and Update installs it.
  await app.release("1.1.0");
  await settings.getByRole("button", { name: "Check for updates" }).click();
  await expect(settings.getByText("Version 1.1.0 is available.")).toBeVisible();
  await settings.getByRole("button", { name: "Update", exact: true }).click();
  await expect(settings.getByText("Installing. LocalBoard reconnects on its own.")).toBeVisible();
  await expect(settings.getByRole("button", { name: "Updating…" })).toBeDisabled();
  // The browser app has no desktop updater.
  await expect(settings.getByText("Desktop app")).toHaveCount(0);
});
