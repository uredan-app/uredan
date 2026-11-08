import { defineConfig } from "@playwright/test";

import base from "./playwright.config";

// An explicit public origin opts into read-only deployed checks. Never starts a
// local mock server or obtains an authenticated browser context in that mode.
export default defineConfig({
  ...base,
  testMatch: "public-surface.spec.ts",
  webServer: process.env.UREDAN_PUBLIC_WEB_URL ? undefined : base.webServer
});
