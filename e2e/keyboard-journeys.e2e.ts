import { expect, test } from "./app";

test("complete keyboard-only session: find via ⌘K, edit property, comment, follow related issue, and return to exact card with focus", async ({
  page,
  app,
}) => {
  await app.seed({ writable: true, jiraEdits: true, jiraComments: true });

  const todoGrid = page.getByRole("grid", { name: "Todo" });
  const test1Card = todoGrid.getByRole("row", { name: "TEST-1 Rich browser fixture", exact: true });
  const test2Card = todoGrid.getByRole("row", { name: "TEST-2 Browser fixture 2", exact: true });
  await expect(test1Card).toBeVisible();

  // Park the mouse pointer over TEST-1 to prove pointer interference never hijacks keyboard shortcuts.
  await test1Card.hover();

  // 1. Find TEST-2 via ⌘K and open it with Enter.
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Search issues and commands" });
  await expect(palette).toBeVisible();
  await palette.getByRole("textbox", { name: "Search issues and commands" }).fill("Browser fixture 2");
  await palette.getByRole("menuitem", { name: /TEST-2 Browser fixture 2/ }).waitFor({ state: "visible" });
  await page.keyboard.press("Enter");

  const titleInput = page.getByRole("textbox", { name: "Issue title" });
  await expect(titleInput).toHaveValue("Browser fixture 2");

  // 2. Edit priority via keyboard (P -> High) — must update TEST-2, NOT TEST-1 under the resting mouse cursor!
  await page.keyboard.press("p");
  const priorityMenu = page.getByRole("dialog", { name: "Set priority" });
  await expect(priorityMenu).toBeVisible();
  await priorityMenu.getByRole("menuitem", { name: /High/ }).click();
  await expect.poll(async () => (await app.jiraIssue("TEST-2")).issue.priority).toBe("High");
  expect((await app.jiraIssue("TEST-1")).issue.priority).not.toBe("High");

  // 3. Write and submit a comment via keyboard (R -> type -> Mod+Enter).
  await page.keyboard.press("r");
  const commentEditor = page.getByRole("textbox", { name: "Leave a comment…" });
  await expect(commentEditor).toBeFocused();
  await expect(commentEditor).not.toHaveAttribute("aria-busy", "true");
  await page.keyboard.type("Keyboard-only session comment");
  await page.keyboard.press("ControlOrMeta+Enter");
  const postedComment = page.getByRole("listitem").filter({ hasText: "Keyboard-only session comment" });
  await expect(postedComment).toBeVisible();
  await expect(page.getByRole("status", { name: "Jira save status" })).toHaveText("Saved to Jira");

  // Leave the comment editor with Escape so issue shortcuts work again.
  await page.keyboard.press("Escape");
  await expect(commentEditor).not.toBeFocused();

  // 4. Link and follow a related issue (TEST-4) entirely from the keyboard (M then R -> TEST-4 -> Enter -> follow link).
  await page.keyboard.press("m");
  await page.keyboard.press("r");
  const relationsDialog = page.getByRole("dialog", { name: "Issue relations" });
  await expect(relationsDialog).toBeVisible();
  await page.keyboard.type("TEST-4");
  await page.keyboard.press("Enter");
  const relationLink = page.locator(".relation-pill", { hasText: "Browser fixture 4" });
  await expect(relationLink).toBeVisible();
  await relationLink.focus();
  await page.keyboard.press("Enter");
  await expect(titleInput).toHaveValue("Browser fixture 4");

  // 5. Return to TEST-2 using Mod+[ (Go back), preserving TEST-2's state and posted comment.
  await page.keyboard.press("ControlOrMeta+[");
  await expect(titleInput).toHaveValue("Browser fixture 2");
  await expect(postedComment).toBeVisible();

  // 6. Close TEST-2 with Escape and confirm we return to the board with TEST-2 selected AND DOM-focused.
  await page.keyboard.press("Escape");
  await expect(titleInput).toHaveCount(0);
  await expect(test2Card).toHaveAttribute("data-selected", "true");
  await expect(test2Card).toBeFocused();
});

