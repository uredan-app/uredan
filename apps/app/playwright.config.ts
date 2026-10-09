import { defineConfig, devices, type Project } from "@playwright/test";

const APP_PORT = process.env.UREDAN_E2E_APP_PORT ?? "3000";
const WEB_PORT = process.env.UREDAN_E2E_WEB_PORT ?? "3001";
const APP_URL = `http://localhost:${APP_PORT}`;
const WEB_URL = `http://localhost:${WEB_PORT}`;
const useDevelopmentServers = process.env.UREDAN_E2E_SERVER_MODE === "development";

type BrowserEngine = "chromium" | "webkit";

type ViewportProfile = {
  name: string;
  width: number;
  height: number;
  mobile: boolean;
};

const viewportProfiles: ViewportProfile[] = [
  { name: "mobile-375", width: 375, height: 812, mobile: true },
  { name: "tablet-768", width: 768, height: 1024, mobile: true },
  { name: "desktop-1280", width: 1280, height: 800, mobile: false },
  { name: "wide-1440", width: 1440, height: 900, mobile: false }
];

function browserProjects(engine: BrowserEngine): Project[] {
  return viewportProfiles.map(({ name, width, height, mobile }) => ({
    name: `${engine}-${name}`,
    metadata: {
      browserEngine: engine,
      formFactor: mobile ? "touch" : "desktop",
      viewport: `${width}x${height}`
    },
    use: {
      ...(mobile
        ? engine === "chromium"
          ? devices["Pixel 5"]
          : devices["iPhone 13"]
        : engine === "chromium"
          ? devices["Desktop Chrome"]
          : devices["Desktop Safari"]),
      browserName: engine,
      viewport: { width, height },
      screen: { width, height },
      deviceScaleFactor: 1,
      hasTouch: mobile,
      isMobile: mobile
    }
  }));
}

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI
    ? [["github"], ["html", { open: "never", outputFolder: "playwright-report" }]]
    : [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  expect: {
    timeout: 10_000,
    toHaveScreenshot: {
      animations: "disabled",
      caret: "hide",
      maxDiffPixelRatio: 0.01,
      pathTemplate: "{testDir}/__screenshots__/{projectName}/{arg}{ext}",
      scale: "css",
      threshold: 0.2
    }
  },
  use: {
    baseURL: APP_URL,
    colorScheme: "light",
    locale: "en-US",
    timezoneId: "UTC",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: process.env.UREDAN_E2E_VIDEO === "off" ? "off" : "retain-on-failure"
  },
  projects: [...browserProjects("chromium"), ...browserProjects("webkit")],
  webServer: [
    {
      command: useDevelopmentServers
        ? `pnpm --filter @uredan/app exec next dev --port ${APP_PORT}`
        : `pnpm --filter @uredan/app exec next start --port ${APP_PORT}`,
      url: `${APP_URL}/planner?start=2026-07-27`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        NEXT_PUBLIC_APP_URL: APP_URL,
        NEXT_PUBLIC_WEB_URL: WEB_URL,
        UREDAN_AUTH_MODE: "mock",
        UREDAN_BILLING_MODE: "mock",
        UREDAN_CALENDAR_PLATFORM_ENABLED: "true",
        UREDAN_GOOGLE_CALENDAR_ENABLED: "false",
        UREDAN_WORK_SOURCES_ENABLED: "true",
        UREDAN_LINEAR_ENABLED: "false",
        UREDAN_LINEAR_ISSUE_CREATE_ENABLED: "false",
        PORT: APP_PORT,
        TZ: "UTC"
      }
    },
    {
      command: useDevelopmentServers
        ? `pnpm --filter @uredan/web exec next dev --port ${WEB_PORT}`
        : `pnpm --filter @uredan/web exec next start --port ${WEB_PORT}`,
      url: WEB_URL,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        NEXT_PUBLIC_APP_URL: APP_URL,
        NEXT_PUBLIC_WEB_URL: WEB_URL,
        PORT: WEB_PORT,
        TZ: "UTC"
      }
    }
  ]
});
