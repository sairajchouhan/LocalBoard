import { expect, test } from "./app";

test("opens all active sprints and the whole board, then follows the keyboard focus chain", async ({ app, page }) => {
  await app.seed({ sprints: true });
  await page.getByText("Delivery board", { exact: true }).first().click();
  await page.getByRole("button", { name: "Active sprints", exact: true }).click();
  // Progress counts story points: the done issue's 5 of the sprint's scope.
  await expect(page.getByRole("progressbar", { name: "Launch sprint progress" })).toHaveAttribute("aria-valuenow", "5");
  await expect(page.getByText("7 days overdue")).toBeVisible();
  await expect(page.getByText("Ship welcome screen", { exact: true })).toBeVisible();
  await expect(page.getByText("Finish onboarding", { exact: true })).toBeVisible();
  await expect(page.getByText("Check partner integration", { exact: true })).toBeVisible();
  await expect(page.getByText("Sketch settings page", { exact: true })).toHaveCount(0);
  await expect(page.getByTitle("5 story points", { exact: true })).toBeVisible();

  await page.keyboard.press("j");
  await expect(page.locator("[data-focus-visible='true']")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/issue\/PLAN-/i);
  await page.keyboard.press("Escape");
  await page.keyboard.press("j");
  await expect(page.locator("[data-focus-visible='true']")).toHaveCount(1);
  await page.getByRole("button", { name: "All issues", exact: true }).click();
  await expect(page.getByText("Sketch settings page", { exact: true })).toBeVisible();
  await expect(page.getByText("File old notes", { exact: true })).toBeVisible();
});

test("plans in backlog, reads closed sprint membership, and returns to upcoming from the sidebar", async ({ app, page }) => {
  await app.seed({ sprints: true });
  await page.getByRole("link", { name: "Upcoming", exact: true }).click();
  await expect(page).toHaveURL(/sprint-32$/);
  await expect(page.getByText("Improve onboarding.", { exact: true })).toBeVisible();
  await expect(page.getByText("Add feedback form", { exact: true })).toBeVisible();
  await expect(page.getByText("Sketch settings page", { exact: true })).toHaveCount(0);

  await page.keyboard.press("g");
  await page.keyboard.press("b");
  await expect(page).toHaveURL(/\/backlog$/);
  await expect(page.locator("[data-list-group='Follow-up sprint']")).toContainText("2 story points");
  await expect(page.locator("[data-list-group='Follow-up sprint']")).toContainText("No dates");
  await expect(page.getByText("Sketch settings page", { exact: true })).toBeVisible();
  await expect(page.getByText("Review help copy", { exact: true })).toBeVisible();
  await expect(page.getByText("File old notes", { exact: true })).toHaveCount(0);

  await page.getByRole("link", { name: "Sprints", exact: true }).click();
  await page.getByRole("region", { name: "Past sprints" }).getByRole("button", { name: "Launch prep", exact: true }).click();
  await expect(page).toHaveURL(/sprint-30$/);
  await expect(page.getByText("Prepare launch checklist", { exact: true })).toBeVisible();
  // Sprints lights alone on the sprint page (not the board row too), and nothing in the sprint rows on an issue page.
  await expect(page.locator("[data-sprint-sidebar] [aria-current='page']")).toHaveText("Sprints");
  await expect(page.locator(".sidebar-content [aria-current='page']")).toHaveCount(1);
  await page.getByText("Finish onboarding", { exact: true }).click();
  await expect(page.locator("[data-sprint-sidebar] [aria-current='page']")).toHaveCount(0);
  await expect(page.locator("#prop-sprint")).toHaveText("Launch sprint");
  await expect(page.locator("#prop-sprint-30")).toHaveText("Launch prep");
});

