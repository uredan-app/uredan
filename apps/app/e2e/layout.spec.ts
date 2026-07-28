import { expect, test } from "@playwright/test";

import {
  APP_URL,
  PLANNER_PATH,
  expectNoDocumentOverflow,
  gotoPlanner,
  gotoWebsite,
  isCompactLayout,
  plannerTaskDate,
  plannerTaskDayPicker,
  plannerTaskDetails,
  plannerTaskInspector,
  runsQualityReferenceChecks
} from "./helpers";

const MOCK_STORAGE_KEY = "nunc:planner:v1:nunc-local-user";

test("planner contains page-level overflow at every supported viewport", async ({
  page
}, testInfo) => {
  await gotoPlanner(page);

  if (isCompactLayout(page)) {
    const mobileNavigation = page.getByRole("navigation", { name: "Mobile navigation" });
    await expect(mobileNavigation).toBeVisible();
    await mobileNavigation.getByRole("button", { name: "Braindump" }).click();
    await expect(page.getByRole("complementary", { name: "Braindump" })).toBeVisible();
  } else {
    await expect(page.getByRole("complementary", { name: "Braindump" })).toBeVisible();
  }
  await expectNoDocumentOverflow(page);

  testInfo.annotations.push({
    type: "viewport",
    description: String(testInfo.project.metadata.viewport)
  });
});

test("task date and details surfaces stay within every supported viewport", async ({
  page
}, testInfo) => {
  await gotoPlanner(page);

  await plannerTaskDate(page, "demo-focus", "Shape the day before it shapes you").click();
  const dayPicker = plannerTaskDayPicker(page);
  await expect(dayPicker).toBeVisible();
  const pickerBox = await dayPicker.boundingBox();
  const viewport = page.viewportSize();
  expect(pickerBox).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(pickerBox!.x).toBeGreaterThanOrEqual(-1);
  expect(pickerBox!.y).toBeGreaterThanOrEqual(-1);
  expect(pickerBox!.x + pickerBox!.width).toBeLessThanOrEqual(viewport!.width + 1);
  expect(pickerBox!.y + pickerBox!.height).toBeLessThanOrEqual(viewport!.height + 1);
  await expectNoDocumentOverflow(page);

  await page.keyboard.press("Escape");
  await plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you").click();
  const inspector = plannerTaskInspector(page);
  await expect(inspector).toBeVisible();
  const inspectorBox = await inspector.boundingBox();
  expect(inspectorBox).not.toBeNull();
  expect(inspectorBox!.x).toBeGreaterThanOrEqual(-1);
  expect(inspectorBox!.y).toBeGreaterThanOrEqual(-1);
  expect(inspectorBox!.x + inspectorBox!.width).toBeLessThanOrEqual(viewport!.width + 1);
  expect(inspectorBox!.y + inspectorBox!.height).toBeLessThanOrEqual(viewport!.height + 1);
  const deleteBox = await inspector.getByRole("button", { name: "Delete task" }).boundingBox();
  expect(deleteBox).not.toBeNull();
  expect(deleteBox!.y + deleteBox!.height).toBeLessThanOrEqual(viewport!.height + 1);
  await expectNoDocumentOverflow(page);

  if (isCompactLayout(page)) {
    await expect(page.getByRole("navigation", { name: "Mobile navigation" })).toBeHidden();
    await expect(plannerTaskInspector(page).getByRole("button", { name: "Back" })).toBeVisible();
  }

  testInfo.annotations.push({
    type: "viewport",
    description: String(testInfo.project.metadata.viewport)
  });
});

test("website contains page-level overflow at every supported viewport", async ({
  page
}, testInfo) => {
  await gotoWebsite(page);
  await expect(page.locator('nav[aria-label="Primary navigation"]')).toBeAttached();
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#ffffff");
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
    "content",
    /viewport-fit=cover/
  );
  await expectNoDocumentOverflow(page);

  testInfo.annotations.push({
    type: "viewport",
    description: String(testInfo.project.metadata.viewport)
  });
});

test("mobile planner opts into and clears the device safe area", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-mobile-375",
    "Chromium exposes a deterministic safe-area override for the mobile reference."
  );

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", {
    insets: { top: 24, right: 18, bottom: 34, left: 18 }
  });
  await gotoPlanner(page);

  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#ffffff");
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
    "content",
    /viewport-fit=cover/
  );

  const header = page.locator("header").first();
  await expect(header).toHaveCSS("padding-top", "24px");
  const headerContent = header.locator(":scope > div");
  await expect(headerContent).toHaveCSS("padding-left", "18px");
  await expect(headerContent).toHaveCSS("padding-right", "18px");

  const navigation = page.getByRole("navigation", { name: "Mobile navigation" });
  await expect(navigation).toBeVisible();
  await expect(navigation).toHaveCSS("position", "fixed");
  const metrics = await navigation.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      bottom: style.bottom,
      paddingBottom: Number.parseFloat(style.paddingBottom),
      paddingLeft: Number.parseFloat(style.paddingLeft),
      paddingRight: Number.parseFloat(style.paddingRight),
      height: Number.parseFloat(style.height)
    };
  });
  expect(metrics).toEqual({
    bottom: "0px",
    paddingBottom: 34,
    paddingLeft: 18,
    paddingRight: 18,
    height: 102
  });

  const box = await navigation.boundingBox();
  expect(box?.y).toBeGreaterThanOrEqual(0);
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(
    (page.viewportSize()?.height ?? 0) + 1
  );
});

