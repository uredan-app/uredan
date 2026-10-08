import { expect, test, type Locator, type Page } from "@playwright/test";

import {
  APP_URL,
  appNotification,
  expectNoAxeViolations,
  expectNoDocumentOverflow,
  gotoPlanner,
  isCompactLayout,
  openBraindumpOnCompactLayout,
  plannerActionStatus,
  plannerComposer,
  plannerDragStatus,
  plannerTask,
  plannerTaskInspector,
  runsInteractionChecks
} from "../helpers";
import { nonInteractiveTaskCardPoint, waitForStableDragGeometry } from "./helpers";

test.use({ serviceWorkers: "block" });

function dayPlanButton(page: Page, date = "Monday, July 27, 2026"): Locator {
  return page.getByRole("button", { name: `Plan ${date}`, exact: true });
}

function daySortButton(page: Page, date = "Monday, July 27, 2026"): Locator {
  return page.getByRole("button", { name: `Sort tasks for ${date}`, exact: true });
}

async function activateTimelineDropSlot(page: Page, target: Locator): Promise<void> {
  await waitForStableDragGeometry(target);
  let movement = 0;
  await expect
    .poll(async () => {
      const targetBox = await target.boundingBox();
      expect(targetBox).not.toBeNull();
      // Keep moving inside the exact slot: the drag adapter ignores collision
      // updates at unchanged coordinates after its scheduled layout read.
      const horizontalOffset = movement++ % 2 === 0 ? -1 : 1;
      await page.mouse.move(
        targetBox!.x + targetBox!.width / 2 + horizontalOffset,
        targetBox!.y + targetBox!.height / 2,
        { steps: 4 }
      );
      return target.getAttribute("data-drop-target");
    })
    .toBe("true");
}

async function schedulePlanTaskAt(page: Page, taskId: string, minutes: number): Promise<void> {
  const planList = page.locator("[data-day-plan-task-list]");
  const task = planList.locator(`[data-task-id="${taskId}"]`);
  const start = await nonInteractiveTaskCardPoint(page, task);
  const target = page.locator(`[data-timeline-drop-slot="2026-07-27:${minutes}"]`);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y + 8, { steps: 3 });
  await expect(task).toHaveAttribute("data-task-dragging", "true");
  await activateTimelineDropSlot(page, target);
  await page.mouse.up();
}

