import { expect, test } from "./app";

const entry = (
  id: string,
  at: string,
  actor: string,
  item: Record<string, unknown>,
) => ({
  id,
  at,
  actor: { id: actor.toLowerCase(), name: actor },
  items: [item],
});

for (const deviceScaleFactor of [1, 2]) {
  test.describe(`at ${deviceScaleFactor}x`, () => {
    test.use({ deviceScaleFactor });
    test("the activity line runs through the center of every icon in the run", async ({
      page,
      app,
    }) => {
      await app.seed({
        history: {
          "TEST-2": [
            entry("a", "2026-11-10T09:00:00Z", "Priya", {
              field: "priority",
              from: null,
              fromText: "Low",
              to: null,
              toText: "High",
            }),
            entry("b", "2026-11-10T10:00:00Z", "Sam Chen", {
              field: "summary",
              from: null,
              fromText: "Old",
              to: null,
              toText: "Browser fixture 2",
            }),
            entry("c", "2026-11-10T11:00:00Z", "Priya", {
              field: "labels",
              from: null,
              fromText: "",
              to: null,
              toText: "api",
            }),
            entry("d", "2026-11-10T12:00:00Z", "Sam Chen", {
              field: "description",
              from: null,
              fromText: "",
              to: null,
              toText: "Body",
            }),
          ],
        },
      });
      await page
        .getByRole("grid", { name: "Todo" })
        .getByText("Browser fixture 2", { exact: true })
        .click();
      await expect(
        page.getByText(/raised priority from Low to High/),
      ).toBeVisible();

      const run = page
        .locator(".activity-run")
        .filter({ has: page.locator(".activity-run-rail") })
        .first();
      const geometry = await run.evaluate((el) => {
        const center = (node: Element) => {
          const box = node.getBoundingClientRect();
          return box.left + box.width / 2;
        };
        const rail = el.querySelector(".activity-run-rail")!;
        // The icon's own drawing (avatar, glyph), not its padded box.
        const icons = [...el.querySelectorAll(".activity-event-icon")].map(
          (icon) => center(icon.firstElementChild ?? icon),
        );
        return { rail: center(rail), icons };
      });
      expect(geometry.icons.length).toBeGreaterThanOrEqual(3);
      for (const icon of geometry.icons)
        expect(Math.abs(icon - geometry.rail)).toBeLessThanOrEqual(0.25);
    });
  });
}