test("filters by sprint and shows sprint as a board grouping", async ({ app, page }) => {
  await app.seed({ sprints: true });
  await page.getByText("Delivery board", { exact: true }).first().click();
  await page.getByRole("button", { name: "All issues", exact: true }).click();
  await page.getByRole("button", { name: "Add filter", exact: true }).click();
  await page.getByRole("menuitem", { name: "Sprint", exact: true }).click();
  await page.getByRole("menuitemcheckbox", { name: /No sprint/ }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Sketch settings page", { exact: true })).toBeVisible();
  await expect(page.getByText("Finish onboarding", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Alt+Shift+KeyG");
  await page.keyboard.type("Sprint");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("grid", { name: "No sprint", exact: true })).toBeVisible();
});

test("adds a Scrum board in Add board and opens its active sprint", async ({ app, page }) => {
  await app.seed({ sprints: "available" });
  await expect(page.getByRole("link", { name: "Sprints", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Add board" }).click();
  const dialog = page.getByRole("dialog", { name: "Add board" });
  await dialog.getByText("Delivery board", { exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/board\/3\/active$/);
  await expect(page.getByText("Finish onboarding", { exact: true })).toBeVisible();
  await expect(page.getByText("Rich browser fixture", { exact: true })).toHaveCount(0);
});

test("moves an issue to a sprint with Shift+C and returns it using the issue's Sprint property", async ({ app, page }) => {
  await app.seed({ sprints: true, writable: true });
  await page.getByRole("link", { name: "Upcoming", exact: true }).click();
  await page.keyboard.press("j");
  await page.keyboard.press("Shift+C");
  // Linear's cycle picker: No sprint on 0, then each open sprint with its dates and status word.
  const rows = page.getByRole("menuitem");
  await expect(rows.first()).toContainText("No sprint");
  await expect(rows.filter({ hasText: "Launch sprint" }).locator("[data-sprint-hint]")).toHaveText(/^\w{3} \d{1,2}(, \d{4})? → \w{3} \d{1,2}(, \d{4})? · Current$/);
  await expect(rows.filter({ hasText: "Follow-up sprint" }).locator("[data-sprint-hint]")).toHaveText("Upcoming");
  await rows.filter({ hasText: "Launch sprint" }).click();
  await expect.poll(async () => (await app.jiraIssue("PLAN-3")).issue.sprintIds).toEqual([31]);
  await expect(page.getByText("Add feedback form", { exact: true })).toHaveCount(0);
  await page.keyboard.press("g");
  await page.keyboard.press("v");
  await page.getByText("Add feedback form", { exact: true }).click();
  const sprint = page.locator("#prop-sprint");
  await expect(sprint).toHaveText("Launch sprint");
  await sprint.click();
  await page.getByRole("menuitem").filter({ hasText: "No sprint" }).click();
  await expect.poll(async () => (await app.jiraIssue("PLAN-3")).issue.sprintIds).toEqual([]);
  // The empty property offers the action, as Linear's "Add to cycle"; the picker names the same choice "No sprint".
  await expect(sprint).toContainText("Add to sprint");
  await page.keyboard.press("Shift+C");
  await expect(page.getByRole("menuitem").filter({ hasText: "No sprint" }).locator(".menu-checkmark")).toHaveCount(1);
  await expect(page.locator(".menu-checkmark")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem")).toHaveCount(0);
  await expect(sprint).toBeVisible();
});

test("reads and edits an issue's estimate through the board's estimation field", async ({ app, page }) => {
  await app.seed({ sprints: true, writable: true });
  await page.getByText("Delivery board", { exact: true }).first().click();
  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  await page.getByText("Sketch settings page", { exact: true }).click();
  const estimate = page.locator("#prop-estimate");
  await expect(estimate).toHaveText("2 story points");
  await page.keyboard.press("Shift+E");
  const input = page.getByPlaceholder("Set estimate to…");
  await expect(input).toBeFocused();
  await input.fill("4");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await app.jiraIssue("PLAN-4")).issue.estimatesByField).toEqual({ customfield_10482: 4 });
  await expect(estimate).toHaveText("4 story points");
  // One step on: the picker is closed, and Shift+E opens it again with the new value checked, 0 clears it.
  await expect(page.getByRole("menuitem")).toHaveCount(0);
  await page.keyboard.press("Shift+E");
  await expect(page.getByRole("menuitem").filter({ hasText: "4 story points" }).locator(".menu-checkmark")).toHaveCount(1);
  await page.keyboard.press("0");
  await expect.poll(async () => (await app.jiraIssue("PLAN-4")).issue.estimatesByField).toBeUndefined();
  await expect(estimate).toContainText("Set estimate");
});

test("the estimate picker names one story point in the singular and keeps its ⇧ E hint inside the menu", async ({ app, page }) => {
  await app.seed({ sprints: true, writable: true });
  await page.getByText("Delivery board", { exact: true }).first().click();
  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  await page.getByText("Sketch settings page", { exact: true }).click();
  await page.keyboard.press("Shift+E");
  const input = page.getByPlaceholder("Set estimate to…");
  await expect(input).toBeFocused();
  await expect(page.getByRole("menuitem").filter({ hasText: "1 story point", hasNotText: "points" })).toHaveCount(1);
  await expect(page.getByRole("menuitem").filter({ hasText: "2 story points" })).toHaveCount(1);
  // Linear's search row keeps its 148px input and widens the menu for a two-key chord, so the hint ends inside it.
  const header = page.locator(".menu-input").filter({ has: input });
  const fit = await header.evaluate((row) => {
    const hint = row.lastElementChild!.getBoundingClientRect(), box = row.getBoundingClientRect();
    return { overflow: row.scrollWidth - row.clientWidth, inside: hint.right <= box.right - 12 };
  });
  expect(fit).toEqual({ overflow: 0, inside: true });
  // One step on: 1 picks the first preset, and the property names it in the singular.
  await page.keyboard.press("1");
  await expect(page.getByRole("menuitem")).toHaveCount(0);
  await expect(page.locator("#prop-estimate")).toHaveText("1 story point");
  await expect.poll(async () => (await app.jiraIssue("PLAN-4")).issue.estimatesByField).toEqual({ customfield_10482: 1 });
});

test("moves and ranks backlog issues by dragging, then creates directly in a future sprint", async ({ app, page }) => {
  await app.seed({ sprints: true, writable: true, createSuccess: true });
  await page.getByRole("link", { name: "Current", exact: true }).click();
  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  const section = page.locator("[data-list-group='Follow-up sprint']");
  await page.getByText("Sketch settings page", { exact: true }).dragTo(section);
  await expect.poll(async () => (await app.jiraIssue("PLAN-4")).issue.sprintIds).toEqual([32]);

  const group = page.getByRole("grid", { name: "Follow-up sprint", exact: true });
  await expect(group.getByText("Sketch settings page")).toBeVisible();
  const before = (await app.jiraIssue("PLAN-3")).issue.rank;
  await group.getByText("Add feedback form", { exact: true }).dragTo(section);
  await expect.poll(async () => (await app.jiraIssue("PLAN-3")).issue.rank).not.toBe(before);

  await page.getByRole("button", { name: "New issue in Follow-up sprint" }).click();
  const composer = page.getByRole("dialog", { name: "Create issue" });
  await composer.getByRole("textbox", { name: "Issue title" }).fill("Plan launch checks");
  await composer.getByRole("button", { name: "Create issue", exact: true }).click();
  await expect(group.getByText("Plan launch checks", { exact: true })).toBeVisible();
  await expect.poll(async () => (await app.jiraIssues()).find((issue) => issue.summary === "Plan launch checks")?.sprintIds).toEqual([32]);

  await page.getByRole("button", { name: "New issue in Backlog" }).click();
  await composer.getByRole("textbox", { name: "Issue title" }).fill("Write test notes");
  await composer.getByRole("button", { name: "Create issue", exact: true }).click();
  await expect(page.getByRole("grid", { name: "Backlog", exact: true }).getByText("Write test notes", { exact: true })).toBeVisible();
  await expect.poll(async () => (await app.jiraIssues()).find((issue) => issue.summary === "Write test notes")?.sprintIds).toEqual([]);
});

test("creates, edits, starts, completes into a future sprint, and deletes from sprint management", async ({ app, page }) => {
  await app.seed({ sprints: true, writable: true });
  await page.getByRole("link", { name: "Sprints", exact: true }).click();
  await page.getByRole("button", { name: "Create sprint", exact: true }).click();
  let dialog = page.getByRole("dialog", { name: "Create sprint" });
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("Stabilization");
  await dialog.getByRole("textbox", { name: "Goal" }).fill("Fix launch issues.");
  await dialog.getByRole("button", { name: "Create sprint" }).click();

  const open = async (sprint: string, action: string) => {
    await page.getByRole("button", { name: `Options for ${sprint}`, exact: true }).click();
    await page.getByRole("menuitem", { name: action, exact: true }).click();
    return page.getByRole("dialog", { name: action, exact: true });
  };
  dialog = await open("Stabilization", "Edit sprint");
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("Release hardening");
  await dialog.getByRole("textbox", { name: "Goal" }).fill("Resolve release blockers.");
  // The app's date picker: the month opens on today, Enter picks the focused day, ↓↓ is two weeks on.
  const day = (days: number) => page.evaluate((n) => new Date(Date.now() + n * 86_400_000)
    .toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }), days);
  await dialog.getByRole("button", { name: "Start date: Set date" }).click();
  await expect(page.locator("[data-surface='date-picker']")).toBeVisible();
  await page.keyboard.press("Enter");
  await dialog.getByRole("button", { name: "End date: Set date" }).click();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("button", { name: `Start date: ${await day(0)}` })).toBeVisible();
  await expect(dialog.getByRole("button", { name: `End date: ${await day(14)}` })).toBeVisible();
  await dialog.getByRole("button", { name: "Edit sprint" }).click();
  // Jira gets ISO instants, two weeks apart at the time of day they were picked.
  const edit = (await app.requests()).map(({ body }) => (body as { ops?: { command?: any }[] })?.ops?.[0]?.command)
    .find((command) => command?.action === "edit");
  expect(edit.details.startDate).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/);
  expect(Math.abs(Date.parse(edit.details.endDate) - Date.parse(edit.details.startDate) - 14 * 86_400_000)).toBeLessThanOrEqual(120_000);
  await expect(page.getByText("Resolve release blockers.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Stabilization", exact: true })).toHaveCount(0);

  dialog = await open("Release hardening", "Start sprint");
  await expect(dialog.getByRole("button", { name: `Start date: ${await day(0)}` })).toBeVisible();
  await expect(dialog.getByRole("button", { name: `End date: ${await day(14)}` })).toBeVisible();
  await dialog.getByRole("button", { name: "Start sprint", exact: true }).click();
  const current = page.getByRole("region", { name: "Current sprints" });
  await expect(current.getByRole("button", { name: "Release hardening", exact: true })).toBeVisible();
  await expect(current.getByRole("button", { name: "Options for Partner sprint" })).toHaveCount(0);

  dialog = await open("Launch sprint", "Complete sprint");
  await expect(dialog.locator("[data-sprint-summary]")).toHaveText("This sprint contains 1 completed issue and 1 open issue.");
  // Escape closes the open list first, then the dialog, and focus returns to the sprint's options button.
  const destination = dialog.getByRole("button", { name: "Move open issues to: Backlog" });
  await destination.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(destination).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Options for Launch sprint", exact: true })).toBeFocused();
  dialog = await open("Launch sprint", "Complete sprint");
  await dialog.getByRole("button", { name: "Move open issues to: Backlog" }).click();
  await page.getByRole("option", { name: "Follow-up sprint" }).click();
  await expect(dialog.getByRole("button", { name: "Move open issues to: Follow-up sprint" })).toBeFocused();
  await dialog.getByRole("button", { name: "Complete sprint" }).click();
  await expect(page.getByRole("region", { name: "Past sprints" }).getByRole("button", { name: "Launch sprint", exact: true })).toBeVisible();
  await expect.poll(async () => (await app.jiraIssue("PLAN-1")).issue.sprintIds).toEqual([30, 31, 32]);
  expect((await app.jiraIssue("PLAN-2")).issue.sprintIds).toEqual([31]);

  dialog = await open("Follow-up sprint", "Delete sprint");
  await dialog.getByRole("button", { name: "Delete sprint" }).click();
  await expect(page.getByRole("button", { name: "Follow-up sprint", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  await expect(page.getByText("Finish onboarding", { exact: true })).toBeVisible();
  expect((await app.jiraIssue("PLAN-1")).issue.sprintIds).toEqual([30, 31]);
});

test("starts a sprint with the app's date pickers from the keyboard: Tab, Enter, Escape closes the picker before the dialog", async ({ app, page }) => {
  await app.seed({ sprints: true, writable: true });
  await page.getByText("Delivery board", { exact: true }).first().click();
  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  const group = page.locator("[data-list-group='Follow-up sprint']");
  await group.hover();
  const opener = group.getByRole("button", { name: "Start sprint", exact: true });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Start sprint" });
  const day = (days: number) => page.evaluate((n) => new Date(Date.now() + n * 86_400_000)
    .toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }), days);
  // No native datetime controls: two pickers showing Jira's defaults, today and two weeks on.
  await expect(dialog.locator("input[type='datetime-local']")).toHaveCount(0);
  const start = dialog.getByRole("button", { name: `Start date: ${await day(0)}` });
  const end = dialog.getByRole("button", { name: `End date: ${await day(14)}` });
  await expect(start).toBeVisible();
  await expect(end).toBeVisible();

  // Tab reaches the start picker, then the end picker.
  await start.focus();
  await page.keyboard.press("Tab");
  await expect(end).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(start).toBeFocused();
  // Enter opens the month on the chosen day; → and Enter pick the next day, close the month and keep the dialog open.
  await page.keyboard.press("Enter");
  const month = page.locator("[data-surface='date-picker']");
  await expect(month).toBeVisible();
  await expect(month.locator("[aria-selected='true']")).toHaveCount(1);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(month).toHaveCount(0);
  await expect(dialog).toBeVisible();
  const moved = dialog.getByRole("button", { name: `Start date: ${await day(1)}` });
  await expect(moved).toBeFocused();

  // Escape closes the open month first, with focus back on its picker, then the dialog, with focus back on Start sprint.
  await page.keyboard.press("Tab");
  await expect(end).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(month).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(month).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(end).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  expect(await page.locator("[data-focus-visible='true']").count()).toBeLessThanOrEqual(1);

  // One step on: Enter on Start sprint opens the dialog again, and Enter on its submit button starts the sprint with the dates.
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Start sprint", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  const command = (await app.requests()).map(({ body }) => (body as { ops?: { command?: any }[] })?.ops?.[0]?.command)
    .find((sent) => sent?.action === "start");
  expect(command).toMatchObject({ action: "start", id: 32 });
  expect(Math.round((Date.parse(command.endDate) - Date.parse(command.startDate)) / 86_400_000)).toBe(14);
});

test("an offline sprint command survives reload and is sent through the durable journal once", async ({ app, context, page }) => {
  await app.seed({ sprints: true, writable: true });
  await page.getByRole("link", { name: "Sprints", exact: true }).click();
  await page.getByRole("button", { name: "Create sprint", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Create sprint" });
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("Offline sprint");
  await context.setOffline(true);
  await dialog.getByRole("button", { name: "Create sprint" }).click();
  await expect(dialog).toHaveCount(0);
  expect((await app.requests()).filter(({ path }) => path === "/api/boards/3/sprints")).toHaveLength(0);

  await app.unanswered(1, { applied: true });
  await context.setOffline(false);
  await page.reload();
  await expect(page.getByRole("button", { name: "Offline sprint", exact: true })).toHaveCount(1);
  await expect(page.getByRole("status", { name: "Jira save status" })).toHaveText("Saved to Jira");
  await page.getByRole("button", { name: "Offline sprint", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Offline sprint" })).toBeVisible();
});

test("moves a right-clicked backlog issue and opens the current sprint from the command palette", async ({ app, page }) => {
  await app.seed({ sprints: true, writable: true });
  await page.getByRole("link", { name: "Current", exact: true }).click();
  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  await page.getByRole("row", { name: "PLAN-9 Review help copy" }).click({ button: "right", position: { x: 25, y: 16 } });
  const menu = page.getByRole("dialog", { name: "Issue options" });
  await menu.getByRole("menuitem", { name: "Sprint", exact: true }).hover();
  const submenu = page.getByRole("dialog", { name: "Sprint", exact: true });
  await expect(submenu.getByRole("menuitem").first()).toContainText("No sprint");
  await submenu.getByRole("menuitem").filter({ hasText: "Launch sprint" }).click();
  await expect(menu).toHaveCount(0);
  await expect.poll(async () => (await app.jiraIssue("PLAN-9")).issue.sprintIds).toEqual([31]);
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Search issues and commands" });
  await palette.getByRole("textbox", { name: "Search issues and commands" }).fill("Go to current sprint");
  await palette.getByRole("menuitem", { name: /Go to current sprint/ }).click();
  await expect(page).toHaveURL(/\/active$/);
  await expect(page.getByText("Review help copy", { exact: true })).toBeVisible();
});

test("completes into a new sprint and returns its incomplete work to the backlog on the next completion", async ({ app, page }) => {
  await app.seed({ sprints: true, writable: true });
  await page.getByRole("link", { name: "Sprints", exact: true }).click();
  const command = async (name: string, action: string) => {
    await page.getByRole("button", { name: `Options for ${name}`, exact: true }).click();
    await page.getByRole("menuitem", { name: action, exact: true }).click();
    return page.getByRole("dialog", { name: action });
  };
  let dialog = await command("Overdue sprint", "Complete sprint");
  await expect(dialog.locator("[data-sprint-summary]")).toHaveText("This sprint contains 0 completed issues and 1 open issue.");
  await dialog.getByRole("button", { name: "Move open issues to: Backlog" }).click();
  await page.getByRole("option", { name: "New sprint" }).click();
  await dialog.getByRole("textbox", { name: "New sprint name" }).fill("Export carryover");
  await dialog.getByRole("button", { name: "Complete sprint", exact: true }).click();
  await expect(page.getByRole("region", { name: "Upcoming sprints" }).getByRole("button", { name: "Export carryover", exact: true })).toBeVisible();
  dialog = await command("Export carryover", "Start sprint");
  await dialog.getByRole("button", { name: "Start sprint", exact: true }).click();
  await expect(page.getByRole("region", { name: "Current sprints" }).getByRole("button", { name: "Export carryover", exact: true })).toBeVisible();

  dialog = await command("Export carryover", "Complete sprint");
  await dialog.getByRole("button", { name: "Complete sprint", exact: true }).click();
  await expect(page.getByRole("region", { name: "Past sprints" }).getByRole("button", { name: "Export carryover", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  await expect(page.getByRole("grid", { name: "Backlog", exact: true }).getByText("Fix late export", { exact: true })).toBeVisible();
  // Jira keeps both closed sprints the unfinished issue rolled through; it is in no open sprint.
  expect((await app.jiraIssue("PLAN-7")).issue.sprintIds).toHaveLength(2);
});

test("draws sprints as cycles: compact bar, details panel with progress and graph, Sprints rows and backlog header actions", async ({ app, page }) => {
  await app.seed({ sprints: true, writable: true });
  await page.getByText("Delivery board", { exact: true }).first().click();
  await page.getByRole("button", { name: "Active sprints", exact: true }).click();
  const bar = page.locator("[data-sprint-bar='31']");
  await expect(bar.locator("[data-sprint-range]")).toHaveText(/^[A-Z][a-z]{2} \d{1,2}(, \d{4})? → [A-Z][a-z]{2} \d{1,2}(, \d{4})?$/);
  await expect(bar).toContainText("8 days left");
  expect((await bar.boundingBox())!.height).toBeLessThanOrEqual(36);

  // `]` opens the details: one block per active sprint, Scope / Started / Completed in story points, and the burn-up graph.
  await page.keyboard.press("]");
  const details = page.locator("[data-sprint-details='31']");
  await expect(page.locator("[data-sprint-details]")).toHaveCount(3);
  await expect(details).toContainText("Current");
  await expect(details.locator("[data-progress-legend='scope']")).toContainText("8");
  await expect(details.locator("[data-progress-legend='started']")).toContainText("3· 38%");
  await expect(details.locator("[data-progress-legend='completed']")).toContainText("5· 63%");
  await expect(details.locator("[data-burn-up] [data-series='completed']")).toHaveCount(1);
  await page.keyboard.press("j");
  await expect(page.locator("[data-focus-visible='true']")).toHaveCount(1);
  await page.keyboard.press("]");
  await expect(page.locator("[data-sprint-details]")).toHaveCount(0);

  // The Sprints page: rows in Current / Upcoming / Past with Linear's status words; j/k walk them and Enter opens one.
  await page.getByRole("link", { name: "Sprints", exact: true }).click();
  await expect(page.getByRole("region", { name: "Current sprints" }).locator("[data-sprint-row='31']")).toContainText("Current");
  await expect(page.getByRole("region", { name: "Upcoming sprints" }).locator("[data-sprint-row='32']")).toContainText("Upcoming");
  await expect(page.getByRole("region", { name: "Past sprints" }).locator("[data-sprint-row='30']")).toContainText("Completed");
  await expect(page.locator("[data-sprint-row='32'] [data-sprint-capacity]")).toContainText("% of capacity");
  await expect(page.locator("[data-sprint-row='31'] [data-burn-up]")).toHaveCount(1);
  await page.keyboard.press("j");
  await expect(page.getByRole("button", { name: "Launch sprint", exact: true })).toBeFocused();
  await page.keyboard.press("j");
  await page.keyboard.press("k");
  await expect(page.getByRole("button", { name: "Launch sprint", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/sprint-31$/);
  await expect(page.getByRole("heading", { name: "Launch sprint" })).toBeVisible();

  // The backlog's next sprint header offers Start sprint and its options on hover, outside the collapse button.
  await page.keyboard.press("g");
  await page.keyboard.press("b");
  const group = page.locator("[data-list-group='Follow-up sprint']");
  await group.hover();
  await expect(group.getByRole("button", { name: "Start sprint", exact: true })).toBeVisible();
  await expect(group.getByRole("button", { name: "Collapse Follow-up sprint" }).getByRole("button")).toHaveCount(0);
  await group.getByRole("button", { name: "Start sprint", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Start sprint" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // The sidebar's Sprints row keeps its open state across reloads, as Linear's team rows do.
  const sidebar = page.locator("[data-sprint-sidebar='3']");
  await expect(sidebar.getByRole("link", { name: "Current", exact: true })).toBeVisible();
  await sidebar.getByRole("button", { name: "Collapse sprints" }).click();
  await expect(sidebar.getByRole("link", { name: "Current", exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.locator("[data-sprint-sidebar='3']").getByRole("link", { name: "Sprints", exact: true })).toBeVisible();
  await expect(page.locator("[data-sprint-sidebar='3']").getByRole("link", { name: "Current", exact: true })).toHaveCount(0);
  await page.locator("[data-sprint-sidebar='3']").getByRole("button", { name: "Expand sprints" }).click();
  await expect(page.locator("[data-sprint-sidebar='3']").getByRole("link", { name: "Upcoming", exact: true })).toBeVisible();

  // Opened from its favorite, the board lights the favorite row alone, not a sprint row as well.
  await page.locator("[data-sprint-sidebar='3']").getByRole("link", { name: "Current", exact: true }).click();
  await page.getByRole("switch", { name: "Add to favorites" }).click();
  const rows = page.locator(".sidebar-content a").filter({ hasText: "Delivery board" });
  await expect(rows).toHaveCount(2);
  // Favorites sit below the boards.
  const favorite = rows.last();
  await favorite.click();
  await expect(page.locator(".sidebar-content [aria-current='page']")).toHaveCount(1);
  await expect(favorite).toHaveAttribute("aria-current", "page");
  await expect(page.locator("[data-sprint-sidebar] [aria-current='page']")).toHaveCount(0);
});
