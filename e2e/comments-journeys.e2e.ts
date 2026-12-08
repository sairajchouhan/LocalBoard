import type { Page } from "@playwright/test";
import { expect, test } from "./app";

const openIssue = async (page: Page, key: string, title: string) => {
  await page
    .getByRole("grid", { name: "Todo" })
    .getByRole("row", { name: `${key} ${title}`, exact: true })
    .getByText(title, { exact: true })
    .click();
  await expect(page.getByRole("textbox", { name: "Issue title" })).toHaveValue(title);
};
/** The plain text of an ADF node. */
const text = (node: any): string => node?.text ?? (node?.content ?? []).map(text).join("");
/** The comments Jira holds on `key`, as plain text with their parent ids. */
const jiraComments = async (app: { jiraIssue(key: string): Promise<{ full: any }> }, key: string) =>
  ((await app.jiraIssue(key)).full.fields.comment.comments as any[]).map((c) => ({
    id: String(c.id),
    text: text(c.body),
    parentId: c.parentId === undefined ? undefined : String(c.parentId),
  }));
const commentBox = (page: Page) => page.getByRole("textbox", { name: "Leave a comment…" });
const saved = (page: Page) => expect(page.getByRole("status", { name: "Jira save status" })).toHaveText("Saved to Jira");
/** The Activity thread holding `content`. */
const thread = (page: Page, content: string) => page.getByRole("listitem").filter({ hasText: content });

const post = async (page: Page, body: string) => {
  await commentBox(page).fill(body);
  await page.getByRole("button", { name: "Submit comment" }).click();
  await expect(thread(page, body)).toBeVisible();
  await saved(page);
};
const openCommentMenu = async (page: Page, content: string) => {
  const comment = thread(page, content);
  await comment.hover();
  await comment.getByRole("button", { name: "Comment options" }).click();
};

test("38. a comment posted from the box reaches Jira and survives a reload", async ({ page, app }) => {
  await app.seed({ writable: true, jiraComments: true });
  await openIssue(page, "TEST-2", "Browser fixture 2");

  await commentBox(page).fill("Shipping this tomorrow");
  await page.getByRole("button", { name: "Submit comment" }).click();

  await expect(thread(page, "Shipping this tomorrow")).toBeVisible();
  await expect(commentBox(page)).toHaveText("");
  await expect(commentBox(page)).toBeFocused();
  await saved(page);
  expect((await jiraComments(app, "TEST-2")).filter((c) => c.text === "Shipping this tomorrow")).toHaveLength(1);

  await page.reload();
  await expect(page.getByText("Shipping this tomorrow")).toHaveCount(1);
});

test("mention search keeps the open issue context and inserts the selected person", async ({ page, app }) => {
  await app.seed({ writable: true, jiraComments: true });
  await openIssue(page, "TEST-2", "Browser fixture 2");
  const result = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === "/api/users" && url.searchParams.get("query") === "Pri" &&
      url.searchParams.get("issue") === "TEST-2";
  });
  await commentBox(page).click();
  await page.keyboard.type("@Pri");
  expect((await result).ok()).toBe(true);
  await page.getByLabel("Mention people").getByText("Priya Raman", { exact: true }).click();
  await expect(commentBox(page)).toContainText("Priya Raman");
});

test("39. editing my comment shows the new text and saves it to Jira", async ({ page, app }) => {
  await app.seed({ writable: true, jiraComments: true });
  await openIssue(page, "TEST-2", "Browser fixture 2");
  await post(page, "First take on the fix");

  await openCommentMenu(page, "First take on the fix");
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const editor = page.getByRole("textbox", { name: "Edit comment" });
  await editor.fill("Second take on the fix");
  await page.getByRole("button", { name: "Save comment" }).click();

  await expect(editor).toHaveCount(0);
  await expect(thread(page, "Second take on the fix")).toBeVisible();
  await expect(page.getByText("First take on the fix")).toHaveCount(0);
  await expect
    .poll(async () => (await jiraComments(app, "TEST-2")).map((c) => c.text))
    .toEqual(["Second take on the fix"]);

  await page.reload();
  await expect(thread(page, "Second take on the fix")).toBeVisible();
  await expect(page.getByText("First take on the fix")).toHaveCount(0);
});

