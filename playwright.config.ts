import { defineConfig } from "@playwright/test";

export const REAL_PORT = 3052;

/** The areas the Mac app's WebKit shell has to get right; the rest of the suite stays on Chromium. */
const webkitSpecs = [
  "board.e2e.ts",
  "board-switcher-shortcut.e2e.ts",
  "board-cards.e2e.ts",
  "board-views.e2e.ts",
  "issue-detail-navigation.e2e.ts",
  "issue-detail-properties.e2e.ts",
  "labels-multi-select.e2e.ts",
  "issue-detail-relations.e2e.ts",
  "issue-detail-delete.e2e.ts",
  "comments-journeys.e2e.ts",
  "description-editor.e2e.ts",
  "create-issue.e2e.ts",
  "submenu-hover.e2e.ts",
  "edit.e2e.ts",
  "inbox-notifications.e2e.ts",
  "inbox-rich-content.e2e.ts",
  "inbox-layout-shift.e2e.ts",
  "inbox-narrow-layout.e2e.ts",
  "inbox-row-details.e2e.ts",
  "keyboard-journeys.e2e.ts",
  "keyboard-state-machine.e2e.ts",
  "search-dialog-parity.e2e.ts",
  "sidebar-parity.e2e.ts",
  "setup-wizard.e2e.ts",
  "profiles.e2e.ts",
  "server-writes.e2e.ts",
  "sprints.e2e.ts",
];

/** Workers re-load this file without the runner's argv, so asking for an opt-in mode once marks the run for them. */
const realRequested =
  process.env.E2E_REAL === "1" ||
  process.argv.includes("--project=real") ||
  process.argv.some((arg) => arg.includes(".real."));
if (realRequested) process.env.E2E_REAL = "1";

const visualRequested =
  process.env.E2E_VISUAL === "1" || process.argv.some((arg) => arg.includes(".visual."));
if (visualRequested) process.env.E2E_VISUAL = "1";

const webkitRequested =
  process.env.E2E_WEBKIT === "1" || process.argv.includes("--project=webkit");
if (webkitRequested) process.env.E2E_WEBKIT = "1";

/** User journeys against a real personal sandbox Jira (`bun run test:real`). Builds this checkout on its own port
 *  and cache (scripts/personal-jira.ts serve), reads Jira back over REST, and restores every edit (e2e/jira.ts). */
const realConfig = defineConfig({
  testDir: "e2e",
  testMatch: "*.real.ts",
  globalSetup: "./e2e/real-global-setup.ts",
  outputDir: "test-results-real",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 120_000,
  reporter: "list",
  use: {
    baseURL: `http://127.0.0.1:${REAL_PORT}`,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
  },
  webServer: {
    command: `rm -f dist/real-jira-cache.db* && bun scripts/personal-jira.ts serve ${REAL_PORT} dist/real-jira-cache.db dist/real-jira`,
    port: REAL_PORT,
    reuseExistingServer: false,
    timeout: 240_000,
    stdout: "ignore",
    stderr: "pipe",
  },
  projects: [{ name: "real", testMatch: "*.real.ts" }],
});

/** User journeys against the fixture server: `bun run test:e2e`. Each worker runs its own server (e2e/app.ts).
 *  A worker per core (`--workers N` overrides): the run is CPU-bound, so more only adds contention. Tracing costs about a third
 *  of the suite's CPU, so locally it is opt-in: `E2E_TRACE=1` keeps a trace of each failed test, as CI always does. */
const fixtureConfig = defineConfig({
  testDir: "e2e",
  testMatch: visualRequested ? "*.visual.ts" : "*.e2e.ts",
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
      testMatch: visualRequested ? "*.visual.ts" : "*.e2e.ts",
      testIgnore: visualRequested ? undefined : ["search-dialog-parity.e2e.ts"],
      use: process.env.E2E_CHANNEL ? { channel: process.env.E2E_CHANNEL } : {},
    },
    ...(visualRequested
      ? []
      : [
          {
            name: "chromium-hidpi",
            testMatch: "search-dialog-parity.e2e.ts",
            use: {
              ...(process.env.E2E_CHANNEL ? { channel: process.env.E2E_CHANNEL } : {}),
              deviceScaleFactor: 2,
              colorScheme: "dark" as const,
              launchOptions: { args: ["--force-device-scale-factor=2"] },
            },
          },
        ]),
    ...(webkitRequested
      ? [
          {
            name: "webkit",
            testMatch: visualRequested ? "*.visual.ts" : webkitSpecs,
            use: { browserName: "webkit" as const },
          },
        ]
      : []),
  ],
});

export default realRequested ? realConfig : fixtureConfig;
