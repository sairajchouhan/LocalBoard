import { defineConfig } from "@playwright/test";

/** The areas the Mac app's WebKit shell has to get right; the rest of the suite stays on Chromium. */
const webkitSpecs = [
  "board.e2e.ts",
  "board-cards.e2e.ts",
  "board-views.e2e.ts",
  "issue-detail-navigation.e2e.ts",
  "issue-detail-properties.e2e.ts",
  "issue-detail-relations.e2e.ts",
  "issue-detail-delete.e2e.ts",
  "comments-journeys.e2e.ts",
  "description-editor.e2e.ts",
  "edit.e2e.ts",
  "inbox-notifications.e2e.ts",
  "inbox-rich-content.e2e.ts",
  "inbox-layout-shift.e2e.ts",
  "setup-wizard.e2e.ts",
  "profiles.e2e.ts",
  "server-writes.e2e.ts",
];

/** WebKit is opt-in: it renders the desktop shell, so it is proven on `webkitSpecs` alone (`bun run e2e:webkit`).
 *  A plain run stays Chromium-only, which is what this suite's timings and channels assume. Workers re-load this file
 *  without the runner's argv, so asking for the project once also marks the run for them. */
const webkitRequested =
  process.env.E2E_WEBKIT === "1" || process.argv.includes("--project=webkit");
if (webkitRequested) process.env.E2E_WEBKIT = "1";

/** User journeys against the fixture server: `bun run test:e2e`. Each worker runs its own server (e2e/app.ts).
 *  A worker per core (`--workers N` overrides): the run is CPU-bound, so more only adds contention. Tracing costs about a third
 *  of the suite's CPU, so locally it is opt-in: `E2E_TRACE=1` keeps a trace of each failed test, as CI always does. */
export default defineConfig({
  testDir: "e2e",
  testMatch: "*.e2e.ts",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  workers: "100%",
  retries: 0,
  reporter: process.env.CI ? "dot" : "list",
  use: {
    viewport: { width: 1440, height: 900 },
    trace: process.env.CI || process.env.E2E_TRACE ? "retain-on-failure" : "off",
  },
  projects: [
    {
      name: "chromium",
      testMatch: "*.e2e.ts",
      use: process.env.E2E_CHANNEL ? { channel: process.env.E2E_CHANNEL } : {},
    },
    ...(webkitRequested
      ? [{ name: "webkit", testMatch: webkitSpecs, use: { browserName: "webkit" as const } }]
      : []),
  ],
});
