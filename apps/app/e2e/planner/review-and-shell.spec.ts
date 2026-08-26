import { expect, test, type Locator } from "@playwright/test";

import { timezoneSelectionLabel } from "../../src/app/settings/timezone-options";
import { WEEKLY_REVIEW_MOCK_COOKIE_NAME } from "../../src/lib/weekly-review";
import { DAILY_PLANNING_MOCK_COOKIE_NAME } from "../../src/lib/daily-planning";
import {
  APP_URL,
  PLANNER_PATH,
  appNotification,
  expectNoAxeViolations,
  expectNoDocumentOverflow,
  gotoPlanner,
  installSoundFeedbackProbe,
  plannerActionStatus,
  plannerTask,
  runsInteractionChecks,
  soundFeedbackOscillatorCount
} from "../helpers";

test.use({ serviceWorkers: "block" });

test("resumes and completes optional daily planning from today's existing time summary", async ({
  page,
  context
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "The desktop reference covers the shared ritual; its narrow state is covered in Storybook."
  );
  await context.clearCookies({ name: DAILY_PLANNING_MOCK_COOKIE_NAME });
  await gotoPlanner(page);

  const today = page.locator('[data-task-group="2026-07-27"]');
  const timeSummary = today.getByRole("button", {
    name: "1 hour 10 minutes remaining planned time"
  });
  await timeSummary.click();
  const breakdown = page.getByRole("dialog", { name: "Task progress" });
  await expect(breakdown).toContainText("4 hours 50 minutes remains within your 6 hours capacity.");
  await breakdown.getByRole("button", { name: "Plan today" }).click();

  const ritual = page.locator('[data-slot="daily-planning-ritual"]');
  const reviewHeading = ritual.getByRole("heading", { name: "Start with what carried forward" });
  await expect(reviewHeading).toBeVisible();
  await expect(reviewHeading).toBeFocused();
  await expect(ritual).toContainText("Review launch notes");
  await expect(ritual).toContainText("Rolled 1×");
  await ritual.getByRole("button", { name: "Continue" }).click();
  const chooseHeading = ritual.getByRole("heading", { name: "Pull in what belongs today" });
  await expect(chooseHeading).toBeVisible();
  await expect(chooseHeading).toBeFocused();

  await ritual.getByRole("button", { name: "Exit" }).click();
  await expect(ritual).toBeHidden();
  await expect(timeSummary).toBeFocused();
  await timeSummary.click();
  await breakdown.getByRole("button", { name: "Resume planning" }).click();
  await expect(ritual.getByRole("heading", { name: "Pull in what belongs today" })).toBeVisible();

  await ritual
    .getByRole("heading", { name: "Braindump" })
    .locator("xpath=following-sibling::*")
    .getByRole("button", { name: "Add" })
    .first()
    .click();
  await expect(ritual.getByRole("region", { name: "Today" })).toContainText(
    "Book the dentist appointment"
  );
  await ritual.getByRole("button", { name: "Skip step" }).click();
  await expect(
    ritual.getByRole("heading", { name: "Add the time you expect to need" })
  ).toBeVisible();
  await ritual.getByRole("button", { name: "Skip step" }).click();
  await expect(
    ritual.getByRole("heading", { name: "Compare the plan with your capacity" })
  ).toBeVisible();
  await expect(ritual).toContainText("4 hours 50 minutes remains within capacity.");
  await ritual.getByRole("button", { name: "Skip step" }).click();
  await expect(
    ritual.getByRole("heading", { name: "Put the work in a useful sequence" })
  ).toBeVisible();
  await ritual.getByRole("button", { name: "Finish planning" }).click();
  await expect(ritual.getByRole("heading", { name: "Planning is complete" })).toBeVisible();
  await ritual.getByRole("button", { name: "Return to Planner" }).click();
  await expect(timeSummary).toBeFocused();

  await page.reload();
  const reloadedSummary = page
    .locator('[data-task-group="2026-07-27"]')
    .getByRole("button", { name: "1 hour 10 minutes remaining planned time" });
  await reloadedSummary.click();
  await page
    .getByRole("dialog", { name: "Task progress" })
    .getByRole("button", { name: "Review today’s plan" })
    .click();
  await expect(page.getByRole("heading", { name: "Planning is complete" })).toBeVisible();
  await expectNoAxeViolations(page, '[data-slot="daily-planning-ritual"]');
});

