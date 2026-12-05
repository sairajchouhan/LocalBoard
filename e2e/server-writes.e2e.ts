import { test, expect } from "./app";

const title = (page: import("@playwright/test").Page) => page.getByRole("textbox", { name: "Issue title", exact: true });
test("accepted writes finish on the server after the originating browser closes", async ({ page, app }) => {
  await app.seed({ writable: true, jiraEdits: true, serverWrites: true });
  await app.unanswered(8);
  await page.getByRole("row", { name: "TEST-2 Browser fixture 2", exact: true }).getByText("Browser fixture 2", { exact: true }).click();
  await title(page).fill("Owned by the server");
  await title(page).press("Tab");
  await expect.poll(async () => (await app.requests()).filter(r => r.path.endsWith("/ops")).map(r => r.status)).toContain(202);
  // Closing every client does not abandon a saved server job.
  await page.close();
  await expect.poll(async () => (await app.jiraIssue("TEST-2")).issue.summary, { timeout: 15000 }).toBe("Owned by the server");
  expect((await app.jiraWrites()).filter(w => w.key === "TEST-2" && w.ops.length > 0)).toHaveLength(1);
});

test("reload recovers a server receipt and settles the optimistic issue", async ({ page, app }) => {
  await app.seed({ writable: true, jiraEdits: true, serverWrites: true });
  await app.unanswered(4);
  await page.getByRole("row", { name: "TEST-2 Browser fixture 2", exact: true }).getByText("Browser fixture 2", { exact: true }).click();
  await title(page).fill("Survived reload");
  await title(page).press("Tab");
  await expect.poll(async () => (await app.requests()).filter(r => r.path.endsWith("/ops")).map(r => r.status)).toContain(202);
  await page.reload();
  await expect(title(page)).toHaveValue("Survived reload");
  await expect(page.getByRole("status", { name: "Jira save status" })).toHaveText("Saved to Jira", { timeout: 15000 });
  expect((await app.jiraIssue("TEST-2")).issue.summary).toBe("Survived reload");
  expect((await app.jiraWrites()).filter(w => w.key === "TEST-2" && w.ops.length > 0)).toHaveLength(1);
});

test("a second issue submits while the server is still retrying the first", async ({ page, app }) => {
  await app.seed({ writable: true, jiraEdits: true, serverWrites: true });
  await app.unanswered(12);
  const open = async (key: string, summary: string) => {
    await page.getByRole("row", { name: `${key} ${summary}`, exact: true }).getByText(summary, { exact: true }).click();
    await expect(title(page)).toHaveValue(summary);
  };
  await open("TEST-2", "Browser fixture 2");
  await title(page).fill("First accepted"); await title(page).press("Tab");
  await expect.poll(async () => (await app.requests()).filter(r => r.status === 202)).toHaveLength(1);
  await open("TEST-4", "Browser fixture 4");
  await title(page).fill("Second accepted"); await title(page).press("Tab");
  await expect.poll(async () => (await app.requests()).filter(r => r.status === 202)).toHaveLength(2);
  await app.unanswered(0);
  await expect.poll(async () => (await app.jiraIssue("TEST-4")).issue.summary, { timeout: 15000 }).toBe("Second accepted");
});

test("a durable upload is placed in a comment and remains a single attachment after reload", async ({ page, app }) => {
  await app.seed({ writable: true, jiraComments: true, serverWrites: true });
  await app.unanswered(3, { uploads: true });
  await page.getByRole("row", { name: "TEST-2 Browser fixture 2", exact: true }).getByText("Browser fixture 2", { exact: true }).click();
  const box = page.getByRole("textbox", { name: "Leave a comment…" });
  await box.fill("Durable file");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach images, files, or videos" }).last().click();
  await (await chooser).setFiles("scripts/fixtures/media-file.txt");
  await expect(box.getByText("media-file.txt")).toBeVisible();
  await page.getByRole("button", { name: "Submit comment" }).click();
  await expect(page.getByRole("status", { name: "Jira save status" })).toHaveText("Saved to Jira");
  await page.reload();
  await expect(page.getByText("Durable file", { exact: true })).toBeVisible();
  expect(await app.uploads()).toHaveLength(1);
});

test("a newer unsubmitted draft survives reload behind an accepted write", async ({ page, app }) => {
  await app.seed({ writable: true, jiraEdits: true, serverWrites: true });
  await app.unanswered(20);
  await page.getByRole("row", { name: "TEST-2 Browser fixture 2", exact: true }).getByText("Browser fixture 2", { exact: true }).click();
  await title(page).fill("Accepted first"); await title(page).press("Tab");
  await expect.poll(async () => (await app.requests()).filter(r => r.status === 202)).toHaveLength(1);
  await title(page).fill("Newer draft"); await title(page).press("Tab");
  await expect(page.getByRole("status", { name: "Local save status" })).toHaveText("Saved locally");
  await page.reload();
  await expect(title(page)).toHaveValue("Newer draft");
  await app.unanswered(0);
  await expect(page.getByRole("status", { name: "Jira save status" })).toHaveText("Saved to Jira", { timeout: 15000 });
  expect((await app.jiraIssue("TEST-2")).issue.summary).toBe("Newer draft");
});

test("recovering a lost receipt does not overwrite a later Jira edit with its accepted value", async ({ page, app }) => {
  await app.seed({ writable: true, jiraEdits: true, serverWrites: true });
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/writes/*", async route => { await hold; await route.continue().catch(() => {}); });
  await page.getByRole("row", { name: "TEST-2 Browser fixture 2", exact: true }).getByText("Browser fixture 2", { exact: true }).click();
  await title(page).fill("Accepted earlier"); await title(page).press("Tab");
  await expect.poll(async () => (await app.jiraIssue("TEST-2")).issue.summary).toBe("Accepted earlier");
  await app.changeInJira({ key: "TEST-2", summary: "Changed later in Jira" });
  await page.unroute("**/api/writes/*");
  await page.reload(); release();
  await expect(title(page)).toHaveValue("Changed later in Jira");
  expect((await app.jiraWrites()).filter(w => w.key === "TEST-2" && w.ops.length > 0)).toHaveLength(1);
});
