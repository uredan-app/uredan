import { expect, test } from "@playwright/test";

import {
  APP_URL,
  appNotification,
  expectNoDocumentOverflow,
  expectReducedTransition,
  gotoPlanner,
  gotoWebsite,
  isCompactLayout,
  openPlannerTaskPlanning,
  plannerTask,
  plannerTaskDayPicker,
  plannerTaskDetails,
  plannerTaskInspector,
  runsQualityReferenceChecks
} from "./helpers";

const denseOverlayScreenshotOptions = {
  // Keep the strict 1% pixel budget while tolerating Linux/macOS font antialiasing.
  maxDiffPixelRatio: 0.01,
  threshold: 0.3
} as const;

test("honors reduced-motion preferences on app overlays and website actions", async ({
  page
}, testInfo) => {
  test.skip(
    !runsQualityReferenceChecks(testInfo),
    "Runs once per browser engine across mobile and desktop references."
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await gotoPlanner(page, { failMutations: true });

  const accountTrigger = page.getByRole("button", { name: /Open account menu/ });
  await accountTrigger.click();
  await expectReducedTransition(page.locator('[data-slot="dropdown-menu-content"]'));
  await page.keyboard.press("Escape");

  const task = plannerTask(page, "demo-focus");
  await openPlannerTaskPlanning(page, "demo-focus", "Shape the day before it shapes you");
  await expectReducedTransition(
    page.locator(
      isCompactLayout(page)
        ? '[data-slot="dropdown-menu-sub-content"]'
        : '[data-slot="popover-content"]'
    )
  );
  await page.keyboard.press("Escape");
  if (isCompactLayout(page)) await page.keyboard.press("Escape");
  if (await plannerTaskInspector(page).isVisible()) {
    await plannerTaskInspector(page)
      .getByRole("button", { name: isCompactLayout(page) ? "Back" : "Close" })
      .click();
  }

  const completion = task.getByRole("button", {
    name: "Complete: Shape the day before it shapes you"
  });
  await completion.click();
  const notification = appNotification(page, /Task wasn’t changed/);
  await expect(notification).toBeVisible();
  await expectReducedTransition(notification);
  await notification.getByRole("button", { name: "Dismiss notification" }).click();

  if (!(await plannerTaskInspector(page).isVisible())) {
    await plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you").click();
  }
  await expect(plannerTaskInspector(page)).toBeVisible();
  await expectReducedTransition(page.locator('[data-slot="dialog-content"]'));

  await gotoWebsite(page);
  await expectReducedTransition(page.locator("body"));
  const primaryAction = page.getByRole("link", { name: /Start free during alpha/ }).first();
  await expectReducedTransition(primaryAction);
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior))
    .toBe("auto");
});

test("retains reflow without page overflow at a 200% zoom-equivalent viewport", async ({
  page
}, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("desktop-1280"),
    "The 1280px desktop reference is reduced to a 640 CSS-pixel layout viewport."
  );

  await page.setViewportSize({ width: 640, height: 400 });
  await gotoPlanner(page);
  await expectNoDocumentOverflow(page);
  if (!(await plannerTaskInspector(page).isVisible())) {
    await plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you").click();
  }
  await expect(plannerTaskInspector(page)).toBeVisible();
  await expectNoDocumentOverflow(page);

  await gotoWebsite(page);
  await expectNoDocumentOverflow(page);
});

test("keeps the public read-only promise discoverable and readable", async ({ page }, testInfo) => {
  test.skip(
    !runsQualityReferenceChecks(testInfo),
    "Runs once per browser engine across mobile and desktop references."
  );
  await gotoWebsite(page);

  const disclosure = page.getByText("What happens when alpha ends?");
  await disclosure.click();
  await expect(
    page.getByText(
      "Alpha access stays active until subscriptions launch. After that, you can choose a plan, and your tasks stay visible and safe if you do not subscribe."
    )
  ).toBeVisible();
});

test("uses the configured app origin for every website-to-app link", async ({ page }, testInfo) => {
  test.skip(
    !runsQualityReferenceChecks(testInfo),
    "Runs once per browser engine across mobile and desktop references."
  );
  await gotoWebsite(page);

  const externalDestinations = await page
    .locator("a[href]")
    .evaluateAll((links) =>
      links
        .map((link) => link.getAttribute("href"))
        .filter((href): href is string => href?.startsWith("http") === true)
    );

  expect(externalDestinations.length).toBeGreaterThan(0);
  expect([...new Set(externalDestinations)]).toEqual([APP_URL]);
});

