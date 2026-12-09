import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./app";

/** Linear's sidebar values (startup-root sidebar theme), per theme. */
const LINEAR = {
  dark: {
    label: "lch(60.621 1.2 272)",
    title: "lch(100 0 272)",
    hover: "lch(8.445 1.3 272)",
    active: "lch(13.845 1.3 272)",
    focus: "lch(47.918 59.303 288.421)",
    pressed: "lch(10.695 0.85 272)",
  },
  light: {
    label: "lch(37.776 1.25 282)",
    title: "lch(9.444 0 282)",
    hover: "lch(91.64 0.5 282)",
    active: "lch(89.54 0.5 282)",
    focus: "lch(53 52.26 286.91)",
    pressed: "lch(89.44 0.5 282)",
  },
} as const;

const nav = (page: Page) => page.getByRole("navigation", { name: "Main navigation" });
/** Computed values, numbers rounded to 3 places (WebKit prints lch(60.620998 …) for lch(60.621 …)). */
const style = async (locator: Locator, ...props: string[]) =>
  (await locator.evaluate((el, props) => props.map((p) => getComputedStyle(el).getPropertyValue(p)), props)).map((v) =>
    v.replace(/\d+\.\d+/g, (n) => String(+(+n).toFixed(3))),
  );
/** WebKit, like Safari, doesn't Tab to buttons or focus them on click, so focus order and focus return are Chromium's. */
const tabsToButtons = (browserName: string) => browserName !== "webkit";
const box = async (locator: Locator) => {
  const b = await locator.boundingBox();
  if (!b) throw new Error("not laid out");
  return { x: Math.round(b.x), y: Math.round(b.y * 2) / 2, width: Math.round(b.width), height: Math.round(b.height) };
};

for (const theme of ["dark", "light"] as const) {
  test(`${theme}: rows rest, hover and select in Linear's sidebar colors, one row selected`, async ({ page, app }) => {
    await page.emulateMedia({ colorScheme: theme });
    await app.seed();
    const sidebar = nav(page);
    const epics = sidebar.getByRole("link", { name: "Epics", exact: true });
    await expect(epics).toBeVisible();
    await page.mouse.move(800, 500);
    expect(await style(epics, "color", "background-color")).toEqual([LINEAR[theme].label, "rgba(0, 0, 0, 0)"]);
    await epics.hover();
    expect(await style(epics, "color", "background-color", "transition-duration")).toEqual([
      LINEAR[theme].title,
      LINEAR[theme].hover,
      "0s",
    ]);
    await epics.click();
    await page.mouse.move(800, 500);
    await expect(epics).toHaveAttribute("aria-current", "page");
    expect(await style(epics, "color", "background-color")).toEqual([LINEAR[theme].title, LINEAR[theme].active]);
    // One step past: another row takes the selection, never two at once.
    await sidebar.getByRole("link", { name: /^Inbox/ }).click();
    await expect(sidebar.locator("[aria-current='page']")).toHaveCount(1);
  });
}

test("geometry: 12px inset, 28px rows 29px apart, first row at 61, header 16px below the group", async ({ page, app }) => {
  await app.seed();
  const sidebar = nav(page);
  const inbox = await box(sidebar.getByRole("link", { name: /^Inbox/ }));
  const mine = await box(sidebar.getByRole("link", { name: "My issues" }));
  expect(inbox).toEqual({ x: 12, y: 61, width: 220, height: 28 });
  expect(mine.y - inbox.y).toBe(29);
  const epics = await box(sidebar.getByRole("link", { name: "Epics", exact: true }));
  const header = await box(sidebar.locator(".sidebar-section-header").first());
  expect(header.y - (epics.y + epics.height)).toBe(16);
  expect(header).toMatchObject({ x: 12, width: 220, height: 28 });
  expect(await box(sidebar.getByRole("button", { name: "Workspace menu" }))).toMatchObject({ y: 16, height: 28 });
});

