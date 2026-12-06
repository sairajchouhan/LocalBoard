import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

export default defineConfig({
  ...base,
  testMatch: "search-dialog-parity.e2e.ts",
  workers: 1,
  use: { ...base.use, deviceScaleFactor: 2, colorScheme: "dark" },
  projects: [
    { name: "chrome", use: { browserName: "chromium", channel: "chrome", launchOptions: { args: ["--force-device-scale-factor=2"] } } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
});
