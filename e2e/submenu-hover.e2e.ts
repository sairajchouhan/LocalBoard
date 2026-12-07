import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./app";

type HoverSample = { ms: number; frames: number; hitTriangle: boolean };

async function hoverToPaint(page: Page, row: Locator, popupName: string, horizontal: number) {
  await expect(row).toBeVisible();
  const box = await row.boundingBox();
  if (!box) throw new Error(`Submenu trigger is missing: ${popupName}`);
  await page.evaluate((name) => {
    const sample = new Promise<HoverSample>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`No pointer movement for ${name}`)), 2000);
      window.addEventListener("pointermove", (event) => {
        clearTimeout(timeout);
        const hitTriangle = event.target instanceof Element && event.target.hasAttribute("data-safe-triangle");
        const selector = `[role="dialog"][aria-label="${CSS.escape(name)}"]`;
        let frames = 0;
        const frame = () => {
          frames++;
          const first = document.querySelector(selector)?.querySelector('[role^="menuitem"]');
          if (first?.getClientRects().length && getComputedStyle(first).visibility === "visible") {
            resolve({ ms: performance.now() - event.timeStamp, frames, hitTriangle });
          } else if (performance.now() - event.timeStamp < 1500) {
            requestAnimationFrame(frame);
          } else {
            reject(new Error(`Submenu didn't render rows: ${name}`));
          }
        };
        requestAnimationFrame(frame);
      }, { capture: true, once: true });
    });
    Object.assign(window, { submenuSample: sample });
  }, popupName);
  await page.mouse.move(box.x + box.width * horizontal, box.y + box.height / 2);
  return page.evaluate<HoverSample>("window.submenuSample");
}

test("submenu hover sweep across board filters and issue actions", async ({ page, app }, info) => {
  await app.seed({
    writable: true,
    epics: true,
    catalog: {
      users: Array.from({ length: 600 }, (_, i) => `Person ${i}`),
      labels: Array.from({ length: 300 }, (_, i) => `label-${i}`),
    },
  });
  const card = page.getByRole("row", { name: /TEST-4 Browser fixture 4/ }).first();
  await expect(card).toBeVisible();
  const results = [];
  for (const horizontal of [0.4, 0.7, 0.4, 0.7, 0.4, 0.7]) {
    await page.getByRole("button", { name: "Add filter", exact: true }).click();
    for (const [i, name] of ["Assignee", "Status", "Priority", "Labels"].entries()) {
      const row = page.getByRole("menuitem", { name, exact: true }).first();
      results.push({ group: "Filter", name, horizontal, ...(await hoverToPaint(page, row, `${name} filter`, i % 2 ? 1 - horizontal : horizontal)) });
    }
    await page.keyboard.press("Escape");
    await card.click({ button: "right", position: { x: 20, y: 15 } });
    const actions = page.getByRole("dialog", { name: "Issue options" });
    for (const [i, name] of ["Status", "Priority", "Assignee", "Due date", "Labels", "Copy"].entries()) {
      const row = actions.getByRole("menuitem", { name, exact: true });
      results.push({ group: "Issue actions", name, horizontal, ...(await hoverToPaint(page, row, name, i % 2 ? 1 - horizontal : horizontal)) });
    }
    await page.keyboard.press("Escape");
    await expect(actions).toHaveCount(0);
  }
  await info.attach("hover-samples", { body: JSON.stringify(results, null, 2), contentType: "application/json" });
  if (process.env.SUBMENU_TRACE) console.log(JSON.stringify(results));
  // Catches the old 150ms+50ms pointer guard (~215ms median) while tolerating a single GC/paint spike on 2-core CI VMs.
  const intercepted = results.filter(({ hitTriangle }) => hitTriangle).map(({ ms }) => ms).sort((a, b) => a - b);
  if (intercepted.length) {
    expect(intercepted[Math.floor(intercepted.length / 2)]!).toBeLessThan(125);
  }
  const ceiling = process.env.CI ? 250 : 125;
  expect(results.filter(({ ms }) => ms >= ceiling)).toEqual([]);
});

test("a diagonal move into a submenu keeps its options selectable", async ({ page, app }) => {
  await app.seed({ writable: true, jiraEdits: true });
  const card = page.getByRole("row", { name: /TEST-4 Browser fixture 4/ }).first();
  await card.click({ button: "right", position: { x: 20, y: 15 } });
  const menu = page.getByRole("dialog", { name: "Issue options" });
  const trigger = menu.getByRole("menuitem", { name: "Priority", exact: true });
  await hoverToPaint(page, trigger, "Priority", 0.35);
  const child = page.getByRole("dialog", { name: "Priority" });
  const option = child.getByRole("menuitem", { name: /^Low\b/ });
  await expect(option).toBeVisible();
  const box = await option.boundingBox();
  if (!box) throw new Error("Priority choice is missing");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 });
  await expect(option).toBeVisible();
  await option.click();
  await expect(menu).toHaveCount(0);
  await expect.poll(async () => (await app.jiraIssue("TEST-4")).issue.priority).toBe("Low");
});