test("keyboard focus draws Linear's ring inside the row, one ring at a time", async ({ page, app, browserName }) => {
  test.skip(!tabsToButtons(browserName), "WebKit doesn't Tab to buttons");
  await page.emulateMedia({ colorScheme: "dark" });
  await app.seed();
  const sidebar = nav(page);
  await sidebar.getByRole("button", { name: "Workspace menu" }).focus();
  await page.keyboard.press("Tab");
  await expect(sidebar.getByRole("button", { name: "Search" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(sidebar.getByRole("button", { name: "Create new issue" })).toBeFocused();
  await page.keyboard.press("Tab");
  const inbox = sidebar.getByRole("link", { name: /^Inbox/ });
  await expect(inbox).toBeFocused();
  expect(await style(inbox, "outline-style", "outline-width", "outline-offset", "outline-color")).toEqual([
    "solid",
    "1px",
    "-1px",
    LINEAR.dark.focus,
  ]);
  await page.keyboard.press("Tab");
  await expect(sidebar.getByRole("link", { name: "My issues" })).toBeFocused();
  await expect(page.locator(":focus-visible")).toHaveCount(1);
});

test("section header: hover fill, a caret that turns, a + shown on hover, Alt+click folds every section", async ({ page, app }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await app.seed();
  const sidebar = nav(page);
  const header = sidebar.locator(".sidebar-section-header").first();
  const add = header.getByRole("button", { name: "Add space" });
  await page.mouse.move(800, 500);
  expect(await style(add.locator(".."), "opacity")).toEqual(["0"]);
  await header.hover();
  expect(await style(header, "background-color")).toEqual([LINEAR.dark.hover]);
  expect(await style(add.locator(".."), "opacity")).toEqual(["1"]);
  const caret = header.locator(".sidebar-section-caret");
  await expect(caret).toHaveCSS("transform", /matrix\(0, 1, -1, 0/);
  const trigger = sidebar.getByRole("button", { name: "Collapse your spaces section" });
  await trigger.click();
  await expect(sidebar.getByRole("button", { name: "Expand your spaces section" })).toHaveAttribute("aria-expanded", "false");
  await expect(sidebar.getByRole("link", { name: "Browser audit" })).toHaveCount(0);
  await expect(caret).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)");
  // Alt+click opens every section at once; one step past, they all close together.
  await sidebar.getByRole("button", { name: "Expand your spaces section" }).click({ modifiers: ["Alt"] });
  await expect(sidebar.getByRole("button", { name: /^Collapse .* section$/ })).toHaveCount(await sidebar.locator(".sidebar-section").count());
  await sidebar.getByRole("button", { name: "Collapse views section" }).click({ modifiers: ["Alt"] });
  await expect(sidebar.getByRole("button", { name: /^Collapse .* section$/ })).toHaveCount(0);
});

test("top bar: Search opens search pressed and Escape gives focus back; Create opens the composer", async ({ page, app, browserName }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await app.seed();
  const search = nav(page).getByRole("button", { name: "Search" });
  expect(await box(search)).toMatchObject({ width: 28, height: 28, y: 16 });
  await search.click();
  await expect(page.getByPlaceholder("Type a command or search…")).toBeFocused();
  await expect(search).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await style(search, "background-color"))[0]).toBe(LINEAR.dark.pressed);
  await page.keyboard.press("Escape");
  if (tabsToButtons(browserName)) await expect(search).toBeFocused();
  await expect(search).toHaveAttribute("aria-pressed", "false");
  await nav(page).getByRole("button", { name: "Create new issue" }).click();
  await expect(page.getByRole("dialog", { name: /issue/i })).toBeVisible();
});

test("menus from the sidebar draw Linear's thinPixel lch(25.68) ring, submenus too", async ({ page, app }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await app.seed();
  await nav(page).getByRole("link", { name: /^Inbox/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Badge" }).hover();
  const rings = page.locator(".view-popup");
  await expect(rings).toHaveCount(2);
  // thinPixel: 0.5px on a 2x screen, 1px at 1x.
  const thin = await page.evaluate(() => (devicePixelRatio >= 2 ? "0.5px" : "1px"));
  for (const ring of await rings.all())
    expect(await style(ring, "border-top-width", "border-top-color", "background-color")).toEqual([thin, "lch(25.68 1.93 272)", "lch(12.72 0.85 272)"]);
});

test("a section header's right-click lists Members, Spaces and Customize sidebar…, as Linear's Members, Teams", async ({ page, app }) => {
  await app.seed();
  await nav(page).getByRole("button", { name: /your spaces section/i }).click({ button: "right" });
  const menu = page.getByRole("menu").filter({ has: page.getByRole("menuitem", { name: /^Members/ }) });
  await expect(menu.getByRole("menuitem")).toHaveText([/^Members/, /^Spaces/, /^Customize sidebar…/]);
  await menu.getByRole("menuitem", { name: /^Spaces/ }).click();
  await expect(menu).toHaveCount(0);
  // One step past: the space picker lists the fixture's space and opens it.
  await page.getByRole("dialog", { name: "Open space" }).getByRole("menuitem", { name: "Browser audit" }).click();
  await expect(page.getByRole("grid", { name: "Todo" })).toBeVisible();
  await nav(page).getByRole("button", { name: /your spaces section/i }).click({ button: "right" });
  await menu.getByRole("menuitem", { name: /^Members/ }).click();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a space row draws its Jira project's avatar as the 16px team icon, and its initial when the avatar fails", async ({ page, app }) => {
  await app.seed();
  const origin = new URL(page.url()).origin;
  const withAvatar = (avatar: string) => (route: import("@playwright/test").Route) =>
    route.fetch().then(async (res) => {
      const boards = (await res.json()) as { project?: object | null }[];
      return route.fulfill({ response: res, json: boards.map((b) => ({ ...b, project: { key: "TEST", name: "Audit", avatar } })) });
    });
  await page.route("**/api/boards", withAvatar(`${origin}/__avatar/alex.png`));
  await page.reload();
  const row = nav(page).getByRole("link", { name: /Browser audit/ });
  const icon = row.locator("img");
  await expect(icon).toHaveAttribute("src", /\/api\/avatar\?url=/);
  await expect.poll(() => icon.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  expect(await box(icon)).toMatchObject({ width: 16, height: 16 });
  // One step past: an avatar that fails falls back to the initial tile, and the row still opens the space.
  await page.unroute("**/api/boards");
  await page.route("**/api/boards", withAvatar(`${origin}/__avatar/missing.png`));
  await page.reload();
  await expect(row.locator("img")).toHaveCount(0);
  await expect(row).toContainText("B");
  await row.click();
  await expect(page.getByRole("grid", { name: "Todo" })).toBeVisible();
});

test("light: Search stays pressed in Linear's light fill while search is open", async ({ page, app }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await app.seed();
  const search = nav(page).getByRole("button", { name: "Search" });
  await search.click();
  await expect(search).toHaveAttribute("aria-pressed", "true");
  await page.mouse.move(900, 600);
  await expect.poll(async () => (await style(search, "background-color"))[0]).toBe(LINEAR.light.pressed);
  await page.keyboard.press("Escape");
  await expect(search).toHaveAttribute("aria-pressed", "false");
});

test("a space row shows its … on hover, which opens the space menu with Favorite ⌥F", async ({ page, app, browserName }) => {
  await app.seed();
  const row = nav(page).locator(".sidebar-row").filter({ has: page.getByRole("link", { name: "Browser audit" }) });
  const more = row.getByRole("button", { name: "Space menu" });
  await page.mouse.move(800, 500);
  await expect(more).toHaveCSS("opacity", "0");
  await row.hover();
  await expect(more).toHaveCSS("opacity", "1");
  await more.click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "Favorite" }).locator("kbd")).toHaveText([/⌥|Alt/, "F"]);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  if (tabsToButtons(browserName)) await expect(more).toBeFocused();
});

test("collapse slides the sidebar out, the left edge floats it in, Escape and ⌘\\ close it", async ({ page, app }) => {
  await app.seed();
  // Collapsed, the sidebar is inert (out of the accessibility tree), so it is found by its element here.
  const sidebar = page.locator("nav.sidebar-panel");
  const slot = page.locator(".sidebar-slot");
  await expect(page.getByRole("grid", { name: "Todo" })).toBeVisible();
  await page.mouse.move(800, 500);
  await page.keyboard.press("[");
  await expect(slot).toHaveAttribute("data-collapsed");
  await expect(page.locator("main")).toHaveCSS("margin-left", "0px");
  await expect.poll(async () => (await page.locator("main").boundingBox())?.x).toBe(8);
  await expect(sidebar).toHaveCSS("visibility", "hidden");
  await page.mouse.move(2, 500);
  await expect(slot).toHaveAttribute("data-floating");
  await expect.poll(async () => (await sidebar.boundingBox())?.x).toBe(0);
  expect((await sidebar.boundingBox())?.y).toBeCloseTo(41.5, 0);
  await page.keyboard.press("Escape");
  await expect(slot).not.toHaveAttribute("data-floating");
  await page.keyboard.press(process.platform === "darwin" ? "Meta+\\" : "Control+\\");
  await expect(slot).toHaveAttribute("data-floating");
  // Leaving it closes it after Linear's delay; one step past, [ docks it again.
  await page.mouse.move(900, 500);
  await page.mouse.move(905, 505);
  await expect(slot).not.toHaveAttribute("data-floating", { timeout: 2000 });
  await page.keyboard.press("[");
  await expect(slot).not.toHaveAttribute("data-collapsed");
  await expect.poll(async () => (await sidebar.boundingBox())?.x).toBe(0);
});

test("between 768 and 879px the sidebar is forced collapsed; [ floats it over the page and Escape closes it", async ({ page, app }) => {
  await page.setViewportSize({ width: 820, height: 800 });
  await app.seed();
  const slot = page.locator(".sidebar-slot");
  const sidebar = page.locator("nav.sidebar-panel");
  await expect(slot).toHaveAttribute("data-collapsed");
  await expect.poll(async () => (await page.locator("main").boundingBox())?.x).toBe(8);
  await expect(sidebar).toHaveCSS("visibility", "hidden");
  await page.mouse.move(600, 500);
  await page.keyboard.press("[");
  await expect(slot).toHaveAttribute("data-floating");
  await expect.poll(async () => (await sidebar.boundingBox())?.x).toBe(0);
  // Floating, it covers the page instead of pushing it.
  expect((await page.locator("main").boundingBox())?.x).toBe(8);
  await page.keyboard.press("Escape");
  await expect(slot).not.toHaveAttribute("data-floating");
  // One step past: widening the window docks it again, nothing left floating.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(slot).not.toHaveAttribute("data-collapsed");
  await expect(slot).not.toHaveAttribute("data-floating");
  await expect(nav(page).getByRole("link", { name: /^Inbox/ })).toBeVisible();
});

test("Help in the footer opens the Help menu; Keyboard shortcuts opens the shortcuts sheet", async ({ page, app }) => {
  await app.seed();
  const help = page.getByRole("button", { name: "Open Help menu" });
  await expect(help).toBeVisible();
  const at = await box(help);
  expect(at.width).toBe(24);
  await help.click();
  const menu = page.getByRole("menu").filter({ has: page.getByRole("menuitem", { name: /Keyboard shortcuts/ }) });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem")).toHaveText([/Keyboard shortcuts/, /Settings/]);
  await menu.getByRole("menuitem", { name: /Keyboard shortcuts/ }).click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Shift+? opens the same menu from the keyboard.
  await page.keyboard.press("Shift+?");
  await expect(menu).toBeVisible();
  // One step past: Settings opens settings and closes the menu.
  await menu.getByRole("menuitem", { name: /Settings/ }).click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(1);
});

test("the resize handle drags the width within 192..330, keeps it after reload, and collapses below 48px", async ({ page, app }) => {
  await app.seed();
  const handle = page.locator(".sidebar-resize");
  const slot = page.locator(".sidebar-slot");
  const width = async () => Math.round((await slot.boundingBox())!.width);
  const at = await handle.boundingBox();
  const x = at!.x + at!.width / 2,
    y = at!.y + 200;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 200, y, { steps: 8 });
  const samples = page.evaluate(
    () =>
      new Promise<number[]>((done) => {
        const slot = document.querySelector(".sidebar-slot")!;
        const out: number[] = [];
        const tick = () => {
          out.push(slot.getBoundingClientRect().width);
          if (out.length < 20) requestAnimationFrame(tick);
          else done(out);
        };
        requestAnimationFrame(tick);
      }),
  );
  await page.mouse.up();
  // Released, it stays where it was dropped: no snap back to the old width and spring out again.
  expect(Math.min(...(await samples).slice(2))).toBeGreaterThan(325);
  await expect.poll(width).toBe(330);
  await page.reload();
  await expect.poll(width).toBe(330);
  const again = await handle.boundingBox();
  await page.mouse.move(again!.x + 3, y);
  await page.mouse.down();
  await page.mouse.move(20, y, { steps: 10 });
  await page.mouse.up();
  await expect(slot).toHaveAttribute("data-collapsed");
});

