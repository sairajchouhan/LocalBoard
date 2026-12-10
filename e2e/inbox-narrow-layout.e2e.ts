import { expect, test } from "./app";
import type { Page } from "@playwright/test";

/**
 * Inbox at a narrow window: every popup stays on screen, and the open notification/issue pane takes the content area
 * over the list the same way whether the window was loaded at that width or resized into it.
 */
const inbox = (page: Page) => page.getByRole("region", { name: "Inbox" });
const list = (page: Page) => page.locator('section[aria-label="Inbox"]');
/** The inbox's right pane: the box after the list (an issue pane is an `aside`, a notification pane a `div`). */
const pane = (page: Page) =>
  page.locator('xpath=//section[@aria-label="Inbox"]/following-sibling::*[1]');
const displayOptions = (page: Page) => page.getByRole("dialog", { name: "Display options" });

async function openInbox(page: Page, fixtureUrl: string) {
  // Below 768px the sidebar is an overlay with no nav links on the page; the URL is the reliable way in.
  await page.goto(`${fixtureUrl}/inbox`);
  await expect(inbox(page).getByRole("link").first()).toBeVisible();
}

/** The right pane must take the content area over the list, never sit squeezed in a sliver beside it. */
async function expectPaneTakesOver(page: Page) {
  const box = await pane(page).boundingBox();
  const listBox = await list(page).boundingBox();
  expect(box, "the pane is laid out").not.toBeNull();
  expect(listBox, "the list is laid out").not.toBeNull();
  // Whole: it starts at or before the list and reaches its far edge.
  expect(box!.x, "the pane starts at the list's edge").toBeLessThanOrEqual(listBox!.x + 1);
  expect(box!.x + box!.width, "the pane covers the list").toBeGreaterThanOrEqual(listBox!.x + listBox!.width - 1);
  expect(box!.width, "no sliver").toBeGreaterThan(400);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(await page.evaluate(() => innerWidth));
}