test("renders each website wordmark fully in the bundled brand typeface", async ({
  page
}, testInfo) => {
  test.skip(
    !runsQualityReferenceChecks(testInfo),
    "Runs once per browser engine across mobile and desktop references."
  );
  await gotoWebsite(page);
  await page.evaluate(async () => document.fonts.ready);

  const wordmarks = await page.locator('svg[viewBox="0 0 226 64"] > text').evaluateAll((elements) =>
    elements.map((element) => {
      const text = element as SVGTextElement;
      const bounds = text.getBBox();
      const viewBox = text.ownerSVGElement!.viewBox.baseVal;
      const primaryFont = getComputedStyle(text).fontFamily.split(",")[0]!.replaceAll('"', "");
      return {
        content: text.textContent,
        primaryFont,
        loaded: [...document.fonts].some(
          (font) => font.family.replaceAll('"', "") === primaryFont && font.status === "loaded"
        ),
        left: bounds.x,
        right: bounds.x + bounds.width,
        top: bounds.y,
        bottom: bounds.y + bounds.height,
        viewportLeft: viewBox.x,
        viewportRight: viewBox.x + viewBox.width,
        viewportTop: viewBox.y,
        viewportBottom: viewBox.y + viewBox.height
      };
    })
  );

  expect(wordmarks.length).toBeGreaterThan(0);
  for (const wordmark of wordmarks) {
    expect(wordmark.content).toBe("uredan");
    expect(wordmark.primaryFont).toBe("Figtree Variable");
    expect(wordmark.loaded).toBe(true);
    expect(wordmark.left).toBeGreaterThanOrEqual(wordmark.viewportLeft);
    expect(wordmark.right).toBeLessThanOrEqual(wordmark.viewportRight);
    expect(wordmark.top).toBeGreaterThanOrEqual(wordmark.viewportTop);
    expect(wordmark.bottom).toBeLessThanOrEqual(wordmark.viewportBottom);
  }
});

test("matches the approved planner, date picker, task details, and website visual baselines", async ({
  page
}, testInfo) => {
  test.skip(
    !runsQualityReferenceChecks(testInfo),
    "Runs once per browser engine across mobile and desktop references."
  );

  // The authenticated identity follows local time; screenshots need a fixed phase.
  await page.clock.setFixedTime(new Date("2026-07-27T12:00:00.000Z"));
  await gotoPlanner(page);
  await expect(page.locator("html")).toHaveAttribute("data-logo-phase", "day");
  await page.evaluate(async () => document.fonts.ready);
  const plannerReference =
    process.platform === "linux" && testInfo.project.name === "chromium-mobile-375"
      ? "planner-linux.png"
      : "planner.png";
  await expect(page).toHaveScreenshot(plannerReference);

  await openPlannerTaskPlanning(page, "demo-focus", "Shape the day before it shapes you");
  const dayPicker = plannerTaskDayPicker(page);
  await expect(dayPicker).toBeVisible();
  if (!isCompactLayout(page)) {
    await dayPicker.getByRole("group", { name: "Choose a date" }).scrollIntoViewIfNeeded();
  }
  await expect(page).toHaveScreenshot("task-day-picker.png", denseOverlayScreenshotOptions);
  await page.keyboard.press("Escape");
  if (isCompactLayout(page)) await page.keyboard.press("Escape");

  if (!(await plannerTaskInspector(page).isVisible())) {
    await plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you").click();
  }
  await expect(plannerTaskInspector(page)).toBeVisible();
  const taskDetailsReference =
    process.platform === "linux" && testInfo.project.name === "chromium-mobile-375"
      ? "task-details-linux.png"
      : "task-details.png";
  await expect(page).toHaveScreenshot(taskDetailsReference, denseOverlayScreenshotOptions);

  await gotoWebsite(page);
  await page.evaluate(async () => document.fonts.ready);
  const websiteReference =
    process.platform === "linux" && testInfo.project.name === "chromium-mobile-375"
      ? "website-linux.png"
      : "website.png";
  await expect(page).toHaveScreenshot(websiteReference, {
    // Large display glyphs differ slightly between macOS and Linux rasterizers.
    maxDiffPixelRatio: 0.012
  });

  const plannerPreview = page.locator(".planner-frame");
  await plannerPreview.scrollIntoViewIfNeeded();
  await expect(plannerPreview).toHaveScreenshot("planner-preview.png", {
    maxDiffPixelRatio: 0.012
  });
});

test("keeps the Markdown editor compact and focuses its complete body", async ({
  page
}, testInfo) => {
  test.skip(
    !runsQualityReferenceChecks(testInfo),
    "Runs once per browser engine across mobile and desktop references."
  );

  await gotoPlanner(page);
  await plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you").click();
  const inspector = plannerTaskInspector(page);
  const notes = inspector.getByRole("textbox", { name: /^Notes/ });
  const editorBody = notes
    .locator("xpath=ancestor::*[@data-slot='markdown-editor'][1]")
    .locator('[data-slot="markdown-editor-body"]');
  await expect(editorBody).toHaveCSS("min-height", "72px");
  await expect(editorBody).toHaveCSS("max-height", "288px");
  await expect(editorBody).toHaveCSS("overflow-y", "auto");
  const bodyBox = await editorBody.boundingBox();
  expect(bodyBox).not.toBeNull();
  expect(bodyBox!.height).toBe(72);

  const position = { x: bodyBox!.width / 2, y: bodyBox!.height - 8 };
  if (isCompactLayout(page)) {
    await editorBody.tap({ position });
  } else {
    await editorBody.click({ position });
  }
  await expect(notes).toBeFocused();
});