test("reviews the previous week once before opening Monday Planner", async ({
  page,
  context
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await context.clearCookies({ name: WEEKLY_REVIEW_MOCK_COOKIE_NAME });

  await page.goto(`${APP_URL}${PLANNER_PATH}`);
  const modal = page.getByRole("dialog", { name: "Last week in review" });
  const review = page.locator("[data-weekly-review-step]");
  const heading = review.getByRole("heading", { name: "Last week in review" });
  await expect(modal).toBeVisible();
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(review.getByRole("button", { name: "Skip for now" })).toBeFocused();
  await expect(review.getByText("July 20–26, 2026")).toBeVisible();
  await expect(review.getByText("3", { exact: true })).toBeVisible();
  await expect(review.getByText("2h 15m", { exact: true })).toBeVisible();
  await expect(review.getByRole("list", { name: "Tasks completed last week" })).toContainText(
    "Draft the product brief"
  );
  const plannerLayout = page.locator("[data-planner-layout]");
  const layoutBeforeDismissal = await plannerLayout.boundingBox();
  expect(layoutBeforeDismissal).not.toBeNull();
  const modalBox = await modal.boundingBox();
  expect(modalBox).toEqual({
    x: 0,
    y: 0,
    width: page.viewportSize()!.width,
    height: page.viewportSize()!.height
  });
  await expect(page.locator("[data-alpha-notice-focus-target]:visible")).toBeAttached();
  await expect(page.locator("[data-quick-add-trigger]").first()).toBeAttached();
  await page.keyboard.press("q");
  await expect(page.getByRole("dialog", { name: "Quick Add" })).toHaveCount(0);
  await expectNoDocumentOverflow(page);
  await expectNoAxeViolations(page, "[data-weekly-review-step]");

  await review.getByRole("button", { name: "Skip for now" }).click();
  await expect(plannerTask(page, "demo-focus")).toBeVisible();
  expect(await plannerLayout.boundingBox()).toEqual(layoutBeforeDismissal);
  await page.reload();
  await expect(heading).toBeVisible();

  await page.route(
    "**/api/weekly-review",
    (route) => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }),
    { times: 1 }
  );
  await review.getByRole("button", { name: "Continue to planner" }).click();
  await expect(
    review.getByRole("alert").filter({ hasText: "This review was not saved" })
  ).toBeVisible();
  await expect(modal).toBeVisible();

  const completionResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/weekly-review") && response.request().method() === "POST"
  );
  await review.getByRole("button", { name: "Continue to planner" }).click();
  expect((await completionResponse).status()).toBe(200);
  await expect(plannerTask(page, "demo-focus")).toBeVisible();
  await expect(page.locator("[data-alpha-notice-focus-target]:visible")).toBeFocused();
  await page.reload();
  await expect(review).toHaveCount(0);
  await expect(plannerTask(page, "demo-focus")).toBeVisible();
});

test("updates an explicit saved timezone from the nonblocking device mismatch prompt", async ({
  page,
  context
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  const deviceTimezone = await page.evaluate(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone
  );
  const savedTimezone = deviceTimezone === "Europe/Zagreb" ? "America/New_York" : "Europe/Zagreb";
  await context.addCookies([
    {
      name: "uredan_timezone",
      value: savedTimezone,
      domain: "localhost",
      path: "/"
    }
  ]);

  await page.goto(`${APP_URL}/settings/planning`);
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  const mismatch = page.getByText("Your device time zone differs");
  await expect(mismatch).toBeVisible();
  const preferenceResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" &&
      new URL(response.url()).pathname === "/api/preferences"
  );
  await page.getByRole("button", { name: "Use device time zone" }).click();
  await expect((await preferenceResponse).status()).toBe(200);
  await expect(mismatch).toBeHidden();

  await page.goto(`${APP_URL}/settings/profile`);
  await expect(mismatch).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Time zone" })).toContainText(
    timezoneSelectionLabel(deviceTimezone)
  );
});

test("chooses and persists a supported timezone from the Profile picker", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  const timezone = "Pacific/Auckland";

  await page.goto(`${APP_URL}/settings/profile`);
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Time zone" })).toHaveCount(0);
  const picker = page.getByRole("combobox", { name: "Time zone" });
  await expect(picker).toBeVisible();

  await picker.click();
  const option = page.getByRole("option").filter({ hasText: timezone });
  await expect(option).toBeVisible();
  const optionBounds = await option.boundingBox();
  expect(optionBounds?.height).toBeGreaterThanOrEqual(
    testInfo.project.name.includes("mobile") ? 44 : 32
  );
  await expectNoAxeViolations(page);
  await page.keyboard.press("Escape");
  await expect(picker).toBeFocused();

  await picker.click();
  await option.click();
  await expect(picker).toContainText(timezoneSelectionLabel(timezone));
  const save = page.getByRole("button", { name: "Save time zone" });
  await expect(save).toBeEnabled();
  const preferenceResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" &&
      new URL(response.url()).pathname === "/api/preferences"
  );
  await save.click();
  const response = await preferenceResponse;
  expect(response.status()).toBe(200);
  await expect(page.getByText(`Time zone updated to ${timezone}.`)).toBeVisible();
  await expect(picker).toContainText(timezoneSelectionLabel(timezone));
  await expectNoDocumentOverflow(page);

  await page.reload();
  await expect(page.getByRole("combobox", { name: "Time zone" })).toContainText(
    timezoneSelectionLabel(timezone)
  );
});