test("40. deleting my comment waits out the undo window: undo keeps it, letting it run out deletes it in Jira", async ({
  page,
  app,
}) => {
  await page.clock.install();
  await app.seed({ writable: true, jiraComments: true });
  await openIssue(page, "TEST-2", "Browser fixture 2");
  await post(page, "Maybe delete me");
  const inJira = async () => (await jiraComments(app, "TEST-2")).map((c) => c.text);
  const deletes = async () => (await app.jiraWrites()).flatMap((w) => w.ops).filter((op) => op.op === "comment.delete");
  const remove = async () => {
    await openCommentMenu(page, "Maybe delete me");
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("Maybe delete me")).toHaveCount(0);
  };

  // Undo inside the window: the comment comes back and Jira never hears of the delete.
  await remove();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(thread(page, "Maybe delete me")).toBeVisible();
  await page.clock.fastForward(10_000);
  await expect(thread(page, "Maybe delete me")).toBeVisible();
  expect(await deletes()).toEqual([]);
  expect(await inJira()).toEqual(["Maybe delete me"]);

  // No undo: Jira keeps the comment until the window runs out, then deletes it.
  await remove();
  await page.clock.fastForward(5_000);
  expect(await inJira()).toEqual(["Maybe delete me"]);
  await page.clock.fastForward(5_000);
  await expect.poll(inJira).toEqual([]);
  expect(await deletes()).toHaveLength(1);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Activity" })).toBeVisible();
  await expect(page.getByText("Maybe delete me")).toHaveCount(0);
});

// The fixture keeps a posted reply's parentId as a number; the real mirror serves it as a string (threadParent), so once
// Jira answers, the reply here falls out of its thread as "Original comment removed".
test("41. a reply joins the thread it answers, in the app and in Jira", async ({ page, app }) => {
  await app.seed({ writable: true, jiraComments: true, threadedComments: true });
  await openIssue(page, "TEST-2", "Browser fixture 2");
  const root = thread(page, "Thread root from Jira");

  await root.getByRole("button", { name: "Reply to thread" }).click();
  await root.getByRole("textbox", { name: "Reply to thread" }).fill("Agreed, picking it up");
  await root.getByRole("button", { name: "Submit reply" }).click();

  await expect(root.getByText("Agreed, picking it up")).toBeVisible();
  await saved(page);
  expect(await jiraComments(app, "TEST-2")).toContainEqual(
    expect.objectContaining({ text: "Agreed, picking it up", parentId: "10100" }),
  );

  await page.reload();
  await expect(root.getByText("Agreed, picking it up")).toBeVisible();
  await expect(page.getByText("Agreed, picking it up")).toHaveCount(1);
});

test("42. a comment Jira refuses goes back into the box, so its text is not lost", async ({ page, app }) => {
  await app.seed({ writable: true, jiraComments: true });
  await openIssue(page, "TEST-2", "Browser fixture 2");
  await app.refuse(["comment"], "Comments are closed on this issue.");

  await commentBox(page).fill("A comment Jira will refuse");
  await page.getByRole("button", { name: "Submit comment" }).click();

  await expect(
    page.getByText("Comments are closed on this issue. Your comment was kept in the composer.", { exact: true }),
  ).toBeVisible();
  await expect(commentBox(page)).toHaveText("A comment Jira will refuse");
  await expect(page.getByRole("listitem").filter({ hasText: "A comment Jira will refuse" })).toHaveCount(0);
  expect(await jiraComments(app, "TEST-2")).toEqual([]);

  await page.reload();
  await expect(commentBox(page)).toHaveText("A comment Jira will refuse");
});

