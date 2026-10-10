import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e-linear",
  outputDir: "./test-results/linear-drag",
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  use: {
    baseURL: "http://127.0.0.1:3002",
    timezoneId: "Europe/Zagreb",
    trace: "retain-on-failure",
    screenshot: "only-on-failure"
  },
  projects: [
    {
      name: "chromium-desktop",
      testMatch: ["**/native-drag.spec.ts", "**/issue-review.spec.ts", "**/panel-desktop.spec.ts"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } }
    },
    {
      name: "webkit-desktop",
      testMatch: ["**/native-drag.spec.ts"],
      use: { ...devices["Desktop Safari"], viewport: { width: 1280, height: 800 } }
    },
    {
      name: "webkit-review",
      testMatch: ["**/issue-review.spec.ts"],
      use: { ...devices["Desktop Safari"], viewport: { width: 1280, height: 800 } }
    },
    {
      name: "webkit-panel",
      testMatch: ["**/panel-desktop.spec.ts"],
      use: { ...devices["Desktop Safari"], viewport: { width: 1280, height: 800 } }
    },
    {
      name: "chromium-touch",
      testMatch: ["**/touch-capture.spec.ts", "**/issue-review.spec.ts", "**/panel-touch.spec.ts"],
      use: { ...devices["Pixel 5"], viewport: { width: 375, height: 812 } }
    }
  ],
  webServer: {
    command: "pnpm exec vite --config test-fixtures/linear-drag/vite.config.mts",
    url: "http://127.0.0.1:3002",
    reuseExistingServer: false,
    timeout: 60_000
  }
});