test("board, list, and peek keyboard transitions keep selection and Enter opens hovered card when unselected", async ({
  page,
  app,
}) => {
  await app.seed();
  const todoGrid = page.getByRole("grid", { name: "Todo" });
  const test1Card = todoGrid.getByRole("row", { name: "TEST-1 Rich browser fixture", exact: true });
  const test2Card = todoGrid.getByRole("row", { name: "TEST-2 Browser fixture 2", exact: true });
  await expect(test1Card).toBeVisible();

  // Toggle to List layout with Mod+B, step with J, peek with Space, close peek with Escape (selection stays).
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  await page.keyboard.press("Space");
  const peek = page.getByRole("region", { name: /Peek/i });
  await expect(peek).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(peek).toHaveCount(0);
  // Selection is still kept until the next Escape clears it.
  await expect(page.locator("[role='row'][data-selected='true']")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator("[role='row'][data-selected='true']")).toHaveCount(0);

  // Switch back to Board layout with Mod+B, move pointer onto TEST-2 with no selection, and press Enter -> opens TEST-2!
  await page.keyboard.press("ControlOrMeta+b");
  const box = (await test2Card.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 3 });
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Issue title" })).toHaveValue("Browser fixture 2");
});

test("inbox keyboard journey: G then I, J to open notification, Escape to inbox root, Mod+[ back to board", async ({
  page,
  app,
}) => {
  await app.seed();
  const todoGrid = page.getByRole("grid", { name: "Todo" });
  await expect(todoGrid.getByRole("row", { name: "TEST-1 Rich browser fixture", exact: true })).toBeVisible();

  // Go to Inbox via keyboard chord G then I.
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await expect(page).toHaveURL(/\/inbox/);

  // Step down with J to open the first notification, then Escape back to the inbox root.
  await page.keyboard.press("j");
  await expect(page.getByRole("textbox", { name: "Issue title" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("textbox", { name: "Issue title" })).toHaveCount(0);

  // Return to space 1 via keyboard (Ctrl+Shift+1), confirming clean exit from Inbox back to the board.
  await page.keyboard.press("Control+Shift+1");
  await expect(todoGrid).toBeVisible();
});

test("single focus chain: j -> Enter -> Escape -> j moves DOM focus and selection together, never leaving two focus rings", async ({
  page,
  app,
}) => {
  await app.seed();
  const todoGrid = page.getByRole("grid", { name: "Todo" });
  const test1Card = todoGrid.getByRole("row", { name: "TEST-1 Rich browser fixture", exact: true });
  const test2Card = todoGrid.getByRole("row", { name: "TEST-2 Browser fixture 2", exact: true });
  await expect(test1Card).toBeVisible();

  // Select TEST-1, open it with Enter, close it with Escape -> TEST-1 retains single focus.
  await page.keyboard.press("j");
  await expect(test1Card).toHaveAttribute("data-selected", "true");
  await expect(test1Card).toBeFocused();
  await page.keyboard.press("Enter");
  const titleInput = page.getByRole("textbox", { name: "Issue title" });
  await expect(titleInput).toHaveValue("Rich browser fixture");
  await page.keyboard.press("Escape");
  await expect(titleInput).toHaveCount(0);
  await expect(test1Card).toHaveAttribute("data-selected", "true");
  await expect(test1Card).toBeFocused();

  // Move down with j -> TEST-2 takes BOTH selection AND DOM focus; TEST-1 loses both (never two rings!).
  await page.keyboard.press("j");
  await expect(test2Card).toHaveAttribute("data-selected", "true");
  await expect(test2Card).toBeFocused();
  await expect(test1Card).not.toBeFocused();
  await expect(page.locator("[role='row'][data-selected='true']")).toHaveCount(1);
  await expect(page.locator("[role='row'][data-focus-visible='true']")).toHaveCount(1);

  // Enter opens TEST-2 (the newly focused card), never the old TEST-1.
  await page.keyboard.press("Enter");
  await expect(titleInput).toHaveValue("Browser fixture 2");

  // Two Escapes: close issue, then clear selection -> 0 selected rows and 0 focused rows.
  await page.keyboard.press("Escape");
  await expect(test2Card).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("[role='row'][data-selected='true']")).toHaveCount(0);
  await expect(test2Card).not.toBeFocused();

  // With no selection, J resumes the last opened issue in List. Step back to exercise the same pair.
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.press("j");
  await expect(page.locator("[role='row'][data-selected='true']")).toHaveCount(1);
  await expect(page.locator("[role='row'][data-focus-visible='true']")).toHaveCount(1);
  await expect(test2Card).toBeFocused();
  await page.keyboard.press("k");
  await expect(test1Card).toBeFocused();
  await expect(page.locator("[role='row'][data-selected='true']")).toHaveCount(1);
  await expect(page.locator("[role='row'][data-focus-visible='true']")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(titleInput).toHaveValue("Rich browser fixture");
  await page.keyboard.press("Escape");
  await page.keyboard.press("j");
  await expect(page.locator("[role='row'][data-selected='true']")).toHaveCount(1);
  await expect(page.locator("[role='row'][data-focus-visible='true']")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(titleInput).toHaveValue("Browser fixture 2");
});

test("Tabbing off a focused card clears card selection so two controls never look focused at once", async ({
  page,
  app,
}) => {
  await app.seed();
  const todoGrid = page.getByRole("grid", { name: "Todo" });
  const test1Card = todoGrid.getByRole("row", { name: "TEST-1 Rich browser fixture", exact: true });
  await expect(test1Card).toBeVisible();

  await page.keyboard.press("j");
  await expect(test1Card).toHaveAttribute("data-selected", "true");
  await expect(test1Card).toBeFocused();

  // Tab out of the card onto a non-row button (e.g., Add new issue / Options for Doing).
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    const onRow = await page.evaluate(() => !!document.activeElement?.closest?.("[role='row'][data-key]"));
    if (!onRow) break;
  }
  // No card retains a purple focus/selection ring while a non-row button has DOM focus.
  await expect(page.locator("[role='row'][data-selected='true']")).toHaveCount(0);
  await expect(page.locator("[role='row'][data-focus-visible='true']")).toHaveCount(0);

  // Pressing j from that tabbed button moves both DOM focus and selection cleanly back to a single card.
  await page.keyboard.press("j");
  await expect(page.locator("[role='row'][data-selected='true']")).toHaveCount(1);
  await expect(page.locator("[role='row'][data-focus-visible='true']")).toHaveCount(1);

  // Clicking empty board space clears selection and focus (matching Linear).
  const box = (await todoGrid.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 4);
  await expect(page.locator("[role='row'][data-selected='true']")).toHaveCount(0);
  await expect(page.locator("[role='row'][data-focus-visible='true']")).toHaveCount(0);
});

test("Clicking empty board column space blurs an unrelated focused top-bar control", async ({ page, app }) => {
  await app.seed();
  const todoGrid = page.getByRole("grid", { name: "Todo" });
  const test1Card = todoGrid.getByRole("row", { name: "TEST-1 Rich browser fixture", exact: true });
  await expect(test1Card).toBeVisible();

  // Focus a top-bar tab button so it holds DOM focus.
  const allIssues = page.getByRole("button", { name: "All issues" }).or(page.getByRole("link", { name: "All issues" })).first();
  await expect(allIssues).toBeVisible();
  await allIssues.focus();
  await expect(allIssues).toBeFocused();

  // Click empty space inside the Todo column's VirtualGridList below the cards.
  const box = (await todoGrid.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 4);

  // Matching Linear: clicking empty board space blurs the top-bar button instead of leaving its focus ring stuck.
  await expect(allIssues).not.toBeFocused();

  // One step past the transition: j -> Enter focuses and opens a single card cleanly.
  await page.keyboard.press("j");
  await expect(page.locator("[role='row'][data-selected='true']")).toHaveCount(1);
  await expect(page.locator("[role='row'][data-focus-visible='true']")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Issue title" })).toHaveValue("Rich browser fixture");
});

test("Clicking a column Add new issue button and closing the modal does not focus a card in that column", async ({ page, app }) => {
  await app.seed();
  const todoGrid = page.getByRole("grid", { name: "Todo" });
  const test1Card = todoGrid.getByRole("row", { name: "TEST-1 Rich browser fixture", exact: true });
  await expect(test1Card).toBeVisible();

  const addBtn = todoGrid.getByRole("button", { name: "Add new issue" });
  await expect(addBtn).toBeAttached();

  // 1. Click "+" and dismiss with Escape: no card in the column should gain focus/selection.
  await addBtn.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.locator("[role='row'][data-selected='true']")).toHaveCount(0);
  await expect(page.locator("[role='row'][data-focus-visible='true']")).toHaveCount(0);

  // 2. Click "+" and dismiss via Close (×): still no card focused/selected.
  await addBtn.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.locator("[role='row'][data-selected='true']")).toHaveCount(0);
  await expect(page.locator("[role='row'][data-focus-visible='true']")).toHaveCount(0);

  // 3. One step past the transition: j -> Enter focuses a single card and opens it cleanly.
  await page.keyboard.press("j");
  await expect(page.locator("[role='row'][data-selected='true']")).toHaveCount(1);
  await expect(page.locator("[role='row'][data-focus-visible='true']")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Issue title" })).toHaveValue("Rich browser fixture");
});

test("Escape after clicking the inbox's empty pane draws no ring around the page, and J still starts at the top", async ({
  page,
  app,
}) => {
  await app.seed();
  await expect(page.getByRole("grid", { name: "Todo" })).toBeVisible();
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await expect(page).toHaveURL(/\/inbox/);

  // Click the empty right pane (nothing selected), then Escape: the page's focus target takes the key, as Linear's does.
  const main = page.locator("main");
  const box = (await main.boundingBox())!;
  await page.mouse.click(box.x + box.width - 120, box.y + box.height / 2);
  await page.keyboard.press("Escape");
  // Nothing draws a ring: not the page (the browser's own :focus-visible outline), not any row.
  const ringed = await page.evaluate(() =>
    [...document.querySelectorAll("*")].filter((el) => el.matches(":focus-visible") && getComputedStyle(el).outlineStyle !== "none").length,
  );
  expect(ringed).toBe(0);
  await expect(page.locator("[data-focus-visible='true']")).toHaveCount(0);

  // One step past: J opens the first notification, with one selection.
  await page.keyboard.press("j");
  await expect(page.getByRole("textbox", { name: "Issue title" })).toBeVisible();
  await expect(page.locator("[data-selected='true']")).toHaveCount(1);
});

test("first Tab skips the sidebar without changing the route or shifting the board", async ({ page, app, browserName }) => {
  await app.seed({ writable: true });
  await expect(page.getByRole("grid", { name: "Todo" })).toBeVisible();
  const main = page.locator("main[data-frame]");
  const before = await main.boundingBox();
  const url = page.url();
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
  await page.keyboard.press(tab);
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  expect(await main.boundingBox()).toEqual(before);
  await page.keyboard.press("Enter");
  await expect(main).toBeFocused();
  await page.keyboard.press(tab);
  await expect(main.locator(":focus")).toHaveCount(1);
  expect(await main.boundingBox()).toEqual(before);
  expect(page.url()).toBe(url);
});
