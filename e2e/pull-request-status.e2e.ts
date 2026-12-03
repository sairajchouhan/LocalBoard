import type { Page } from "@playwright/test";
import { expect, test } from "./app";

const column = (page: Page, name: string) => page.getByRole("grid", { name });

async function showPullRequestBadges(page: Page) {
  await page.getByRole("button", { name: "Display options" }).click();
  const display = page.getByRole("dialog", { name: "Display options" });
  await display.getByRole("button", { name: "Pull requests", exact: true }).click();
  await page.keyboard.press("Escape");
}

test("merging a PR updates the board card badge from open to merged via SSE without reload or opening the issue", async ({ page, app }) => {
  await app.seed({ pullRequests: true });
  await showPullRequestBadges(page);

  const todo = column(page, "Todo");
  const card2 = todo.getByRole("row", { name: /TEST-2 Browser fixture 2/ });
  const badge2 = card2.getByRole("button", { name: "Pull requests on TEST-2" });
  const icon2 = badge2.locator("[data-pr-status]");

  await expect(badge2).toBeVisible();
  await expect(badge2).toContainText("#7");
  await expect(icon2).toHaveAttribute("data-pr-status", "open");
  await expect(icon2).toHaveAttribute("data-octicon", "git-pull-request");

  // Merge the PR on GitHub/fixture: SSE pushes "changed" to the open tab.
  await app.updatePullRequest({ key: "TEST-2", status: "merged" });

  // Without reloading the page and without opening TEST-2, the card badge turns purple ("merged").
  await expect(icon2).toHaveAttribute("data-pr-status", "merged");
  await expect(icon2).toHaveAttribute("data-octicon", "git-merge");
  await expect(badge2).toContainText("#7");
});

test("a manually linked PR fallback never overwrites a live merged PR status back to open", async ({ page, app }) => {
  await app.seed({ pullRequests: true });
  await showPullRequestBadges(page);

  const todo = column(page, "Todo");
  const card4 = todo.getByRole("row", { name: /TEST-4 Browser fixture 4/ });
  const badge4 = card4.getByRole("button", { name: "Pull requests on TEST-4" });
  const icon4 = badge4.locator("[data-pr-status]");

  await expect(badge4).toBeVisible();
  await expect(icon4).toHaveAttribute("data-pr-status", "open");

  // Merge PR #2965 AND attach its URL as a manual remote link (which generates a client-side fallback "open" entry).
  await app.updatePullRequest({ key: "TEST-4", status: "merged", manualLink: true });

  // Badge updates to merged via SSE and triggers /api/issues/TEST-4/pull-requests because of the manual link.
  await expect(icon4).toHaveAttribute("data-pr-status", "merged");
  await expect
    .poll(async () =>
      (await app.requests()).some(({ method, path }) => method === "GET" && path === "/api/issues/TEST-4/pull-requests"),
    )
    .toBe(true);

  // Even after the client reconciles the fetched server response with the manual fallback link, status stays merged.
  await expect(icon4).toHaveAttribute("data-pr-status", "merged");
  await expect(icon4).toHaveAttribute("data-octicon", "git-merge");
});