test("plans a day from its contextual header with full-height cards, movement, resize, and reset", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await page.clock.install({ time: new Date("2026-07-27T10:02:00.000Z") });
  await page.context().addCookies([{ name: "uredan_visual_theme", value: "ocean", url: APP_URL }]);
  await gotoPlanner(page);

  const planButton = dayPlanButton(page);
  await expect(planButton).toBeVisible();
  if (!isCompactLayout(page)) {
    await expect(dayPlanButton(page, "Tuesday, July 28, 2026")).toBeVisible();
  }
  await expect(
    page.locator("header").first().getByRole("button", { name: "Plan", exact: true })
  ).toHaveCount(0);
  await planButton.click();
  const timeline = page.getByLabel("24-hour day plan");
  const done = page.getByRole("button", { name: "Done", exact: true });
  await expect(timeline).toBeVisible();
  await expect(done).toBeFocused();
  await expect(page.getByRole("heading", { name: "Today timeline" })).toBeVisible();
  await expect(
    page.locator("[data-timeline-card-header]").getByText("July 27", { exact: true })
  ).toBeVisible();
  await expect(
    page.locator("[data-timeline-card-header] [data-timeline-header-icon]")
  ).toBeVisible();
  await expect(page.locator('[data-day-plan-task-list] [data-slot="task-card"]')).toHaveCount(2);
  await expect(
    page
      .locator('[data-day-plan-task-list] [data-task-id="demo-focus"]')
      .getByRole("button", { name: /Priority for Shape the day before it shapes you/ })
  ).toBeVisible();
  await expect(page.getByText("09:00–17:00", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Flexible tasks follow list order. Move one to schedule its time.")
  ).toHaveCount(0);
  if (!isCompactLayout(page)) {
    const planSurface = page.locator('[data-day-timeline-variant="full"]');
    const surfaceBox = await planSurface.boundingBox();
    expect(surfaceBox).not.toBeNull();
    expect(surfaceBox!.y + surfaceBox!.height).toBeGreaterThanOrEqual(
      page.viewportSize()!.height - 20
    );
  }
  await expectNoDocumentOverflow(page);

  const block = timeline.getByRole("button", {
    name: /Shape the day before it shapes you, automatic at 10:05/
  });
  await expect(block).toBeVisible();
  await expect(block).not.toHaveAttribute("data-timeline-fixed");
  await expect(block).toHaveAccessibleName(/High priority/);
  await expect(block.locator("[data-timeline-task-metadata]")).toContainText("High");
  await block.click();
  const taskDetails = plannerTaskInspector(page);
  await expect(taskDetails).toBeVisible();
  await expect(page.locator('[data-day-timeline-variant="full"]')).toBeVisible();
  await expect(page.locator('[data-slot="dialog-overlay"]')).toBeVisible();
  if (!isCompactLayout(page)) {
    await expect(page.getByRole("complementary", { name: "Braindump" })).toBeVisible();
  }
  await taskDetails.getByRole("button", { name: isCompactLayout(page) ? "Back" : "Close" }).click();
  await expect(taskDetails).toBeHidden();
  await expect(block).toBeFocused();
  await block.focus();
  await page.keyboard.press("ArrowUp");
  const fixedBlock = timeline.getByRole("button", {
    name: /Shape the day before it shapes you, scheduled at 10:00/
  });
  await expect(fixedBlock).toBeFocused();
  await expect(fixedBlock).toHaveAttribute("data-timeline-fixed", "true");
  await expect(fixedBlock).toHaveAttribute("data-timeline-tone", "theme");
  const fixedStart = fixedBlock.locator('[data-timeline-start-time="10:00"]');
  await expect(fixedStart).toHaveAttribute("data-state", "past");
  await expect(fixedStart).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  const warningColor = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.className = "text-warning-foreground";
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  await expect(fixedStart).toHaveCSS("color", warningColor);
  const automaticBlock = timeline.getByRole("button", {
    name: /Review launch notes, automatic/
  });
  expect(
    await fixedBlock.evaluate((element) => getComputedStyle(element).backgroundColor)
  ).not.toBe(await automaticBlock.evaluate((element) => getComputedStyle(element).backgroundColor));
  await expect(
    page.locator('[data-day-plan-task-list] [data-task-card-start-time="10:00"]')
  ).toBeVisible();
  await expect(plannerActionStatus(page)).toContainText(
    "Shape the day before it shapes you moved to 10:00."
  );

  await done.click();
  await expect(planButton).toBeFocused();
  const plannerCard = plannerTask(page, "demo-focus", "2026-07-27");
  const cardStart = plannerCard.locator('[data-task-card-start-time="10:00"]');
  const cardTitle = plannerCard.locator('[data-slot="task-card-title"]');
  await expect(cardStart).toBeVisible();
  await expect(cardStart).toHaveAttribute("data-state", "past");
  await expect(cardStart).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(cardStart).toHaveCSS("color", warningColor);
  expect((await cardStart.boundingBox())!.y).toBeLessThan((await cardTitle.boundingBox())!.y);
  await expect(
    plannerCard.locator('[data-task-card-optional-control="duration"][data-assigned="true"]')
  ).toBeVisible();
  const scheduledTime = plannerCard.getByRole("button", {
    name: "Scheduled time for Shape the day before it shapes you: 10:00"
  });
  const duration = plannerCard.getByRole("button", {
    name: "Planned time for Shape the day before it shapes you: 45 minutes"
  });
  const timeSeparator = plannerCard.locator('[data-slot="task-card-time-separator"]');
  await expect(timeSeparator).toHaveText("·");
  expect((await scheduledTime.boundingBox())!.x).toBeLessThan(
    (await timeSeparator.boundingBox())!.x
  );
  expect((await timeSeparator.boundingBox())!.x).toBeLessThan((await duration.boundingBox())!.x);
  await expect(duration.locator("svg")).toHaveCount(0);
  await scheduledTime.click();
  const scheduledTimeEditor = page.getByRole("dialog", { name: "Scheduled time" });
  await scheduledTimeEditor.getByLabel("Time").fill("10:15");
  await scheduledTimeEditor.getByRole("button", { name: "Save" }).click();
  await expect(
    plannerCard.getByRole("button", {
      name: "Scheduled time for Shape the day before it shapes you: 10:15"
    })
  ).toBeVisible();
  await duration.click();
  await expect(page.getByRole("dialog", { name: "Planned time" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(duration).toBeFocused();

  await dayPlanButton(page).click();

  const resize = timeline.getByRole("button", {
    name: /Resize Shape the day before it shapes you/
  });
  await resize.focus();
  await page.keyboard.press("ArrowDown");
  await expect(plannerActionStatus(page)).toContainText(
    "Shape the day before it shapes you resized to 50 minutes."
  );

  await page
    .getByRole("button", {
      name: "Return Shape the day before it shapes you to automatic placement"
    })
    .click();
  await expect(
    timeline.getByRole("button", {
      name: /Shape the day before it shapes you, automatic at 10:05/
    })
  ).toBeVisible();
  await expect(plannerActionStatus(page)).toContainText(
    "Shape the day before it shapes you removed from the timeline."
  );
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dayPlanButton(page)).toBeFocused();
  await expectNoAxeViolations(page, "main");
});

test("reorders full Plan task cards and drops one onto a snapped scheduled start", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers direct list-to-timeline planning."
  );
  await page.clock.install({ time: new Date("2026-07-27T10:02:00.000Z") });
  await gotoPlanner(page);
  await dayPlanButton(page).click();

  const planList = page.locator("[data-day-plan-task-list]");
  await expect(
    page.getByText("Calendar events could not be loaded. Your tasks are unaffected.", {
      exact: true
    })
  ).toBeVisible();
  const taskRows = planList.locator('[data-task-id]:not([aria-hidden="true"])');
  await expect(taskRows).toHaveCount(2);
  await expect(taskRows.nth(0)).toHaveAttribute("data-task-id", "demo-focus");
  await expect(taskRows.nth(1)).toHaveAttribute("data-task-id", "demo-review");

  const firstTask = planList.locator('[data-task-id="demo-focus"]');
  const moveControl = firstTask.locator("[data-task-keyboard-move-control]");
  await moveControl.focus();
  await moveControl.press("Space");
  await expect(plannerDragStatus(page)).toHaveText(
    /^(?:Picked up )?Shape the day before it shapes you(?:\.|, Monday, July 27, 2026, position 1 of 2\.)$/
  );
  await page.keyboard.press("ArrowDown");
  await expect(plannerDragStatus(page)).toHaveText(
    /Shape the day before it shapes you, Monday, July 27, 2026, position 2 of 2\./
  );
  await page.keyboard.press("Space");
  await expect(taskRows.nth(0)).toHaveAttribute("data-task-id", "demo-review");
  await expect(taskRows.nth(1)).toHaveAttribute("data-task-id", "demo-focus");
  await expect(plannerActionStatus(page)).toHaveText(
    /Moved Shape the day before it shapes you.*Monday, July 27, 2026/
  );
  await expect(planList.locator('[data-task-id="demo-focus"]')).not.toHaveAttribute(
    "data-task-dropping",
    "true"
  );

  const taskToSchedule = planList.locator('[data-task-id="demo-review"]');
  const scheduleStart = await nonInteractiveTaskCardPoint(page, taskToSchedule);
  const target = page.locator('[data-timeline-drop-slot="2026-07-27:690"]');
  await page.mouse.move(scheduleStart.x, scheduleStart.y);
  await page.mouse.down();
  await page.mouse.move(scheduleStart.x + 12, scheduleStart.y + 8, { steps: 3 });
  await expect(taskToSchedule).toHaveAttribute("data-task-dragging", "true");
  await activateTimelineDropSlot(page, target);
  await expect(target).toHaveAttribute("data-drop-target", "true");
  await expect(plannerDragStatus(page)).toHaveText("Review launch notes, schedule at 11:30.");
  await page.mouse.up();

  await expect(plannerActionStatus(page)).toHaveText("Review launch notes moved to 11:30.");
  await expect(
    page
      .getByRole("region", { name: "24-hour day plan" })
      .getByRole("button", { name: /Review launch notes, scheduled at 11:30/ })
  ).toBeVisible();
  await expect(
    planList.locator('[data-task-id="demo-review"] [data-task-card-start-time="11:30"]')
  ).toBeVisible();
  await expectNoAxeViolations(page, "main");
});

