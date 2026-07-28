import { brandTokens } from "@nunc/brand";
import { expect, test, type Page } from "@playwright/test";

import {
  expectNoDocumentOverflow,
  expectReducedTransition,
  gotoPlanner,
  gotoWebsite,
  plannerTask,
  plannerTaskDate,
  plannerTaskDayPicker,
  plannerTaskDetails,
  plannerTaskInspector,
  runsQualityReferenceChecks
} from "./helpers";

async function stabilizeTimeAdaptiveLogo(page: Page) {
  const logo = page.getByRole("img", { name: "Nunc" });
  await expect(logo).toBeVisible();
  await logo.evaluate((element, stops) => {
    const gradient = element.querySelector("linearGradient");
    if (!gradient) throw new Error("The time-adaptive Nunc gradient is missing.");

    gradient.replaceChildren(
      ...stops.map(({ offset, color }) => {
        const stop = document.createElementNS("http://www.w3.org/2000/svg", "stop");
        stop.setAttribute("offset", String(offset));
        stop.setAttribute("stop-color", color);
        return stop;
      })
    );
  }, brandTokens.gradient.day);
}

test("honors reduced-motion preferences on app overlays and website actions", async ({
  page
}, testInfo) => {
  test.skip(
    !runsQualityReferenceChecks(testInfo),
    "Runs once per browser engine across mobile and desktop references."
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await gotoPlanner(page);

  const accountTrigger = page.getByRole("button", { name: /Open account menu/ });
  await accountTrigger.click();
  await expectReducedTransition(page.locator('[data-slot="dropdown-menu-content"]'));
  await page.keyboard.press("Escape");

  const task = plannerTask(page, "demo-focus");
  await plannerTaskDate(page, "demo-focus", "Shape the day before it shapes you").click();
  await expectReducedTransition(page.locator('[data-slot="popover-content"]'));
  await page.keyboard.press("Escape");

  await plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you").click();
  await expect(plannerTaskInspector(page)).toBeVisible();
  await expectReducedTransition(task.locator('[data-slot="task-card"]'));

  await gotoWebsite(page);
  const primaryAction = page.getByRole("link", { name: /Start free for 3 days/ }).first();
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
  await plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you").click();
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

  const disclosure = page.getByText("What happens when the trial ends?");
  await disclosure.click();
  await expect(
    page.getByText(
      "Your tasks stay visible and safe. Nunc becomes read-only until you subscribe, so nothing is deleted or held hostage."
    )
  ).toBeVisible();
});

test("matches the approved planner, date picker, task details, and website visual baselines", async ({
  page
}, testInfo) => {
  test.skip(
    !runsQualityReferenceChecks(testInfo),
    "Runs once per browser engine across mobile and desktop references."
  );

  await gotoPlanner(page);
  await stabilizeTimeAdaptiveLogo(page);
  await page.evaluate(async () => document.fonts.ready);
  await expect(page).toHaveScreenshot("planner.png");

  await plannerTaskDate(page, "demo-focus", "Shape the day before it shapes you").click();
  await expect(plannerTaskDayPicker(page)).toBeVisible();
  await expect(page).toHaveScreenshot("task-day-picker.png");
  await page.keyboard.press("Escape");

  await plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you").click();
  await expect(plannerTaskInspector(page)).toBeVisible();
  await expect(page).toHaveScreenshot("task-details.png");

  await gotoWebsite(page);
  await page.evaluate(async () => document.fonts.ready);
  await expect(page).toHaveScreenshot("website.png", {
    // Large display glyphs differ slightly between macOS and Linux rasterizers.
    maxDiffPixelRatio: 0.012
  });
});
