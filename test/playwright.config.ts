import { defineConfig, devices } from "@playwright/test";

/**
 * Whole suite in containers:      npm run test:docker
 * Against an app already running: BASE_URL=http://localhost:9000 npm test
 *
 * The app needs LLM_MOCK=true and the simulator. The tests trade, so use a
 * disposable database. If that database has been used before, set FRESH_DB=false
 * to leave out the fresh-start tests.
 */
const baseURL = process.env.BASE_URL;
if (!baseURL) throw new Error("Set BASE_URL to a disposable FinAlly instance, or use `npm run test:docker`.");

export default defineConfig({
  testDir: "./tests",
  testIgnore: process.env.FRESH_DB === "false" ? "00-*" : undefined,
  // One database: run one test at a time, files in alphabetical order, so 00-fresh-start is first.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    viewport: { width: 1440, height: 900 },
    actionTimeout: 10_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