test("creates a scheduled task by dragging empty Timeline space", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "Empty-space create is a fine-pointer Timeline shortcut."
  );
  await page.clock.install({ time: new Date("2026-07-27T10:02:00.000Z") });
  await gotoPlanner(page);
  await dayPlanButton(page).click();
  const timeline = page.getByRole("region", { name: "24-hour day plan" });
  await expect(timeline).toBeVisible();

  const startSlot = page.locator('[data-timeline-drop-slot="2026-07-27:840"]');
  await startSlot.scrollIntoViewIfNeeded();
  const canvasBox = await page.locator("[data-timeline-canvas]").boundingBox();
  expect(canvasBox).not.toBeNull();
  const hourHeight = canvasBox!.height / 24;
  const pointerX = canvasBox!.x + Math.min(48, Math.max(8, canvasBox!.width / 2));
  const yFor = (minutes: number) => canvasBox!.y + (minutes / 60) * hourHeight;

  await page.mouse.move(pointerX, yFor(840));
  await page.mouse.down();
  await page.mouse.move(pointerX, yFor(900), { steps: 12 });
  await expect(page.locator("[data-timeline-create-preview]")).toBeVisible();
  await page.mouse.up();

  const title = page.getByLabel("New task title");
  await expect(title).toBeFocused();
  await title.fill("Deep work block");
  await page.keyboard.press("Enter");

  await expect(
    timeline.getByRole("button", { name: /Deep work block, scheduled at 14:00/ })
  ).toBeVisible();
  await expect(
    page.locator("[data-day-plan-task-list]").getByText("Deep work block", { exact: true })
  ).toBeVisible();
  await expect(plannerActionStatus(page)).toContainText("Created Deep work block");
  await expect(
    page.locator('[data-day-plan-task-list] [data-task-card-start-time="14:00"]')
  ).toBeVisible();
});

test("reorders completed Plan cards and restacks their Timeline times", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers completed Plan rail order and Timeline follow-through."
  );
  await page.clock.install({ time: new Date("2026-07-27T10:02:00.000Z") });
  await gotoPlanner(page);
  await dayPlanButton(page).click();
  const timeline = page.getByLabel("24-hour day plan");
  await expect(timeline).toBeVisible();

  const focusBlock = timeline.getByRole("button", {
    name: /Shape the day before it shapes you, automatic/
  });
  await focusBlock.focus();
  await page.keyboard.press("ArrowUp");
  await expect(
    timeline.getByRole("button", {
      name: /Shape the day before it shapes you, scheduled at 10:00/
    })
  ).toBeVisible();

  const reviewBlock = timeline.getByRole("button", {
    name: /Review launch notes, automatic/
  });
  await reviewBlock.focus();
  await page.keyboard.press("ArrowUp");
  await expect(
    timeline.getByRole("button", { name: /Review launch notes, scheduled at/ })
  ).toBeVisible();

  const planList = page.locator("[data-day-plan-task-list]");
  await planList
    .locator('[data-task-id="demo-focus"]')
    .getByRole("button", { name: "Complete: Shape the day before it shapes you" })
    .click();
  await planList
    .locator('[data-task-id="demo-review"]')
    .getByRole("button", { name: "Complete: Review launch notes" })
    .click();
  await expect(
    planList
      .locator('[data-task-id="demo-review"]')
      .getByRole("button", { name: "Reopen: Review launch notes" })
  ).toBeVisible();

  const taskRows = planList.locator('[data-task-id]:not([aria-hidden="true"])');
  await expect(taskRows.nth(0)).toHaveAttribute("data-task-id", "demo-focus");
  await expect(taskRows.nth(1)).toHaveAttribute("data-task-id", "demo-review");

  const laterTask = planList.locator('[data-task-id="demo-review"]');
  const moveControl = laterTask.locator("[data-task-keyboard-move-control]");
  await moveControl.focus();
  await moveControl.press("Space");
  await expect(plannerDragStatus(page)).toHaveText(
    /^(?:Picked up )?Review launch notes(?:\.|, Monday, July 27, 2026, position 2 of 2\.)$/
  );
  await page.keyboard.press("ArrowUp");
  await expect(plannerDragStatus(page)).toHaveText(
    /Review launch notes, Monday, July 27, 2026, position 1 of 2\./
  );
  await page.keyboard.press("Space");
  await expect(plannerActionStatus(page)).toHaveText(
    /Moved Review launch notes.*Monday, July 27, 2026/
  );

  await expect(taskRows.nth(0)).toHaveAttribute("data-task-id", "demo-review");
  await expect(taskRows.nth(1)).toHaveAttribute("data-task-id", "demo-focus");
  await expect(
    page.getByRole("button", { name: /Review launch notes, completed, scheduled at 10:00/ })
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: /Shape the day before it shapes you, completed, scheduled at 10:25/
    })
  ).toBeVisible();
  await expect(
    planList.locator('[data-task-id="demo-review"] [data-task-card-start-time="10:00"]')
  ).toBeVisible();
  await expect(
    planList.locator('[data-task-id="demo-focus"] [data-task-card-start-time="10:25"]')
  ).toBeVisible();
});

