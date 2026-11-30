import { expect, test } from "./app";

test("dragging a card to another column moves the issue there and transitions it in Jira", async ({ page, app }) => {
  await app.seed({ writable: true });
  const todo = page.getByRole("grid", { name: "Todo" });
  const doing = page.getByRole("grid", { name: "Doing" });
  const moving = { name: "TEST-2 Browser fixture 2", exact: true };

  await todo
    .getByRole("row", moving)
    .getByText("Browser fixture 2", { exact: true })
    .dragTo(doing.getByRole("row", { name: "TEST-3 Browser fixture 3", exact: true }));

  await expect(doing.getByRole("row", moving)).toBeVisible();
  await expect(todo.getByRole("row", moving)).toHaveCount(0);
  await expect
    .poll(app.jiraWrites)
    .toContainEqual({ key: "TEST-2", ops: expect.arrayContaining([{ op: "status", status: "doing" }]) });

  await page.reload();
  await expect(doing.getByRole("row", moving)).toBeVisible();
  await expect(todo.getByRole("row", moving)).toHaveCount(0);
});

test("list rows reorder in Jira and drop on collapsed and empty groups", async ({ page, app }) => {
  await app.seed({ writable: true });
  await expect(page.getByRole("heading", { name: /^Todo 5/ })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+b");
  const todo = page.getByRole("grid", { name: "Todo" });
  const source = todo.getByText("Browser fixture 6", { exact: true });
  await source.dragTo(todo.locator('[data-key="TEST-2"]'), { targetPosition: { x: 80, y: 6 } });
  await expect(todo.locator("[data-key]").nth(1)).toHaveAttribute("data-key", "TEST-6");
  await expect.poll(app.jiraWrites).toContainEqual({ key: "TEST-6", ops: [expect.objectContaining({ op: "rank" })] });
  await page.getByRole("button", { name: "Collapse Doing" }).click();
  await source.dragTo(page.getByRole("button", { name: "Expand Doing" }));
  await expect.poll(app.jiraWrites).toContainEqual({ key: "TEST-6", ops: expect.arrayContaining([{ op: "status", status: "doing" }]) });
  await page.getByRole("button", { name: "Expand Doing" }).click();
  await expect(page.getByRole("grid", { name: "Doing" }).locator('[data-key="TEST-6"]')).toBeVisible();

  await page.getByRole("button", { name: "Display options" }).click();
  await page.getByText("Show empty groups", { exact: true }).click();
  await page.keyboard.press("Escape");
  const backlog = page.locator('[data-list-group="Backlog"]');
  await expect(backlog).toContainText("0");
  await todo.getByText("Browser fixture 2", { exact: true }).dragTo(backlog);
  await expect(page.getByRole("grid", { name: "Backlog" }).locator('[data-key="TEST-2"]')).toBeVisible();
  await expect.poll(app.jiraWrites).toContainEqual({ key: "TEST-2", ops: expect.arrayContaining([{ op: "status", status: "backlog" }]) });
});
