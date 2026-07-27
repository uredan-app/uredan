import { test } from "@playwright/test";

import {
  expectNoAxeViolations,
  gotoPlanner,
  gotoWebsite,
  runsQualityReferenceChecks
} from "./helpers";

test("planner and task editor have no WCAG A/AA axe violations", async ({ page }, testInfo) => {
  test.skip(
    !runsQualityReferenceChecks(testInfo),
    "Runs once per browser engine across mobile and desktop references."
  );
  await gotoPlanner(page);
  await expectNoAxeViolations(page);

  await page
    .locator('[data-task-id="demo-focus"]')
    .getByRole("button", { name: /^Shape the day before it shapes you/ })
    .click();
  await expectNoAxeViolations(page, '[data-slot="dialog-content"]');
});

test("website home and expanded FAQ have no WCAG A/AA axe violations", async ({
  page
}, testInfo) => {
  test.skip(
    !runsQualityReferenceChecks(testInfo),
    "Runs once per browser engine across mobile and desktop references."
  );
  await gotoWebsite(page);
  await page.getByText("What happens when the trial ends?").click();
  await expectNoAxeViolations(page);
});