test("keeps scheduled task cards in chronological order", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers scheduled-time ordering and the ordinary day rail."
  );
  await page.clock.install({ time: new Date("2026-07-27T10:02:00.000Z") });
  await gotoPlanner(page);
  await dayPlanButton(page).click();

  await schedulePlanTaskAt(page, "demo-focus", 780);
  await expect(
    page.getByRole("button", { name: /Shape the day before it shapes you, scheduled at 13:00/ })
  ).toBeVisible();
  const reviewBlock = page.getByRole("button", { name: /Review launch notes, automatic at 13:45/ });
  await reviewBlock.focus();
  await page.keyboard.press("ArrowUp");
  await expect(
    page.getByRole("button", { name: /Review launch notes, scheduled at 13:40/ })
  ).toBeFocused();

  const reviewCard = page
    .locator("[data-day-plan-task-list]")
    .locator('[data-task-id="demo-review"]');
  await reviewCard
    .getByRole("button", { name: "Scheduled time for Review launch notes: 13:40" })
    .click();
  const scheduledTimeEditor = page.getByRole("dialog", { name: "Scheduled time" });
  await scheduledTimeEditor.getByLabel("Time").fill("11:00");
  await scheduledTimeEditor.getByRole("button", { name: "Save" }).click();

  const planTasks = page
    .locator("[data-day-plan-task-list]")
    .locator('[data-task-id]:not([aria-hidden="true"])');
  await expect(planTasks.nth(0)).toHaveAttribute("data-task-id", "demo-review");
  await expect(planTasks.nth(1)).toHaveAttribute("data-task-id", "demo-focus");

  await page.getByRole("button", { name: "Done", exact: true }).click();
  const dayTasks = page.locator(
    '[data-task-group="2026-07-27"] [data-task-id]:not([aria-hidden="true"])'
  );
  await expect(dayTasks.nth(0)).toHaveAttribute("data-task-id", "demo-review");
  await expect(dayTasks.nth(1)).toHaveAttribute("data-task-id", "demo-focus");
});

test("steps the expanded Plan timeline by day from the header chevrons", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await page.clock.install({ time: new Date("2026-07-27T10:02:00.000Z") });
  await gotoPlanner(page);

  // The multi-day rail keeps its week step.
  await expect(page.getByRole("button", { name: "Go to previous week" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Go to next day" })).toHaveCount(0);

  await dayPlanButton(page).click();
  await expect(page.getByRole("heading", { name: "Today timeline" })).toBeVisible();
  const nextDay = page.getByRole("button", { name: "Go to next day" });
  await expect(nextDay).toHaveAttribute("title", "Go to next day");
  await expect(page.getByRole("button", { name: "Go to next week" })).toHaveCount(0);

  await nextDay.click();
  await expect(page.getByRole("heading", { name: "Tomorrow timeline" })).toBeVisible();
  await expect(
    page.locator("[data-timeline-card-header]").getByText("July 28", { exact: true })
  ).toBeVisible();
  await expect(plannerActionStatus(page)).toContainText("Showing Tuesday, July 28, 2026.");

  await page.getByRole("button", { name: "Go to previous day" }).click();
  await expect(page.getByRole("heading", { name: "Today timeline" })).toBeVisible();
  await expect(
    page.locator("[data-timeline-card-header]").getByText("July 27", { exact: true })
  ).toBeVisible();

  // Leaving the one-day surface restores the week step.
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("button", { name: "Go to previous week" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Go to previous day" })).toHaveCount(0);
});

test("toggles the selected-day timeline beside the desktop planner and preserves focus", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "The docked inspector is a desktop interaction."
  );
  await page.clock.install({ time: new Date("2026-07-27T10:02:00.000Z") });
  await gotoPlanner(page);

  const toggle = page.getByRole("button", { name: "Timeline", exact: true });
  const plannerScroller = page.locator("[data-planner-scroll-container]");
  const scrollerWidthBefore = (await plannerScroller.boundingBox())!.width;
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toHaveAttribute("title", "Timeline");
  await expect(toggle.locator("svg.lucide-calendar-clock")).toBeVisible();
  await expect(toggle.locator("svg.lucide-panel-right")).toHaveCount(0);
  await expect(toggle).toHaveText("");
  await expect(toggle).toHaveCSS("border-top-width", "0px");

  await toggle.click();
  const panel = page.getByRole("complementary", { name: /Timeline for/ });
  await expect(panel).toBeVisible();
  await expect(panel).toHaveAttribute("aria-label", "Timeline for Monday, July 27, 2026");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("region", { name: "Weekly planner" })).toBeVisible();
  await expect(panel.getByRole("region", { name: "24-hour day plan" })).toBeVisible();
  await expect(panel.locator("[data-timeline-panel-icon]")).toBeVisible();
  const expand = panel.getByRole("button", {
    name: "Expand Monday, July 27, 2026 to Plan view"
  });
  const collapse = panel.getByRole("button", { name: "Collapse Timeline" });
  await expect(expand.locator("[data-timeline-panel-expand-icon]")).toBeVisible();
  expect(
    await expand.evaluate((button) => button.nextElementSibling?.getAttribute("aria-label"))
  ).toBe("Collapse Timeline");
  await expect(collapse.locator("[data-side-panel-collapse-icon='right']")).toBeVisible();
  await expect(panel).toHaveAttribute("data-slot", "side-panel");
  await expect(panel).toHaveAttribute("data-side", "right");
  await expect(panel).toHaveCSS("position", "absolute");
  await expect(panel).toHaveCSS("z-index", "30");
  await expect(panel).toHaveCSS("background-color", /(rgba?|oklab)\(/);
  await expect(panel).toHaveCSS("animation-duration", "0.2s");
  await expect(panel).toHaveCSS("border-top-width", "1px");
  expect(await panel.evaluate((element) => getComputedStyle(element).boxShadow)).not.toBe("none");
  await expect(panel.locator("[data-timeline-surface]")).toHaveCSS("border-top-width", "0px");
  expect(
    await panel
      .getByRole("heading", { name: "Today timeline" })
      .evaluate((heading) =>
        heading
          .closest("[data-timeline-panel-surface]")
          ?.hasAttribute("data-timeline-panel-surface")
      )
  ).toBe(true);
  expect(
    await panel
      .getByRole("region", { name: "24-hour day plan" })
      .evaluate((region) =>
        region.closest("[data-timeline-panel-surface]")?.hasAttribute("data-timeline-panel-surface")
      )
  ).toBe(true);
  expect((await plannerScroller.boundingBox())!.width).toBe(scrollerWidthBefore);
  const [panelBox, scrollerBox] = await Promise.all([
    panel.boundingBox(),
    plannerScroller.boundingBox()
  ]);
  expect(panelBox).not.toBeNull();
  expect(scrollerBox).not.toBeNull();
  expect(panelBox!.x).toBeGreaterThan(scrollerBox!.x);
  expect(panelBox!.x + panelBox!.width).toBeLessThanOrEqual(
    scrollerBox!.x + scrollerBox!.width + 1
  );

  const timelineTask = panel.getByRole("button", {
    name: /Shape the day before it shapes you, automatic at 10:05/
  });
  await timelineTask.click();
  const inspector = page.getByRole("dialog", {
    name: "Task details for Shape the day before it shapes you"
  });
  await expect(inspector).toBeVisible();
  await inspector.getByRole("button", { name: "Close" }).click();
  await expect(timelineTask).toBeFocused();

  await expectNoAxeViolations(page, "main");
  const mondayScrollLeft = await plannerScroller.evaluate((scroller) => scroller.scrollLeft);

  const scrollToTuesday = await page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>("[data-planner-scroll-container]")!;
    const leftRail = scroller.querySelector<HTMLElement>("[data-planner-left-rail]");
    const tuesday = scroller.querySelector<HTMLElement>('[data-task-group="2026-07-28"]')!;
    const anchorLeft = leftRail
      ? leftRail.getBoundingClientRect().right + 12
      : scroller.getBoundingClientRect().left;
    return tuesday.getBoundingClientRect().left - (anchorLeft + 72) + 8;
  });
  await plannerScroller.evaluate((scroller, delta) => {
    scroller.scrollLeft += Number(delta);
  }, scrollToTuesday);
  await expect(panel).toHaveAttribute("aria-label", "Timeline for Tuesday, July 28, 2026");
  await expect(panel.getByRole("heading", { name: "Tomorrow timeline" })).toBeVisible();
  await expect(panel.getByText("Take a screen-free walk", { exact: true })).toBeVisible();

  await plannerScroller.evaluate((scroller, scrollLeft) => {
    scroller.scrollLeft = Number(scrollLeft);
  }, mondayScrollLeft);
  await expect(panel).toHaveAttribute("aria-label", "Timeline for Monday, July 27, 2026");
  await expect(panel.getByRole("heading", { name: "Today timeline" })).toBeVisible();

  const timelineCanvas = panel.locator("[data-timeline-canvas]");
  const zoomControls = panel.locator("[data-timeline-zoom-controls]");
  await expect(zoomControls).toHaveCSS("border-top-width", "0px");
  await expect(zoomControls).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(zoomControls).toHaveCSS("box-shadow", "none");
  const heightBefore = (await timelineCanvas.boundingBox())!.height;
  const zoomOut = panel.getByRole("button", { name: "Zoom out timeline" });
  await zoomOut.click();
  await expect(panel.getByLabel("Timeline zoom 0.75 times")).toHaveText("0.75×");
  expect((await timelineCanvas.boundingBox())!.height).toBeLessThan(heightBefore);

  // The smallest scale fits the whole day in the panel instead of a fixed pixels-per-hour value.
  while (await zoomOut.isEnabled()) await zoomOut.click();
  await expect(panel.getByLabel("Timeline zoom minimum, whole day visible")).toHaveText("min");
  const timelineViewport = panel.getByRole("region", { name: "24-hour day plan" });
  const viewportHeight = (await timelineViewport.boundingBox())!.height;
  expect((await timelineCanvas.boundingBox())!.height).toBeLessThanOrEqual(viewportHeight);
  expect(
    await timelineViewport.evaluate((element) => element.scrollHeight - element.clientHeight)
  ).toBeLessThanOrEqual(1);
  await panel.getByRole("button", { name: "Zoom in timeline" }).click();
  await expect(panel.getByLabel("Timeline zoom minimum, whole day visible")).toHaveCount(0);

  await collapse.click();
  await expect(panel).toHaveCount(0);
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expectNoDocumentOverflow(page);

  await toggle.click();
  await expand.click();
  await expect(page.getByRole("complementary", { name: /Timeline for/ })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "24-hour day plan" })).toBeVisible();
  const done = page.getByRole("button", { name: "Done", exact: true });
  await expect(done).toBeFocused();
  await done.click();
  await expect(dayPlanButton(page)).toBeFocused();
});