test("Badge ▸ Dot draws Linear's 8px dot; Customize sidebar hides and reorders the top items", async ({ page, app }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await app.seed();
  const sidebar = nav(page);
  const inbox = sidebar.getByRole("link", { name: /^Inbox/ });
  await inbox.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Badge" }).hover();
  await expect(page.getByRole("menuitem", { name: "Default (Count)" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Dot" }).click();
  const dot = sidebar.locator(".sidebar-dot");
  await expect(dot).toHaveCount(1);
  await expect.poll(async () => Math.round((await dot.boundingBox())!.width)).toBe(8);
  expect(await style(dot, "background-color")).toEqual(["lch(35.024 1.2 272)"]);
  await inbox.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Customize sidebar" }).click();
  const dialog = page.getByRole("dialog", { name: "Customize sidebar" });
  await dialog.getByRole("button", { name: /^Epics/ }).click();
  await page.getByRole("option", { name: "Don't show" }).click();
  await expect(sidebar.getByRole("link", { name: "Epics", exact: true })).toHaveCount(0);
  await expect(dialog.locator(".customize-row[data-hidden]")).toHaveCount(1);
  const handle = dialog.getByRole("button", { name: "Reorder My issues" });
  const from = (await handle.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y - 30, { steps: 8 });
  await page.mouse.up();
  await expect(dialog.locator(".customize-item")).toHaveText(["My issues", "Inbox", "Epics"]);
  await page.keyboard.press("Escape");
  await expect(sidebar.locator(".sidebar-group a")).toHaveText([/My issues/, /Inbox/]);
  // One step past: Epics waits under More.
  await sidebar.getByRole("button", { name: "More" }).click();
  await expect(page.getByRole("menuitem", { name: /Epics/ })).toBeVisible();
});