test("celebrates confirmed completion from the activated control", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers the device-local celebration preference."
  );
  await installSoundFeedbackProbe(page);
  await gotoPlanner(page);

  const completeButton = plannerTask(page, "demo-focus").getByRole("button", {
    name: "Complete: Shape the day before it shapes you"
  });
  const buttonBounds = await completeButton.boundingBox();
  const viewport = page.viewportSize();
  expect(buttonBounds).not.toBeNull();
  expect(viewport).not.toBeNull();
  await completeButton.click();
  const celebration = page.locator('[data-slot="task-completion-celebration"]');
  await expect(celebration).toBeVisible();
  await expect(celebration).toHaveAttribute("aria-hidden", "true");
  await expect(celebration).toHaveCSS("pointer-events", "none");
  await expect(celebration.locator("canvas")).toBeVisible();
  expect(await soundFeedbackOscillatorCount(page)).toBe(2);
  expect(Number(await celebration.getAttribute("data-celebration-origin-x"))).toBeCloseTo(
    (buttonBounds!.x + buttonBounds!.width / 2) / viewport!.width,
    3
  );
  expect(Number(await celebration.getAttribute("data-celebration-origin-y"))).toBeCloseTo(
    (buttonBounds!.y + buttonBounds!.height / 2) / viewport!.height,
    3
  );
  await expect(celebration).toBeHidden({ timeout: 3_000 });
});

test("persists device opt-outs for confetti and sound feedback", async ({ page }, testInfo) => {
  test.skip(
    !["chromium-desktop-1280", "chromium-mobile-375"].includes(testInfo.project.name),
    "Desktop and 375 px references cover the device-local feedback preferences."
  );
  await installSoundFeedbackProbe(page);
  const activatePreference = async (preference: Locator) => {
    if (testInfo.project.name === "chromium-mobile-375") {
      await preference.tap();
      return;
    }
    await preference.focus();
    await expect(preference).toBeFocused();
    await page.keyboard.press("Space");
  };

  await page.goto(`${APP_URL}/settings/appearance`);
  const preference = page.getByRole("checkbox", {
    name: /Task completion confetti on this device/
  });
  await expect(preference).toBeChecked();
  await activatePreference(preference);
  await expect(preference).not.toBeChecked();
  await page.reload();
  await expect(preference).not.toBeChecked();
  const soundPreference = page.getByRole("checkbox", {
    name: /Sound feedback on this device/
  });
  await expect(soundPreference).toBeChecked();
  await activatePreference(soundPreference);
  await expect(soundPreference).not.toBeChecked();
  await page.reload();
  await expect(soundPreference).not.toBeChecked();

  const assistantPrefix = page.getByRole("textbox", { name: "Before each task" });
  const assistantSuffix = page.getByRole("textbox", { name: "After each task" });
  await expect(assistantPrefix).toHaveValue("");
  await expect(assistantSuffix).toHaveValue("");
  await assistantPrefix.fill("Use the product UI guidelines.");
  await assistantSuffix.fill("Ask before changing billing.");
  await page.getByRole("button", { name: "Save assistant copy" }).click();
  await expect(page.getByText("Assistant copy messages saved on this device.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Before each task" })).toHaveValue(
    "Use the product UI guidelines."
  );
  await expect(page.getByRole("textbox", { name: "After each task" })).toHaveValue(
    "Ask before changing billing."
  );
  await page.getByRole("textbox", { name: "Before each task" }).fill("");
  await page.getByRole("textbox", { name: "After each task" }).fill("");
  await page.getByRole("button", { name: "Save assistant copy" }).click();
  await expect(page.getByText("Assistant copy messages cleared on this device.")).toBeVisible();

  await gotoPlanner(page);
  const celebration = page.locator('[data-slot="task-completion-celebration"]');
  await plannerTask(page, "demo-review")
    .getByRole("button", {
      name: "Complete: Review launch notes"
    })
    .click();
  await expect(plannerActionStatus(page)).toContainText("Review launch notes marked complete.");
  await expect(celebration).toHaveCount(0);
  expect(await soundFeedbackOscillatorCount(page)).toBe(0);
});

test("supports the account menu by keyboard and discloses the read-only contract", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);

  const trigger = page.getByRole("button", { name: /Open account menu/ });
  await trigger.focus();
  await trigger.press("Enter");

  const plansItem = page.getByRole("menuitem", { name: "Plans and billing" });
  await expect(plansItem).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();

  await trigger.press("Enter");
  await plansItem.press("Enter");
  const pricing = page.getByRole("dialog", { name: "Keep planning with Uredan" });
  await expect(pricing).toContainText("€9.99");
  await expect(pricing).toContainText("€7.99/week");
  await expect(pricing).toContainText("€407.49 billed once yearly");
  await expect(pricing).toContainText("your tasks stay safe if access becomes read-only");
});