test("43. a comment draft survives a reload and clears once sent", async ({ page, app }) => {
  await app.seed({ writable: true, jiraComments: true });
  await openIssue(page, "TEST-2", "Browser fixture 2");

  await commentBox(page).fill("Half-written thought");
  await page.reload();
  await expect(commentBox(page)).toHaveText("Half-written thought");

  await page.getByRole("button", { name: "Submit comment" }).click();
  await expect(thread(page, "Half-written thought")).toBeVisible();
  await expect(commentBox(page)).toHaveText("");
  await saved(page);

  await page.reload();
  await expect(thread(page, "Half-written thought")).toBeVisible();
  await expect(commentBox(page)).toHaveText("");
});

test("44. the comment composer hints at slash commands on an empty line, and a reply asks to leave a reply", async ({
  page,
  app,
}) => {
  await app.seed({ writable: true, jiraComments: true, threadedComments: true });
  await openIssue(page, "TEST-2", "Browser fixture 2");

  // Empty and focused, the comment composer shows Linear's "Leave a comment…".
  await commentBox(page).click();
  await expect(commentBox(page).locator("xpath=../..").locator(".rich-placeholder")).toHaveText("Leave a comment…");

  // A line then Enter puts the caret on an empty paragraph, which hints "Type / for commands…".
  await page.keyboard.type("First line");
  await page.keyboard.press("Enter");
  await expect(page.locator(".rich-slash-tip")).toHaveCount(1);

  // A reply composer asks "Leave a reply…", matching its closed row and Linear.
  const root = thread(page, "Thread root from Jira");
  await root.locator("button.comment-reply-open").click();
  const reply = root.getByRole("textbox", { name: "Reply to thread" });
  await expect(reply).toBeVisible();
  await expect(reply.locator("xpath=../..").locator(".rich-placeholder")).toHaveText("Leave a reply…");
});

test("45. comment composer: Enter breaks the line, ⌘↵ submits (the default)", async ({ page, app }) => {
  await app.seed({ writable: true, jiraComments: true });
  await openIssue(page, "TEST-2", "Browser fixture 2");

  await commentBox(page).click();
  await page.keyboard.type("First line");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Second line");
  // Enter made a new line, it did not submit: both lines are still in the box and no thread appeared.
  await expect(commentBox(page)).toContainText("First line");
  await expect(commentBox(page)).toContainText("Second line");
  await expect(page.getByRole("listitem").filter({ hasText: "First line" })).toHaveCount(0);

  // ⌘↵ submits the whole comment.
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(thread(page, "First line")).toBeVisible();
  await saved(page);
});