test("keeps Braindump beside the expanded Plan view and plans a thought into the day", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers the Plan view left rail."
  );
  await page.clock.install({ time: new Date("2026-07-27T10:02:00.000Z") });
  await gotoPlanner(page);
  await dayPlanButton(page).click();

  const braindump = page.getByRole("complementary", { name: "Braindump" });
  const planSurface = page.locator('[data-day-timeline-variant="full"]');
  await expect(planSurface).toBeVisible();
  await expect(braindump).toBeVisible();
  const braindumpBox = await braindump.boundingBox();
  const planBox = await planSurface.boundingBox();
  expect(braindumpBox).not.toBeNull();
  expect(planBox).not.toBeNull();
  expect(braindumpBox!.x + braindumpBox!.width).toBeLessThanOrEqual(planBox!.x);
  await expectNoDocumentOverflow(page);

  const source = plannerTask(page, "demo-book", "braindump");
  const dayPlanList = page.locator("[data-day-plan-task-list]");
  const dayPlanBox = await dayPlanList.boundingBox();
  expect(dayPlanBox).not.toBeNull();
  const start = await nonInteractiveTaskCardPoint(page, source);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y + 8, { steps: 3 });
  await page.mouse.move(
    dayPlanBox!.x + dayPlanBox!.width * 0.5,
    dayPlanBox!.y + Math.min(dayPlanBox!.height - 24, 320),
    { steps: 16 }
  );
  await expect(plannerDragStatus(page)).toHaveText(
    /^Book the dentist appointment, Monday, July 27, 2026, position [123] of 3\.$/
  );
  await page.mouse.up();

  await expect(plannerActionStatus(page)).toHaveText(
    "Moved Book the dentist appointment to Monday, July 27, 2026."
  );
  await expect(dayPlanList.locator('[data-task-id="demo-book"]')).toBeVisible();
  await expect(plannerTask(page, "demo-book", "braindump")).toHaveCount(0);

  await page.getByRole("button", { name: "Hide Braindump" }).click();
  await expect(page.getByRole("complementary", { name: "Braindump" })).toHaveCount(0);
  await expect(planSurface).toBeVisible();
  const restore = page.getByRole("button", { name: "Show Braindump" });
  await expect(restore).toHaveAttribute("aria-expanded", "false");
  await restore.click();
  await expect(page.getByRole("complementary", { name: "Braindump" })).toBeVisible();
  await expectNoDocumentOverflow(page);
});