test("mobile website extends its canvas while keeping content in the safe area", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-mobile-375",
    "Chromium exposes a deterministic safe-area override for the mobile reference."
  );

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", {
    insets: { top: 24, right: 18, bottom: 34, left: 18 }
  });
  await gotoWebsite(page);

  const header = page.locator("header").first();
  await expect(header).toHaveCSS("padding-top", "24px");

  const shell = header.locator(".site-shell");
  const shellBox = await shell.boundingBox();
  expect(shellBox?.x).toBeGreaterThanOrEqual(18);
  expect((shellBox?.x ?? 0) + (shellBox?.width ?? 0)).toBeLessThanOrEqual(
    (page.viewportSize()?.width ?? 0) - 18 + 1
  );

  await expect(page.locator("footer")).toHaveCSS("padding-bottom", "34px");
  await expectNoDocumentOverflow(page);
});

test("app exposes an installable manifest and a privacy-safe offline fallback", async ({
  context,
  page,
  request
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-mobile-375",
    "The PWA contract needs one production Chromium reference."
  );

  await gotoPlanner(page);
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    "href",
    "/manifest.webmanifest"
  );
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
    "href",
    "/icons/apple-touch-icon.png"
  );

  const manifestResponse = await request.get(`${APP_URL}/manifest.webmanifest`);
  expect(manifestResponse.ok()).toBe(true);
  expect(manifestResponse.headers()["content-type"]).toContain("application/manifest+json");
  const manifest = await manifestResponse.json();
  expect(manifest).toMatchObject({
    id: "/",
    start_url: "/planner",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    prefer_related_applications: false
  });
  expect(manifest.icons).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ sizes: "192x192", purpose: "any" }),
      expect.objectContaining({ sizes: "512x512", purpose: "any" }),
      expect.objectContaining({ sizes: "512x512", purpose: "maskable" })
    ])
  );

  for (const icon of manifest.icons as Array<{ src: string }>) {
    const iconResponse = await request.get(`${APP_URL}${icon.src}`);
    expect(iconResponse.ok()).toBe(true);
    expect(iconResponse.headers()["content-type"]).toContain("image/png");
  }

  const workerResponse = await request.get(`${APP_URL}/sw.js`);
  expect(workerResponse.ok()).toBe(true);
  expect(workerResponse.headers()["cache-control"]).toBe("no-cache, no-store, must-revalidate");
  expect(workerResponse.headers()["service-worker-allowed"]).toBe("/");

  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const registration = await navigator.serviceWorker.getRegistration("/");
          return registration?.active?.state ?? "missing";
        }),
      { timeout: 15_000 }
    )
    .toBe("activated");
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
    .toBe(true);

  await context.setOffline(true);
  try {
    await page.goto(`${APP_URL}/planner`);
    await expect(page.getByRole("heading", { name: "You’re offline." })).toBeVisible();
    await expect(page.getByText("Nothing has been changed.")).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});

test("keeps long titles, dense days, and empty days usable without page overflow", async ({
  page
}, testInfo) => {
  test.skip(
    !runsQualityReferenceChecks(testInfo),
    "Runs once per browser engine across mobile and desktop references."
  );

  const longTitle =
    "Prepare an intentionally long launch-readiness review title that must stay inside its task card at every supported width";
  const tasks = Array.from({ length: 18 }, (_, index) => ({
    id: `dense-${index}`,
    title: index === 0 ? longTitle : `Dense planning task ${index + 1}`,
    plannedMinutes: 15,
    priority: index % 4 === 0 ? "high" : "none",
    plannedDate: "2026-07-27",
    completed: false,
    rolloverCount: 0,
    sortKey: (index + 1) * 1024
  }));

  await page.addInitScript(({ key, value }) => window.localStorage.setItem(key, value), {
    key: MOCK_STORAGE_KEY,
    value: JSON.stringify(tasks)
  });
  await page.goto(`${APP_URL}${PLANNER_PATH}`);
  await expect(page.getByText(longTitle)).toBeVisible();
  await expect(page.locator('[data-task-group="2026-07-27"] [data-task-id]')).toHaveCount(18);
  await expectNoDocumentOverflow(page);

  if (isCompactLayout(page)) {
    await page.getByRole("button", { name: "Tuesday, July 28, 2026" }).click();
  }
  const emptyDay = page.locator('[data-task-group="2026-07-28"]');
  await expect(emptyDay.getByText("A clear day")).toBeVisible();
  await expectNoDocumentOverflow(page);
});
