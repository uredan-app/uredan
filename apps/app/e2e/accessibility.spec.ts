import { expect, test } from "@playwright/test";

import {
  APP_URL,
  appNotification,
  expectNoAxeViolations,
  gotoPlanner,
  gotoWebsite,
  openPlannerTaskPlanning,
  plannerTaskDayPicker,
  plannerTaskDetails,
  plannerTaskInspector,
  runsQualityReferenceChecks
} from "./helpers";

test.use({ serviceWorkers: "block" });

test("planner, date popover, and modal task details have no WCAG A/AA violations", async ({
  page
}, testInfo) => {
  test.skip(
    !runsQualityReferenceChecks(testInfo),
    "Runs once per browser engine across mobile and desktop references."
  );
  await gotoPlanner(page);
  await expectNoAxeViolations(page);

  const composer = page.locator(
    '[data-slot="task-composer"]:has([data-task-composer="2026-07-27"])'
  );
  await composer
    .getByRole("textbox", { name: "Add task to Monday, July 27, 2026" })
    .fill("Draft task");
  await expect(
    composer.getByRole("button", { name: "Add task to Monday, July 27, 2026" })
  ).toBeVisible();
  await expectNoAxeViolations(page, '[data-slot="task-composer"]');

  await openPlannerTaskPlanning(page, "demo-focus", "Shape the day before it shapes you");
  const dayPicker = plannerTaskDayPicker(page);
  await expect(dayPicker).toBeVisible();
  await expect(dayPicker).not.toHaveAttribute("aria-modal", "true");
  await expect(dayPicker).toHaveCSS("opacity", "1");
  await expectNoAxeViolations(page, '[data-slot="popover-content"]');
  await dayPicker.getByRole("button", { name: /Tomorrow/ }).click();
  const moveNotification = appNotification(page, /Moved Shape the day before it shapes you/);
  await expect(moveNotification).toBeVisible();
  await expect(moveNotification).toHaveCSS("opacity", "1");
  await expectNoAxeViolations(page, 'section[aria-label^="Notifications"]');
  await moveNotification.getByRole("button", { name: "Undo" }).click();
  await expect(moveNotification).toBeHidden();

  await plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you").click();
  const inspector = plannerTaskInspector(page);
  await expect(inspector).toBeVisible();
  await expect(inspector).toHaveAccessibleName("Task details");
  const taskDetailsDialog = page.getByRole("dialog", {
    name: "Task details for Shape the day before it shapes you"
  });
  await expect(taskDetailsDialog).toHaveAttribute("aria-modal", "true");
  await expect(taskDetailsDialog).toHaveCSS("opacity", "1");
  await expectNoAxeViolations(page);
});

test("appearance settings have no WCAG A/AA violations", async ({ page }, testInfo) => {
  test.skip(
    !runsQualityReferenceChecks(testInfo),
    "Runs once per browser engine across mobile and desktop references."
  );

  await page.goto(`${APP_URL}/settings`);
  await page.getByRole("heading", { level: 2, name: "Appearance" }).waitFor();
  await expect(page.getByRole("complementary", { name: "Alpha notice" })).toBeVisible();
  await expectNoAxeViolations(page);
});

test("website home and expanded FAQ have no WCAG A/AA axe violations", async ({
  page
}, testInfo) => {
  test.skip(
    !runsQualityReferenceChecks(testInfo),
    "Runs once per browser engine across mobile and desktop references."
  );
  await gotoWebsite(page);
  await page.getByText("What happens when alpha ends?").click();
  await expectNoAxeViolations(page);
});
