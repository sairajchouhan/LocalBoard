import { defineConfig } from "@playwright/test";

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
    ...(process.env.E2E_CHANNEL ? { channel: process.env.E2E_CHANNEL } : {}),
  },
});
