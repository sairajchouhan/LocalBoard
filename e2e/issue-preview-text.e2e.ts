import { expect, test } from "./app";

test("peek reads only its issue text and ignores a response for the previous issue", async ({ page, app }) => {
  const paths: string[] = [];
  const release = Promise.withResolvers<void>();
  const requested = Promise.withResolvers<void>();
  const answered = Promise.withResolvers<void>();
  await page.route("**/api/issues/*", (route) => route.abort());
  await page.route("**/api/search-text*", async (route) => {
    const url = new URL(route.request().url());
    paths.push(url.pathname + url.search);
    const key = url.searchParams.get("key");
    if (key === "TEST-2") {
      requested.resolve();
      await release.promise;
    }
    await route.fulfill({ json: key ? { [key]: [`Preview body for ${key}`, ""] } : {} }).catch(() => {});
    if (key === "TEST-2") answered.resolve();
  });
  await app.seed();
  await page.locator('[data-key="TEST-2"]').first().hover();
  await page.keyboard.press("Space");
  const peek = page.getByRole("region", { name: "Peek TEST-2", exact: true });
  try {
    await expect(peek).toBeVisible();
    await requested.promise;
    expect(paths).toEqual(["/api/search-text?key=TEST-2"]);
    const aborted = page.waitForEvent("requestfailed", (request) =>
      new URL(request.url()).searchParams.get("key") === "TEST-2");
    await page.locator('[data-key="TEST-4"]').first().hover();
    await aborted;
    const next = page.getByRole("region", { name: /Peek TEST-/ });
    await expect(next).not.toHaveAttribute("aria-label", "Peek TEST-2");
    const key = (await next.getAttribute("aria-label"))!.slice("Peek ".length);
    await expect(next.locator("[data-peek-description]")).toHaveText(`Preview body for ${key}`);
    release.resolve();
    await answered.promise;
    await expect(next.locator("[data-peek-description]")).toHaveText(`Preview body for ${key}`);
    expect(paths).toEqual(["/api/search-text?key=TEST-2", `/api/search-text?key=${key}`]);
    await page.keyboard.press("Escape");
    await expect(next).toHaveCount(0);
    await page.keyboard.press("j");
    expect(paths.every((path) => path.includes("?key="))).toBe(true);
    await expect(page.locator("[role='row'][data-selected='true']")).toHaveCount(1);
  } finally {
    release.resolve();
  }
});