test("46. comment composer: Enter submits once 'Send comments on… Enter' is chosen, Shift+Enter still breaks", async ({
  page,
  app,
}) => {
  await app.seed({ writable: true, jiraComments: true });

  // Choose "Enter" for "Send comments on…" before the composer opens, as a change applies to the next composer.
  await expect(page.getByRole("grid", { name: "Todo" })).toBeVisible();
  await page.keyboard.press("g");
  await page.keyboard.press("s");
  const dialog = page.getByRole("dialog", { name: "Preferences" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: /^Send comments on…:/ }).click();
  await page.getByRole("option", { name: "Enter", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await openIssue(page, "TEST-2", "Browser fixture 2");

  // Shift+Enter puts a soft break in the box, still composing.
  await commentBox(page).click();
  await page.keyboard.type("Hello");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("world");
  await expect(commentBox(page)).toContainText("Hello");
  await expect(page.getByRole("listitem").filter({ hasText: "Hello" })).toHaveCount(0);

  // Enter submits.
  await page.keyboard.press("Enter");
  await expect(thread(page, "Hello")).toBeVisible();
  await saved(page);

  // ⌘↵ still submits too (the next comment).
  await commentBox(page).type("Command submits too");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(thread(page, "Command submits too")).toBeVisible();
  await saved(page);
});

test("47. 'r' focuses the comment box, and never types into it", async ({ page, app }) => {
  await app.seed({ writable: true, jiraComments: true });
  await openIssue(page, "TEST-2", "Browser fixture 2");

  // With focus off any field, r opens/focuses the comment box.
  await page.getByRole("heading", { name: "Activity" }).click();
  await page.keyboard.press("r");
  await expect(commentBox(page)).toBeFocused();

  // Inside the box, r is ordinary typing: it appends "r" instead of re-focusing or replying.
  await commentBox(page).type("note");
  await page.keyboard.press("r");
  await expect(commentBox(page)).toContainText("noter");
  await expect(page.getByRole("listitem").filter({ hasText: "noter" })).toHaveCount(0);
});

test("48. 'r' replies to the comment under focus", async ({ page, app }) => {
  await app.seed({ writable: true, jiraComments: true, threadedComments: true });
  await openIssue(page, "TEST-2", "Browser fixture 2");
  const root = thread(page, "Thread root from Jira");

  // Focus a comment's reply button, which makes that comment the focused one.
  await root.getByRole("button", { name: "Comment options" }).first().focus();
  await page.keyboard.press("r");
  await expect(root.getByRole("textbox", { name: "Reply to thread" })).toBeVisible();

  // The reply submits into the thread it answered, as the button does.
  await root.getByRole("textbox", { name: "Reply to thread" }).fill("Replying from r");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(root.getByText("Replying from r")).toBeVisible();
  await saved(page);
});

test("Activity section parity: timeline rail, reply indentation, 2-button hover bar, resolved bar, and active send", async ({
  page,
  app,
}) => {
  await app.seed({ writable: true, jiraComments: true, threadedComments: true });
  await openIssue(page, "TEST-2", "Browser fixture 2");
  const root = thread(page, "Thread root from Jira");

  // 1. Hover toolbar has exactly 2 comment actions (Add reaction + Comment options)
  await root.locator("[data-comment]").first().hover();
  await expect(root.locator("[data-comment]").first().locator(".comment-hover-action")).toHaveCount(2);

  // 2. Reply body is indented 26px under author name, and posting a reply returns to compact resting bar
  await root.getByRole("button", { name: "Reply to thread" }).click();
  const replyBox = root.getByRole("textbox", { name: "Reply to thread" });
  await replyBox.fill("Indented reply parity check");
  await expect(root.locator('.comment-reply-composer button[data-variant="send"]')).toHaveAttribute("data-ready", "true");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(root.getByText("Indented reply parity check")).toBeVisible();
  await expect(root.getByRole("button", { name: "Reply to thread" })).toBeVisible();
  await expect(root.locator(".comment-reply .comment-body").last()).toHaveCSS("padding-left", "27px");

  // 3. Reaction pill renders alongside inline add-reaction trigger
  await root.locator("[data-comment]").first().hover();
  await root.locator("[data-comment]").first().getByRole("button", { name: "Add reaction" }).click();
  await page.locator('[role="option"][aria-label*="React 👍"]').first().click();
  await expect(root.locator(".reaction-pill")).toHaveCount(1);
  await expect(root.getByRole("button", { name: "Add another reaction" })).toBeVisible();

  // 4. Resolve & expand bar uses Linear's 45px collapsed bar and Collapse expanded bar
  await root.locator("[data-comment]").first().hover();
  await root.locator("[data-comment]").first().getByRole("button", { name: "Comment options" }).click();
  await page.getByRole("menuitem", { name: "Resolve thread" }).click();
  const expandBtn = page.getByRole("button", { name: "Expand thread" }).first();
  await expect(expandBtn).toBeVisible();
  await expandBtn.click();
  await expect(root.getByRole("button", { name: "Collapse thread" })).toBeVisible();

  // 5. Main composer SendButton switches to data-ready="true" when non-empty
  const mainBox = page.getByRole("textbox", { name: "Leave a comment…" });
  await mainBox.fill("Ready to send");
  await expect(page.locator('.issue-activity-composer button[data-variant="send"]')).toHaveAttribute("data-ready", "true");
});