test("schedules a Braindump thought dropped straight onto the Plan timeline", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers dropping across lists onto the timeline."
  );
  await page.clock.install({ time: new Date("2026-07-27T10:02:00.000Z") });
  await gotoPlanner(page);
  await dayPlanButton(page).click();

  const source = plannerTask(page, "demo-book", "braindump");
  await expect(source).toBeVisible();
  const start = await nonInteractiveTaskCardPoint(page, source);
  const target = page.locator('[data-timeline-drop-slot="2026-07-27:750"]');
  const targetBox = await target.boundingBox();
  expect(targetBox).not.toBeNull();

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y + 8, { steps: 3 });
  await page.mouse.move(targetBox!.x + targetBox!.width / 2, targetBox!.y + targetBox!.height / 2, {
    steps: 16
  });
  await expect(target).toHaveAttribute("data-drop-target", "true");
  await expect(plannerDragStatus(page)).toHaveText(
    "Book the dentist appointment, schedule at 12:30."
  );
  await page.mouse.up();

  await expect(plannerActionStatus(page)).toHaveText(
    "Moved Book the dentist appointment to Monday, July 27, 2026 at 12:30."
  );
  await expect(
    page
      .getByRole("region", { name: "24-hour day plan" })
      .getByRole("button", { name: /Book the dentist appointment, scheduled at 12:30/ })
  ).toBeVisible();
  await expect(
    page.locator(
      '[data-day-plan-task-list] [data-task-id="demo-book"] [data-task-card-start-time="12:30"]'
    )
  ).toBeVisible();
  await expect(plannerTask(page, "demo-book", "braindump")).toHaveCount(0);
});

test("reaches Braindump from mobile navigation while the Plan view is open", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-mobile-375",
    "One compact reference covers the mobile Plan destinations."
  );
  await gotoPlanner(page);
  await dayPlanButton(page).click();

  const timeline = page.getByRole("region", { name: "24-hour day plan" });
  const braindump = page.getByRole("complementary", { name: "Braindump" });
  const mobileNavigation = page.getByRole("navigation", { name: "Mobile navigation" });
  await expect(timeline).toBeVisible();
  await expect(braindump).toBeHidden();

  await mobileNavigation.getByRole("button", { name: "Braindump" }).click();
  await expect(braindump).toBeVisible();
  await expect(timeline).toHaveCount(0);
  await expect(
    plannerComposer(page, "braindump").getByRole("textbox", { name: "Add task to Braindump" })
  ).toBeVisible();
  await expectNoDocumentOverflow(page);

  await mobileNavigation.getByRole("button", { name: "Planner" }).click();
  await expect(timeline).toBeVisible();
  await expect(braindump).toBeHidden();
});

test("removes desktop side-panel entrance motion when reduced motion is requested", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers the shared side-panel motion preference."
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await gotoPlanner(page);

  await expect(page.getByRole("complementary", { name: "Braindump" })).toHaveCSS(
    "animation-duration",
    "0s"
  );
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await expect(page.getByRole("complementary", { name: /Timeline for/ })).toHaveCSS(
    "animation-duration",
    "0s"
  );
});

test("keeps the timeline inspector desktop-only while retaining zoom in mobile Plan", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-mobile-375",
    "One compact reference covers the mobile entry point."
  );
  await gotoPlanner(page);

  await expect(page.getByRole("button", { name: "Timeline", exact: true })).toHaveCount(0);
  await dayPlanButton(page).click();
  const timeline = page.getByRole("region", { name: "24-hour day plan" });
  await expect(timeline).toBeVisible();
  await expect(page.getByRole("button", { name: "Zoom in timeline" })).toBeVisible();
  await expectNoDocumentOverflow(page);
});

test("keeps mobile Sort and Plan beside Add only for a selected day", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-mobile-375",
    "One compact pointer reference covers contextual mobile action placement."
  );
  await gotoPlanner(page, { failMutations: true });

  const actions = page.locator("[data-mobile-planner-actions]");
  const add = actions.getByRole("button", { name: "Create a task" });
  const sort = daySortButton(page);
  const plan = dayPlanButton(page);
  const hiddenDayHeader = page.locator(
    '[data-task-group="2026-07-27"] [data-slot="day-column-header"]'
  );
  await expect(sort).toBeVisible();
  await expect(plan).toBeVisible();
  await expect(add).toBeVisible();
  const [sortBox, planBox, addBox] = await Promise.all([
    sort.boundingBox(),
    plan.boundingBox(),
    add.boundingBox()
  ]);
  expect(sortBox).not.toBeNull();
  expect(planBox).not.toBeNull();
  expect(addBox).not.toBeNull();
  expect(sortBox!.x + sortBox!.width).toBeLessThanOrEqual(planBox!.x);
  expect(planBox!.x + planBox!.width).toBeLessThanOrEqual(addBox!.x);
  expect(planBox!.width).toBeLessThan(addBox!.width);
  expect(
    Math.abs(sortBox!.y + sortBox!.height / 2 - (addBox!.y + addBox!.height / 2))
  ).toBeLessThan(1);
  expect(
    Math.abs(planBox!.y + planBox!.height / 2 - (addBox!.y + addBox!.height / 2))
  ).toBeLessThan(1);
  await expect(hiddenDayHeader).toBeHidden();
  await sort.click();
  await expect(
    page.getByRole("menu", { name: "Sort tasks for Monday, July 27, 2026" })
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sort).toBeFocused();

  await page.getByRole("button", { name: "Weekly backlog for July 27, 2026" }).click();
  await expect(daySortButton(page)).toHaveCount(0);
  await expect(dayPlanButton(page)).toHaveCount(0);
  await expect(add).toBeVisible();

  await page.getByRole("button", { name: "Monday, July 27, 2026" }).click();
  await expect(daySortButton(page)).toBeVisible();
  await expect(dayPlanButton(page)).toBeVisible();

  await openBraindumpOnCompactLayout(page);
  await expect(daySortButton(page)).toHaveCount(0);
  await expect(dayPlanButton(page)).toHaveCount(0);
  await expect(add).toBeVisible();
  await expectNoDocumentOverflow(page);
});

