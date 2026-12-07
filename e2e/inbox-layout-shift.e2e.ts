import type { Page } from "@playwright/test";
import { expect, test } from "./app";

/**
 * Opening a mirrored Jira notification from Inbox renders the clean Issue view directly (matching Linear's
 * IssueInboxView), with no async notification banner above the title and zero layout shift across row switches.
 */
const inboxLink = (page: Page) =>
  page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: /^Inbox/ });
const inboxRow = (page: Page, key: string) =>
  page.getByRole("region", { name: "Inbox" }).getByRole("link", { name: new RegExp(`^(Unread|Read) ${key} `) });
const titleTop = (page: Page) => page.locator("#summary").evaluate((el) => el.getBoundingClientRect().top);
const descriptionTop = (page: Page) =>
  page.locator(".issue-detail-content").evaluate((el) => el.getBoundingClientRect().top);
const tops = async (page: Page) => ({ title: await titleTop(page), description: await descriptionTop(page) });

test("mirrored inbox notifications open cleanly with no banner above the title and 0px layout shift", async ({ page, app }) => {
  const contextCalls: string[] = [];
  await page.route("**/api/inbox/context", async (route) => {
    const key = (route.request().postDataJSON() as { item?: { key?: string } } | null)?.item?.key ?? "";
    contextCalls.push(key);
    await route.fulfill({ status: 204 });
  });

  await app.seed({ pullRequests: true });
  await inboxLink(page).click();
  await inboxRow(page, "TEST-1").click();

  const title = page.getByRole("textbox", { name: "Issue title" });
  await expect(title).toHaveValue("Rich browser fixture");
  await expect(page.locator("[data-inbox-jira-context]")).toHaveCount(0);
  const first = await tops(page);

  await inboxRow(page, "TEST-3").click();
  await expect(title).toHaveValue("Browser fixture 3");
  await expect(page.locator("[data-inbox-jira-context]")).toHaveCount(0);

  await inboxRow(page, "TEST-1").click();
  await expect(title).toHaveValue("Rich browser fixture");
  expect(await tops(page)).toEqual(first);
  expect(contextCalls).toEqual([]);
});

test("loading linked pull requests in the Diffs sidebar causes 0px shift on Properties below", async ({ page, app }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  let releasePrs = () => {};
  const prGate = new Promise<void>((resolve) => (releasePrs = resolve));
  await page.route("**/api/issues/TEST-1/pull-requests", async (route) => {
    await prGate;
    await route.continue();
  });

  await app.seed({ pullRequests: true });
  await inboxLink(page).click();
  await inboxRow(page, "TEST-1").click();

  const propsHeading = page.locator("[data-properties]").getByText("Properties", { exact: true });
  await expect(propsHeading).toBeVisible();
  await expect(page.locator("[data-pull-requests-loading]")).toBeVisible();
  const propsTopBefore = await propsHeading.evaluate((el) => el.getBoundingClientRect().top);

  releasePrs();
  await expect(page.locator("[data-pull-requests]")).toBeVisible();
  const propsTopAfter = await propsHeading.evaluate((el) => el.getBoundingClientRect().top);
  expect(propsTopAfter).toBe(propsTopBefore);
});