test("Display options stays inside a 600px window instead of running off the right edge", async ({ page, app, fixtureUrl }) => {
  await page.setViewportSize({ width: 600, height: 900 });
  await app.seed({ writable: true });
  await openInbox(page, fixtureUrl);

  const trigger = page.getByRole("button", { name: "Display options" });
  const before = (await trigger.boundingBox())!;
  await trigger.click();
  const panel = displayOptions(page);
  await expect(panel).toBeVisible();

  // Linear at 600px: the panel's right edge sits inside the window, under the trigger it can no longer fit beside.
  const box = (await panel.boundingBox())!;
  expect(box.x, "left edge on screen").toBeGreaterThanOrEqual(12);
  expect(box.x + box.width, "right edge on screen").toBeLessThanOrEqual(600 - 12 + 0.5);
  expect(box.width, "the whole panel is shown, not clipped").toBeGreaterThan(280);
  await expect(panel.getByText("Enable priority inbox", { exact: true })).toBeVisible();
  await expect(panel.getByText("Show unread first", { exact: true })).toBeVisible();
  // Opening the panel does not move the button it opened from.
  expect((await trigger.boundingBox())!.x).toBe(before.x);

  // One step past: a control in the clamped panel still works, and Escape closes it with focus back on the trigger.
  await panel.getByText("Show snoozed", { exact: true }).click();
  await expect(panel.getByRole("switch", { name: "Show snoozed" })).toBeChecked();
  const reopened = (await panel.boundingBox())!;
  expect(reopened.x + reopened.width).toBeLessThanOrEqual(600 - 12 + 0.5);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("Display options keeps its place under the trigger on a wide window", async ({ page, app, fixtureUrl }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await app.seed({ writable: true });
  await openInbox(page, fixtureUrl);
  const trigger = page.getByRole("button", { name: "Display options" });
  await trigger.click();
  const panel = displayOptions(page);
  await expect(panel).toBeVisible();
  const [triggerBox, panelBox] = [(await trigger.boundingBox())!, (await panel.boundingBox())!];
  expect(Math.abs(panelBox.x - triggerBox.x), "the panel's start edge follows the trigger").toBeLessThanOrEqual(1);
  expect(panelBox.y).toBeGreaterThanOrEqual(triggerBox.y + triggerBox.height);
});

test("resizing below 1024px hands the content area to the open issue pane, as a fresh load at that width does", async ({
  page,
  app,
  fixtureUrl,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await app.seed({ writable: true });
  await openInbox(page, fixtureUrl);
  await inbox(page).getByRole("link", { name: /^(Unread|Read) TEST-1 / }).click();
  await expect(page.locator('aside[data-mode="side"]')).toBeVisible();
  // The wide window keeps the split: list and pane side by side.
  const wide = (await pane(page).boundingBox())!;
  const wideList = (await list(page).boundingBox())!;
  expect(wideList.width).toBeGreaterThan(300);
  expect(wide.x).toBeGreaterThanOrEqual(wideList.x + wideList.width - 1);

  // Below 1024px the pane takes over instead of squeezing beside the list (1000px is where it was a 131px column).
  await page.setViewportSize({ width: 1000, height: 900 });
  await expectPaneTakesOver(page);

  await page.setViewportSize({ width: 600, height: 900 });
  await expectPaneTakesOver(page);
  const resized = await page.evaluate(() => {
    const paneEl = document.querySelector<HTMLElement>('section[aria-label="Inbox"]')!.nextElementSibling as HTMLElement;
    const style = getComputedStyle(paneEl);
    return { position: style.position, width: Math.round(paneEl.getBoundingClientRect().width) };
  });
  expect(resized.position).toBe("absolute");

  // A fresh load at the same width and the same open row lands on that same layout.
  const url = page.url();
  await page.reload();
  await expect(page.locator('aside[data-mode="side"]')).toBeVisible();
  await expectPaneTakesOver(page);
  const fresh = await page.evaluate(() => {
    const paneEl = document.querySelector<HTMLElement>('section[aria-label="Inbox"]')!.nextElementSibling as HTMLElement;
    const style = getComputedStyle(paneEl);
    return { position: style.position, width: Math.round(paneEl.getBoundingClientRect().width) };
  });
  expect(fresh).toEqual(resized);
  expect(page.url()).toBe(url);

  // One step past the resize: moving the selection keeps the pane whole, and Escape gives the list back full width.
  await page.keyboard.press("j");
  await expect(page.locator('[data-inbox-row][aria-current="true"]')).toHaveCount(1);
  await expectPaneTakesOver(page);
  await page.keyboard.press("Escape");
  await expect(pane(page)).toBeHidden();
  const listBox = (await list(page).boundingBox())!;
  expect(listBox.width).toBeGreaterThanOrEqual(600 - 100);
});

test("a live resize to 1000px keeps a notification's pane readable, not a 64px sliver", async ({ page, app, fixtureUrl }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await app.seed({ writable: true });
  await openInbox(page, fixtureUrl);
  // A page notification's issue is not in the mirror, so the pane shows the notification itself.
  await app.pushInbox({ n: 9001, key: "", title: "", message: "Rin updated your page", page: true });
  await page.reload();
  await expect(inbox(page).getByRole("link", { name: /Made-up design notes/ })).toBeVisible({ timeout: 20_000 });
  await inbox(page).getByRole("link", { name: /Made-up design notes/ }).click();
  await expect(page.locator("[data-inbox-notification-pane]")).toBeVisible();

  await page.setViewportSize({ width: 1000, height: 900 });
  await expectPaneTakesOver(page);
  // The notification itself is still readable inside the pane.
  await expect(page.locator("[data-inbox-notification-pane]")).toBeVisible();
});

test("the split view survives down to 1024px", async ({ page, app, fixtureUrl }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await app.seed({ writable: true });
  await openInbox(page, fixtureUrl);
  await inbox(page).getByRole("link", { name: /^(Unread|Read) TEST-1 / }).click();
  await expect(page.locator('aside[data-mode="side"]')).toBeVisible();
  const listBox = (await list(page).boundingBox())!;
  const paneBox = (await pane(page).boundingBox())!;
  expect(listBox.width).toBeGreaterThan(300);
  expect(paneBox.x).toBeGreaterThanOrEqual(listBox.x + listBox.width - 1);
  expect(paneBox.width).toBeGreaterThan(300);
});