test("reveals the desktop Sort and Plan actions on header hover and keyboard focus", async ({
  page
}, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("desktop-1280"),
    "Each desktop browser engine verifies hover disclosure and focus return."
  );
  await gotoPlanner(page);

  const dayHeader = page.locator('[data-task-group="2026-07-27"] [data-slot="day-column-header"]');
  const planAction = dayHeader.locator('[data-slot="day-column-header-action"]');
  const plannedTime = dayHeader.locator('[data-slot="day-column-planned-time"]');
  const sort = daySortButton(page);
  const plan = dayPlanButton(page);
  await expect(sort).toHaveText("");
  await expect(sort).toHaveAttribute("title", "Sort tasks for Monday, July 27, 2026");
  await expect(planAction).toHaveCSS("opacity", "0");
  const [hiddenPlanBox, restingTimeBox] = await Promise.all([
    planAction.boundingBox(),
    plannedTime.boundingBox()
  ]);
  expect(hiddenPlanBox).not.toBeNull();
  expect(restingTimeBox).not.toBeNull();
  expect(hiddenPlanBox!.x + hiddenPlanBox!.width).toBeLessThanOrEqual(restingTimeBox!.x);

  await dayHeader.hover();
  await expect(planAction).toHaveCSS("opacity", "1");
  const revealedTimeBox = await plannedTime.boundingBox();
  expect(revealedTimeBox).not.toBeNull();
  expect(revealedTimeBox!.x).toBeCloseTo(restingTimeBox!.x, 1);
  await page.mouse.move(0, 0);
  await expect(planAction).toHaveCSS("opacity", "0");

  await sort.focus();
  await expect(sort).toBeFocused();
  await expect(planAction).toHaveCSS("opacity", "1");
  await sort.click();
  await expect(
    page.getByRole("menu", { name: "Sort tasks for Monday, July 27, 2026" })
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sort).toBeFocused();

  await plan.focus();
  await expect(plan).toBeFocused();
  await expect(planAction).toHaveCSS("opacity", "1");
  await plan.click();

  const done = page.getByRole("button", { name: "Done", exact: true });
  await expect(done).toBeFocused();
  await done.click();
  await expect(plan).toBeFocused();
  await expect(planAction).toHaveCSS("opacity", "1");
});

test("sorts and persists only the flexible order for one day", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers the canonical day-sort mutation and focus return."
  );
  await gotoPlanner(page);

  const todayTasks = page.locator(
    '[data-task-group="2026-07-27"] [data-task-id]:not([aria-hidden="true"])'
  );
  await expect(todayTasks.nth(0)).toHaveAttribute("data-task-id", "demo-focus");
  await expect(todayTasks.nth(1)).toHaveAttribute("data-task-id", "demo-review");

  const sort = daySortButton(page);
  await sort.focus();
  await sort.click();
  await page.getByRole("menuitem", { name: "Shortest" }).click();

  await expect(todayTasks.nth(0)).toHaveAttribute("data-task-id", "demo-review");
  await expect(todayTasks.nth(1)).toHaveAttribute("data-task-id", "demo-focus");
  await expect(plannerActionStatus(page)).toHaveText(
    "Sorted flexible tasks in Monday, July 27, 2026 by shortest."
  );
  await expect(sort).toBeFocused();

  await page.reload();
  await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();
  await expect(todayTasks.nth(0)).toHaveAttribute("data-task-id", "demo-review");
  await expect(todayTasks.nth(1)).toHaveAttribute("data-task-id", "demo-focus");
});

test("rolls back a failed day sort as one reorder", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers day-sort rollback and feedback."
  );
  let releaseFailure: () => void = () => {};
  const failureGate = new Promise<void>((resolve) => {
    releaseFailure = resolve;
  });
  await page.route("**/api/task-system/planning/reorder", async (route) => {
    expect(route.request().method()).toBe("PUT");
    await failureGate;
    await route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: "Task reorder failed." })
    });
  });
  await gotoPlanner(page, { failMutations: true });

  const todayTasks = page.locator(
    '[data-task-group="2026-07-27"] [data-task-id]:not([aria-hidden="true"])'
  );
  const sort = daySortButton(page);
  await sort.focus();
  await sort.click();
  await page.getByRole("menuitem", { name: "Shortest" }).click();
  await expect(todayTasks.nth(0)).toHaveAttribute("data-task-id", "demo-review");
  await expect(todayTasks.nth(1)).toHaveAttribute("data-task-id", "demo-focus");

  releaseFailure();
  await expect(todayTasks.nth(0)).toHaveAttribute("data-task-id", "demo-focus");
  await expect(todayTasks.nth(1)).toHaveAttribute("data-task-id", "demo-review");
  const notification = appNotification(page, /Tasks weren’t sorted/);
  await expect(notification).toHaveCount(1);
  await expect(notification).toContainText("The previous task order was restored. Try again.");
});

test("keeps the desktop Plan action visible when hover is unavailable", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-tablet-768",
    "The coarse-pointer desktop breakpoint verifies the non-hover fallback."
  );
  await gotoPlanner(page);

  const planAction = page
    .locator('[data-task-group="2026-07-27"] [data-slot="day-column-header"]')
    .locator('[data-slot="day-column-header-action"]');
  await expect(dayPlanButton(page)).toBeVisible();
  await expect(planAction).toHaveCSS("opacity", "1");
});