test("keeps New task and the account menu mounted across product routes", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference verifies persistent authenticated header actions."
  );
  await gotoPlanner(page);

  const newTask = page.getByRole("button", { name: "New task" });
  const accountMenu = page.getByRole("button", { name: /Open account menu for/ });
  const newTaskHandle = await newTask.elementHandle();
  const accountMenuHandle = await accountMenu.elementHandle();
  expect(newTaskHandle).not.toBeNull();
  expect(accountMenuHandle).not.toBeNull();

  await page.getByRole("link", { name: "Tasks", exact: true }).click();
  await expect(page).toHaveURL(/\/tasks\/today$/);
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  expect(
    await newTaskHandle!.evaluate(
      (element) =>
        element.isConnected &&
        element === document.querySelector("[data-product-shell-new-task-trigger]")
    )
  ).toBe(true);
  expect(
    await accountMenuHandle!.evaluate(
      (element) =>
        element.isConnected &&
        element === document.querySelector("[data-product-shell-account-trigger]")
    )
  ).toBe(true);

  await newTask.click();
  const tasksQuickAdd = page.getByRole("dialog", { name: "Quick Add" });
  await expect(tasksQuickAdd).toBeVisible();
  await tasksQuickAdd.getByRole("button", { name: "Close Quick Add" }).click();
  await expect(newTask).toBeFocused();

  await accountMenu.click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings\/profile$/);
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Profile", exact: true })).toBeVisible();
  expect(
    await newTaskHandle!.evaluate(
      (element) =>
        element.isConnected &&
        element === document.querySelector("[data-product-shell-new-task-trigger]")
    )
  ).toBe(true);
  expect(
    await accountMenuHandle!.evaluate(
      (element) =>
        element.isConnected &&
        element === document.querySelector("[data-product-shell-account-trigger]")
    )
  ).toBe(true);

  await newTask.click();
  const settingsQuickAdd = page.getByRole("dialog", { name: "Quick Add" });
  await expect(settingsQuickAdd).toBeVisible();
  await settingsQuickAdd.getByRole("button", { name: "Close Quick Add" }).click();
  await expect(newTask).toBeFocused();
});

test("keeps checkout failure visible above the open pricing dialog", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers the dialog notification layer."
  );
  await page.route("**/api/billing/checkout", async (route) => {
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: "Billing service unavailable." })
    });
  });
  await gotoPlanner(page);

  await page.getByRole("button", { name: /Open account menu/ }).click();
  await page.getByRole("menuitem", { name: "Plans and billing" }).click();
  const pricing = page.getByRole("dialog", { name: "Keep planning with Uredan" });
  const weeklyPlan = pricing.getByRole("article").filter({
    has: page.getByRole("heading", { name: "Weekly", exact: true })
  });
  const choosePlan = weeklyPlan.getByRole("button", { name: "Choose plan" });
  const headerBefore = await pricing.locator('[data-slot="dialog-header"]').boundingBox();
  await choosePlan.click();

  const notification = appNotification(page, /Checkout could not be opened/);
  await expect(pricing).toBeVisible();
  await expect(notification).toBeVisible();
  await expect(notification).toHaveCSS("opacity", "1");
  await expect(pricing.locator("[data-sonner-toast]")).toContainText(
    "Checkout could not be opened"
  );
  const headerAfter = await pricing.locator('[data-slot="dialog-header"]').boundingBox();
  expect(headerBefore).not.toBeNull();
  expect(headerAfter).not.toBeNull();
  expect(Math.abs(headerAfter!.y - headerBefore!.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(headerAfter!.height - headerBefore!.height)).toBeLessThanOrEqual(1);
  expect(
    await notification.evaluate((element) => element.closest('[aria-hidden="true"]') === null)
  ).toBe(true);
  await expect(choosePlan).toBeFocused();
  const layers = await page.evaluate(() => ({
    notification: Number.parseInt(
      getComputedStyle(document.querySelector<HTMLElement>("[data-sonner-toaster]")!).zIndex,
      10
    ),
    dialog: Number.parseInt(
      getComputedStyle(document.querySelector<HTMLElement>('[data-slot="dialog-content"]')!).zIndex,
      10
    )
  }));
  expect(layers.notification).toBeGreaterThan(layers.dialog);
  await expectNoAxeViolations(page);

  await page.keyboard.press("Alt+T");
  await expect(pricing.locator("[data-sonner-toaster]")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(notification).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(notification.getByRole("button", { name: "Dismiss notification" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(notification).toBeHidden();
  await expect(choosePlan).toBeFocused();
});
