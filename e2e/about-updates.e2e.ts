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

test("the sidebar's update pill installs the update the server found", async ({ page, app }) => {
  await app.seed();
  await expect(page.getByRole("grid", { name: "Todo" })).toBeVisible();
  await expect(page.locator(".sidebar-update")).toHaveCount(0);

  // The server's background check finds a release; the page shows it on its next look.
  await app.release("1.1.0");
  await page.evaluate(() => fetch("/api/updates/check", { method: "POST" }));
  await page.reload();
  const pill = page.locator(".sidebar-update");
  await expect(pill).toHaveCount(1);
  await expect(pill).toHaveText(/Update available\s*1\.1\.0/);
  await expect(page.locator(".sidebar-update + #help-menu")).toHaveCount(1);

  await pill.click();
  await expect(pill).toHaveText(/Updating…/);
  await expect(pill).toBeDisabled();
});

test("the desktop pill downloads with a filling bar, then restarts to update", async ({ page, app }) => {
  // A fake Electron shell: it records the pill's calls, and the test drives its updater state.
  await page.addInitScript(() => {
    const base = {
      enabled: true, status: "available", currentVersion: "1.0.0", availableVersion: "1.1.0", downloadedVersion: null,
      downloadPercent: null, checkedAt: null, message: null, errorContext: null, canRetry: false, notAppliedVersion: null, userCheck: 0,
    };
    const shell = window as unknown as { calls: string[]; pushUpdate: (change: object) => void; desktopBridge: object };
    let listener = (_state: object) => {};
    let state = base;
    shell.calls = [];
    shell.pushUpdate = (change) => listener((state = { ...state, ...change }));
    const act = (name: string) => async () => (shell.calls.push(name), { accepted: true, completed: false, state });
    shell.desktopBridge = {
      serverInfo: async () => ({}), setBadgeCount: async () => {}, openExternal: async () => true, focusWindow: async () => {},
      onOpenRoute: () => () => {}, onFlush: () => () => {},
      updateState: async () => state,
      onUpdateState: (next: (state: object) => void) => ((listener = next), () => {}),
      checkForUpdate: act("check"), downloadUpdate: act("download"), installUpdate: act("install"),
    };
  });
  await app.seed();
  const pill = page.locator(".sidebar-update");
  const push = (change: object) => page.evaluate((change) => (window as unknown as { pushUpdate: (c: object) => void }).pushUpdate(change), change);
  const calls = () => page.evaluate(() => (window as unknown as { calls: string[] }).calls);

  await expect(pill).toHaveText(/Update available\s*1\.1\.0/);
  await pill.click();
  expect(await calls()).toEqual(["download"]);

  await push({ status: "downloading", downloadPercent: 40 });
  await expect(pill).toHaveText(/Downloading… 40%/);
  await expect(pill).toBeDisabled();
  await expect.poll(() => pill.evaluate((el) => getComputedStyle(el, "::before").width)).not.toBe("0px");

  await push({ status: "downloaded", downloadedVersion: "1.1.0", downloadPercent: 100 });
  await expect(pill).toHaveText(/Restart to update\s*1\.1\.0/);
  await pill.click();
  await expect(pill).toHaveText(/Restarting…/);
  expect(await calls()).toEqual(["download", "install"]);
});