test("configures planning time and automatic duration", async ({ page }, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await page.goto(`${APP_URL}/settings/planning`);
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();

  const start = page.getByRole("textbox", { name: "Start", exact: true });
  const end = page.getByRole("textbox", { name: "End", exact: true });
  await expect(start).toHaveValue("09:00");
  await expect(end).toHaveValue("17:00");
  await start.fill("08:00");
  await end.fill("16:00");
  const response = page.waitForResponse(
    (candidate) =>
      candidate.request().method() === "PATCH" &&
      new URL(candidate.url()).pathname === "/api/preferences/working-hours"
  );
  await page.getByRole("button", { name: "Save hours" }).click();
  await expect((await response).status()).toBe(200);
  await expect(page.getByRole("status").filter({ hasText: "Working hours saved." })).toBeVisible();

  const increment = page.getByRole("combobox", { name: "Planning increment" });
  await expect(increment).toContainText("5 minutes");
  await increment.click();
  await page.getByRole("option", { name: "1 hour" }).click();
  const incrementResponse = page.waitForResponse(
    (candidate) =>
      candidate.request().method() === "PATCH" &&
      new URL(candidate.url()).pathname === "/api/preferences/planning-increment"
  );
  await page.getByRole("button", { name: "Save increment" }).click();
  await expect((await incrementResponse).status()).toBe(200);
  await expect(
    page.getByRole("status").filter({ hasText: "Planning increment saved." })
  ).toBeVisible();
  await expect(increment).toContainText("1 hour");

  const automaticDuration = page.getByRole("checkbox", {
    name: "Set duration automatically for new tasks"
  });
  await expect(automaticDuration).toBeChecked();
  const automaticDurationResponse = page.waitForResponse(
    (candidate) =>
      candidate.request().method() === "PATCH" &&
      new URL(candidate.url()).pathname === "/api/preferences/automatic-duration"
  );
  await automaticDuration.click();
  await expect((await automaticDurationResponse).status()).toBe(200);
  await expect(automaticDuration).not.toBeChecked();
  await expect(
    page.getByRole("status").filter({ hasText: "Automatic duration disabled." })
  ).toBeVisible();

  await page.route("**/api/preferences/automatic-duration", async (route) => {
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: "Automatic duration setting could not be updated." })
    });
  });
  await automaticDuration.click();
  await expect(automaticDuration).not.toBeChecked();
  await expect(
    page.getByRole("alert").filter({ hasText: "Your previous setting has been restored." })
  ).toBeVisible();
});

test("keeps assigned duration and scheduled time in one leading row", async ({
  page
}, testInfo) => {
  test.skip(
    !["chromium-mobile-375", "chromium-desktop-1280"].includes(testInfo.project.name),
    "One browser engine covers task timing metadata at both reference widths."
  );
  await page.clock.install({ time: new Date("2026-07-27T10:02:00.000Z") });
  await gotoPlanner(page);

  const reviewTitle = "Review launch notes";
  const durationOnlyCard = plannerTask(page, "demo-review", "2026-07-27");
  const durationOnlyRow = durationOnlyCard.locator('[data-slot="task-card-time-row"]');
  const durationOnlyTitle = durationOnlyCard.locator('[data-slot="task-card-title"]');
  const durationOnly = durationOnlyCard.getByRole("button", {
    name: `Planned time for ${reviewTitle}: 25 minutes`
  });
  const durationOnlyValue = durationOnly.locator("span");
  const [durationOnlyRowBox, durationOnlyTitleBox, durationOnlyBox, durationOnlyValueBox] =
    await Promise.all(
      [durationOnlyRow, durationOnlyTitle, durationOnly, durationOnlyValue].map((locator) =>
        locator.boundingBox()
      )
    );

  await expect(durationOnlyRow).toBeVisible();
  await expect(durationOnly.locator("svg")).toHaveCount(0);
  expect(durationOnlyRowBox).not.toBeNull();
  expect(durationOnlyTitleBox).not.toBeNull();
  expect(durationOnlyBox).not.toBeNull();
  expect(durationOnlyValueBox).not.toBeNull();
  expect(Math.abs(durationOnlyBox!.x - durationOnlyTitleBox!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(durationOnlyValueBox!.x - durationOnlyTitleBox!.x)).toBeLessThanOrEqual(1);
  expect(durationOnlyBox!.y + durationOnlyBox!.height).toBeLessThanOrEqual(durationOnlyTitleBox!.y);
  expect(
    durationOnlyTitleBox!.y - (durationOnlyValueBox!.y + durationOnlyValueBox!.height)
  ).toBeGreaterThanOrEqual(0);
  expect(
    durationOnlyTitleBox!.y - (durationOnlyValueBox!.y + durationOnlyValueBox!.height)
  ).toBeLessThanOrEqual(11);
  expect(durationOnlyBox!.height).toBe(isCompactLayout(page) ? 44 : 32);
  await durationOnly.click();
  await expect(page.getByRole("dialog", { name: "Planned time" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(durationOnly).toBeFocused();

  await dayPlanButton(page).click();
  const timeline = page.getByLabel("24-hour day plan");
  const automaticBlock = timeline.getByRole("button", {
    name: /Shape the day before it shapes you, automatic at 10:05/
  });
  await automaticBlock.focus();
  await page.keyboard.press("ArrowUp");
  await expect(plannerActionStatus(page)).toContainText(
    "Shape the day before it shapes you moved to 10:00."
  );
  await page.getByRole("button", { name: "Done", exact: true }).click();

  const scheduledTitle = "Shape the day before it shapes you";
  const scheduledCard = plannerTask(page, "demo-focus", "2026-07-27");
  const scheduledTime = scheduledCard.getByRole("button", {
    name: `Scheduled time for ${scheduledTitle}: 10:00`
  });
  const scheduledDuration = scheduledCard.getByRole("button", {
    name: `Planned time for ${scheduledTitle}: 45 minutes`
  });
  const scheduledTimeValue = scheduledTime.locator("span");
  const scheduledDurationValue = scheduledDuration.locator("span");
  const separator = scheduledCard.locator('[data-slot="task-card-time-separator"]');
  const scheduledTaskTitle = scheduledCard.locator('[data-slot="task-card-title"]');
  const [
    scheduledTimeBox,
    scheduledTimeValueBox,
    separatorBox,
    scheduledDurationBox,
    scheduledDurationValueBox,
    scheduledTitleBox
  ] = await Promise.all(
    [
      scheduledTime,
      scheduledTimeValue,
      separator,
      scheduledDuration,
      scheduledDurationValue,
      scheduledTaskTitle
    ].map((locator) => locator.boundingBox())
  );

  await expect(separator).toHaveText("·");
  await expect(scheduledDuration.locator("svg")).toHaveCount(0);
  expect(scheduledTimeBox!.x).toBeLessThan(separatorBox!.x);
  expect(separatorBox!.x).toBeLessThan(scheduledDurationBox!.x);
  expect(Math.abs(scheduledTimeValueBox!.x - scheduledTitleBox!.x)).toBeLessThanOrEqual(1);
  expect(scheduledDurationValueBox!.x).toBeGreaterThan(scheduledTimeValueBox!.x);
  expect(scheduledTimeBox!.y + scheduledTimeBox!.height).toBeLessThanOrEqual(scheduledTitleBox!.y);
  expect(scheduledDurationBox!.y + scheduledDurationBox!.height).toBeLessThanOrEqual(
    scheduledTitleBox!.y
  );
});
