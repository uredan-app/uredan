import { expect, test, type Locator } from "@playwright/test";

import {
  appNotification,
  expandPlannerCompletedSection,
  expectNoAxeViolations,
  expectNoDocumentOverflow,
  gotoPlanner,
  installSoundFeedbackProbe,
  isCompactLayout,
  openBraindumpOnCompactLayout,
  openPlannerTaskPlanning,
  plannerActionStatus,
  plannerCompletedDisclosure,
  plannerComposer,
  plannerTask,
  plannerTaskDate,
  plannerTaskDayPicker,
  plannerTaskDayOption,
  plannerTaskDetails,
  plannerTaskInspector,
  revealPlannerTaskControls,
  runsInteractionChecks,
  soundFeedbackOscillatorCount
} from "../helpers";
import { swipe } from "./helpers";

test.use({ serviceWorkers: "block" });

test("keeps the focused composer outline inside the day and exposes List assignment", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "The desktop reference covers day clipping and inline List controls."
  );
  await gotoPlanner(page);

  const today = page.locator('[data-task-group="2026-07-27"]');
  const dayContent = today.locator('[data-slot="day-column-content"]');
  const composer = today.locator('[data-task-composer="2026-07-27"]');
  await composer.getByRole("textbox", { name: "Add task to Monday, July 27, 2026" }).focus();
  const [contentBox, composerBox] = await Promise.all([
    dayContent.boundingBox(),
    composer.boundingBox()
  ]);
  expect(contentBox).not.toBeNull();
  expect(composerBox).not.toBeNull();
  expect(composerBox!.x - contentBox!.x).toBeGreaterThanOrEqual(4);
  expect(
    contentBox!.x + contentBox!.width - composerBox!.x - composerBox!.width
  ).toBeGreaterThanOrEqual(4);

  const focusTask = plannerTask(page, "demo-focus", "2026-07-27");
  const listControl = focusTask.getByRole("combobox", {
    name: "List for Shape the day before it shapes you: Planning"
  });
  await expect(listControl).toBeVisible();
  await listControl.click();
  await expect(page.getByRole("option", { name: "No list" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(listControl).toBeFocused();
});

test("uses the compact default List action for an unassigned task", async ({ page }, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);
  await openBraindumpOnCompactLayout(page);

  // Every demo task planned into a day belongs to the Planning List, so the
  // unassigned affordance is only reachable from a Braindump card.
  const task = plannerTask(page, "demo-book", "braindump");
  const listControl = task.getByRole("combobox", {
    name: "List for Book the dentist appointment: No list"
  });
  // An unset card control stays collapsed until the card is hovered or focused.
  await task.hover();
  await expect(listControl).toBeVisible();
  await expect(listControl.locator('[data-task-list-icon="default"]')).toBeVisible();
  await expect(listControl.locator('[data-task-list-icon="none"]')).toHaveCount(0);
  await expect(listControl.locator('[data-slot="select-trigger-chevron"]')).toHaveCount(0);

  await listControl.click();
  const noListOption = page.getByRole("option", { name: "No list" });
  await expect(noListOption.locator('[data-task-list-icon="none"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(listControl).toBeFocused();
  await expectNoDocumentOverflow(page);
  await expectNoAxeViolations(page, '[data-task-id="demo-book"]');
});

test("keeps canonical and planned-repeat cards on the same composer spacing rhythm", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await page.route("**/api/calendar/events/v3?**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        projectionEpoch: "0:00000000-0000-4000-8000-000000000000",
        events: []
      })
    });
  });
  await gotoPlanner(page);
  await expect(page.getByText("Loading calendar events…")).toHaveCount(0);

  const today = page.locator('[data-task-group="2026-07-27"]');
  const canonicalGap = await today
    .locator('[data-slot="day-column-content"]')
    .evaluate((content) => {
      const composer = content.querySelector<HTMLElement>('[data-slot="task-composer"]');
      const card = content.querySelector<HTMLElement>('[data-slot="task-card"]');
      if (!composer || !card) throw new Error("Today composer or task card is missing.");
      return card.getBoundingClientRect().top - composer.getBoundingClientRect().bottom;
    });
  const canonicalCardGap = await today.locator('[data-slot="task-card"]').evaluateAll((cards) => {
    const first = cards[0]?.getBoundingClientRect();
    const second = cards[1]?.getBoundingClientRect();
    if (!first || !second) throw new Error("Two Today task cards are required.");
    return second.top - first.bottom;
  });

  await plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you").click();
  const inspector = plannerTaskInspector(page);
  await inspector.getByRole("button", { name: "Add repeat" }).click();
  await inspector.getByRole("button", { name: "Add repeat", exact: true }).click();
  await inspector.getByRole("button", { name: /^(Close|Back)$/ }).click();

  if (isCompactLayout(page)) {
    await page.getByRole("button", { name: "Tuesday, July 28, 2026", exact: true }).click();
  }
  const tomorrow = page.locator('[data-task-group="2026-07-28"]');
  const canonicalToRepeatGap = await tomorrow
    .locator('[data-slot="task-list"]')
    .evaluate((taskList) => {
      const card = taskList.querySelector<HTMLElement>('[data-slot="task-card"]');
      const preview = taskList.querySelector<HTMLElement>('[data-slot="planned-repeat-preview"]');
      if (!card || !preview) throw new Error("Tomorrow task card or repeat preview is missing.");
      return preview.getBoundingClientRect().top - card.getBoundingClientRect().bottom;
    });

  if (isCompactLayout(page)) {
    await page.getByRole("button", { name: "Wednesday, July 29, 2026", exact: true }).click();
  }
  const wednesday = page.locator('[data-task-group="2026-07-29"]');
  const plannedRepeatGap = await wednesday
    .locator('[data-slot="day-column-content"]')
    .evaluate((content) => {
      const composer = content.querySelector<HTMLElement>('[data-slot="task-composer"]');
      const preview = content.querySelector<HTMLElement>('[data-slot="planned-repeat-preview"]');
      if (!composer || !preview)
        throw new Error("Wednesday composer or repeat preview is missing.");
      return preview.getBoundingClientRect().top - composer.getBoundingClientRect().bottom;
    });

  expect(canonicalGap).toBe(8);
  expect(plannedRepeatGap).toBe(canonicalGap);
  expect(canonicalCardGap).toBe(4);
  expect(canonicalToRepeatGap).toBe(canonicalCardGap);
});

test("moves a task from its date popover without a success notification", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);

  const title = "Shape the day before it shapes you";
  await openPlannerTaskPlanning(page, "demo-focus", title, "2026-07-27");
  let dayPicker = plannerTaskDayPicker(page);
  await plannerTaskDayOption(page, /Tomorrow/).click();
  await expect(dayPicker).toBeHidden();
  await expect(plannerTask(page, "demo-focus", "2026-07-27")).toHaveCount(0);
  await expect(appNotification(page, /Moved Shape the day before it shapes you/)).toHaveCount(0);
  await expect(plannerActionStatus(page)).toHaveText(
    "Moved Shape the day before it shapes you to Tuesday, July 28, 2026."
  );

  if (await plannerTaskInspector(page).isVisible()) {
    await plannerTaskInspector(page).getByRole("button", { name: "Close" }).click();
  }
  if (isCompactLayout(page)) {
    await page.getByRole("button", { name: "Tuesday, July 28, 2026", exact: true }).click();
  }
  await expect(plannerTask(page, "demo-focus", "2026-07-28")).toBeVisible();
  await openPlannerTaskPlanning(page, "demo-focus", title, "2026-07-28");
  dayPicker = plannerTaskDayPicker(page);
  await plannerTaskDayOption(page, "Remove from plan").click();
  await expect(dayPicker).toBeHidden();
  await expect(plannerTask(page, "demo-focus", "2026-07-28")).toHaveCount(0);
  await expect(appNotification(page, /Moved Shape the day before it shapes you/)).toHaveCount(0);
  await expect(plannerActionStatus(page)).toHaveText(
    "Moved Shape the day before it shapes you to Braindump."
  );
  if (isCompactLayout(page)) {
    await expect(page.getByRole("region", { name: "Weekly planner" })).toBeVisible();
  }
  await openBraindumpOnCompactLayout(page);
  await expect(plannerTask(page, "demo-focus", "braindump")).toBeVisible();
});

test("does not publish a late planner failure after navigation", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers in-flight planner notification cleanup."
  );

  let mutationStarted = false;
  let mutationSettled = false;
  let releaseFailure: () => void = () => {};
  const failureGate = new Promise<void>((resolve) => {
    releaseFailure = resolve;
  });
  await page.route("**/api/task-system/tasks/demo-focus", async (route) => {
    if (route.request().method() !== "PATCH") {
      await route.continue();
      return;
    }
    mutationStarted = true;
    await failureGate;
    try {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "Task mutation failed." })
      });
    } catch {
      // Client navigation may cancel the intercepted request before Playwright
      // can deliver its controlled failure.
    } finally {
      mutationSettled = true;
    }
  });
  await gotoPlanner(page, { failMutations: true });

  await plannerTask(page, "demo-focus")
    .getByRole("button", { name: "Complete: Shape the day before it shapes you" })
    .click();
  await expect.poll(() => mutationStarted).toBe(true);
  await page.getByRole("button", { name: /Open account menu/ }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings\/profile$/);
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();

  releaseFailure();
  await expect.poll(() => mutationSettled).toBe(true);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      })
  );
  await expect(appNotification(page)).toHaveCount(0);
});

test("rolls back a failed date change and explains it at the originating surface", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page, { failMutations: true });

  const title = "Shape the day before it shapes you";
  await openPlannerTaskPlanning(page, "demo-focus", title);
  const trigger = plannerTaskDate(page, "demo-focus", title);
  const dayPicker = plannerTaskDayPicker(page);
  await plannerTaskDayOption(page, /Tomorrow/).click();

  if (isCompactLayout(page)) {
    await expect(dayPicker).toBeHidden();
    await expect(appNotification(page, "Task wasn’t moved")).toContainText(
      "The task was not moved"
    );
  } else {
    await expect(dayPicker).toBeVisible();
    await expect(dayPicker.getByRole("alert")).toHaveText(
      "Task date could not be changed. Try again."
    );
  }
  await expect(
    page.locator('[data-task-group="2026-07-27"] [data-task-id="demo-focus"]')
  ).toHaveCount(1);
  await expect(
    page.locator('[data-task-group="2026-07-28"] [data-task-id="demo-focus"]')
  ).toHaveCount(0);
  if (!isCompactLayout(page)) await expect(appNotification(page)).toHaveCount(0);

  if (isCompactLayout(page)) {
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
  } else {
    await page.keyboard.press("Escape");
    await expect(dayPicker).toBeHidden();
    await expect(trigger).toBeFocused();
  }
});

test("returns focus to an unset card property control when its popover closes", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers collapsed card control focus recovery."
  );
  const title = "Shape the day before it shapes you";

  // Reduced motion must not change whether the trigger can take focus back.
  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    await page.emulateMedia({ reducedMotion });
    await gotoPlanner(page);

    const task = plannerTask(page, "demo-focus", "2026-07-27");
    await revealPlannerTaskControls(task);
    const labels = task.getByRole("button", { name: `Labels for ${title}: No labels` });
    await expect(labels).toBeVisible();

    await labels.click();
    await expect(page.getByText("No active labels are available.")).toBeVisible();
    // The popup is portalled outside the card, so the card is no longer hovered
    // while it is open. The trigger has to stay reachable to take focus back.
    await expect(labels).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(labels).toBeFocused();
  }
});

test("edits compact task properties without badges or task details", async ({ page }, testInfo) => {
  test.skip(
    !["chromium-mobile-375", "chromium-desktop-1280"].includes(testInfo.project.name),
    "One browser engine covers compact property controls at both reference widths."
  );
  await gotoPlanner(page);

  const title = "Shape the day before it shapes you";
  const task = plannerTask(page, "demo-focus", "2026-07-27");
  await expect(task.locator('[data-slot="badge"]')).toHaveCount(0);

  const duration = task.getByRole("button", {
    name: `Planned time for ${title}: 45 minutes`
  });
  const durationValue = duration.locator("span");
  const timeRow = task.locator('[data-slot="task-card-time-row"]');
  const taskTitle = task.locator('[data-slot="task-card-title"]');
  const taskDetails = task.locator("[data-task-card-details]");
  const completion = task.getByRole("button", { name: `Complete: ${title}` });
  const actionRow = task.locator('[data-slot="task-card-action-row"]');
  const readLayout = (locator: Locator) =>
    locator.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        scrollHeight: element.scrollHeight,
        whiteSpace: style.whiteSpace,
        paddingTop: Number.parseFloat(style.paddingTop),
        paddingBottom: Number.parseFloat(style.paddingBottom)
      };
    });
  const [
    cardLayout,
    titleLayout,
    detailsLayout,
    durationLayout,
    durationValueLayout,
    completionLayout,
    actionLayout
  ] = await Promise.all([
    readLayout(task),
    readLayout(taskTitle),
    readLayout(taskDetails),
    readLayout(duration),
    readLayout(durationValue),
    readLayout(completion),
    readLayout(actionRow)
  ]);
  expect(titleLayout.whiteSpace).not.toBe("nowrap");
  expect(detailsLayout.paddingTop).toBe(0);
  expect(detailsLayout.paddingBottom).toBe(0);
  expect(durationLayout.x).toBeGreaterThanOrEqual(detailsLayout.x);
  expect(Math.abs(durationValueLayout.x - titleLayout.x)).toBeLessThanOrEqual(1);
  expect(durationLayout.y + durationLayout.height).toBeLessThanOrEqual(titleLayout.y);
  expect(
    titleLayout.y - (durationValueLayout.y + durationValueLayout.height)
  ).toBeGreaterThanOrEqual(0);
  expect(titleLayout.y - (durationValueLayout.y + durationValueLayout.height)).toBeLessThanOrEqual(
    11
  );
  await expect(timeRow).toBeVisible();
  await expect(duration.locator("svg")).toHaveCount(0);
  expect(completionLayout.height).toBeLessThanOrEqual(isCompactLayout(page) ? 44 : 32);
  expect(Math.abs(completionLayout.y - actionLayout.y)).toBeLessThanOrEqual(1);
  expect(completionLayout.y - (detailsLayout.y + detailsLayout.height)).toBeLessThanOrEqual(1);
  expect(cardLayout.scrollWidth).toBeLessThanOrEqual(cardLayout.clientWidth);
  await duration.click();
  await page
    .getByRole("dialog", { name: "Planned time" })
    .getByRole("button", { name: "30m" })
    .click();
  await expect(
    task.getByRole("button", { name: `Planned time for ${title}: 30 minutes` })
  ).toBeVisible();

  await task.getByRole("button", { name: `Planned time for ${title}: 30 minutes` }).click();
  const durationEditor = page.getByRole("dialog", { name: "Planned time" });
  // The editor takes one combined duration value rather than hour and minute fields.
  await durationEditor.getByLabel("Duration").fill("5h 30m");
  await durationEditor.getByRole("button", { name: "Save" }).click();
  const multiHourDuration = task.getByRole("button", {
    name: `Planned time for ${title}: 5 hours 30 minutes`
  });
  await expect(multiHourDuration).toHaveText("5h 30m");
  if (isCompactLayout(page)) {
    await expect(
      page.getByRole("button", { name: "Monday, July 27, 2026", exact: true })
    ).toContainText("5h 55m");
  } else {
    await expect(
      page
        .locator('[data-task-group="2026-07-27"]')
        .getByLabel("5 hours 55 minutes remaining planned time")
    ).toHaveText("5h 55m");
  }

  await task.getByRole("button", { name: `Priority for ${title}: High priority` }).click();
  await page
    .getByRole("dialog", { name: "Priority" })
    .getByRole("button", { name: "Low priority" })
    .click();
  await expect(
    task.getByRole("button", { name: `Priority for ${title}: Low priority` })
  ).toBeVisible();

  await task.getByRole("button", { name: `Due date for ${title}: Not set` }).click();
  await page
    .getByRole("dialog", { name: "Due date" })
    .getByRole("button", { name: "Tomorrow" })
    .click();
  const due = task.getByRole("button", {
    name: `Due date for ${title}: Due, Tuesday, July 28, 2026`
  });
  await expect(due).toHaveText("Jul 28");

  await expect(page.getByRole("dialog", { name: "Due date", exact: true })).toHaveCount(0);
  const labels = task.getByRole("button", { name: `Labels for ${title}: No labels` });
  await labels.click();
  await expect(page.getByText("No active labels are available.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(labels).toBeFocused();

  const mobilePlanning = task.getByRole("button", {
    name: `More actions for ${title}`
  });
  if (isCompactLayout(page)) {
    await expect(mobilePlanning).toBeVisible();
  } else {
    await expect(mobilePlanning).toHaveCount(0);
  }
});

test("keeps a failed compact property edit open and rolls back its value", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers property-specific rollback."
  );
  await gotoPlanner(page, { failMutations: true });

  const title = "Shape the day before it shapes you";
  const task = plannerTask(page, "demo-focus", "2026-07-27");
  const duration = task.getByRole("button", {
    name: `Planned time for ${title}: 45 minutes`
  });
  await duration.click();
  const editor = page.getByRole("dialog", { name: "Planned time" });
  await editor.getByRole("button", { name: "30m" }).click();

  await expect(editor.getByRole("alert")).toHaveText(
    "Planned time could not be changed. Try again."
  );
  await expect(editor).toBeVisible();
  await expect(duration).toHaveAccessibleName(`Planned time for ${title}: 45 minutes`);
});

test("keeps completed future-day tasks collapsed by default and still allows local expand", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers the completed disclosure default."
  );
  await gotoPlanner(page);

  const tomorrow = page.locator('[data-task-group="2026-07-28"]');
  await expect(tomorrow.getByLabel("30 minutes remaining planned time")).toHaveText("30m");
  const completedTask = plannerTask(page, "demo-walk", "2026-07-28");
  await completedTask.getByRole("button", { name: "Complete: Take a screen-free walk" }).click();
  await expect(tomorrow.getByLabel("0 minutes remaining planned time")).toHaveText("0m");

  const disclosure = plannerCompletedDisclosure(page, "2026-07-28", 1);
  await expect(disclosure).toHaveAttribute("aria-expanded", "false");
  await expect(completedTask).toHaveCount(0);

  await disclosure.click();
  await expect(disclosure).toHaveAttribute("aria-expanded", "true");
  await expect(
    plannerTask(page, "demo-walk", "2026-07-28").getByRole("button", {
      name: "Reopen: Take a screen-free walk"
    })
  ).toBeVisible();

  await disclosure.click();
  await expect(disclosure).toHaveAttribute("aria-expanded", "false");
  await expect(plannerTask(page, "demo-walk", "2026-07-28")).toHaveCount(0);
});

test("keeps completed previous-day tasks expanded by default", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers the previous-day completed disclosure default."
  );
  await gotoPlanner(page);
  await page.getByRole("button", { name: "Go to previous week" }).click();

  const pastDay = page.locator('[data-task-group="2026-07-20"]');
  const composer = pastDay.getByRole("textbox", { name: "Add task to Monday, July 20, 2026" });
  await composer.fill("Review archived notes");
  await composer.press("Enter");
  await expect(composer).toHaveValue("");

  const pastTask = pastDay.locator('[data-slot="task-card"]').filter({
    hasText: "Review archived notes"
  });
  await pastTask.getByRole("button", { name: "Complete: Review archived notes" }).click();

  const disclosure = pastDay.getByRole("button", { name: "Completed, 1" });
  await expect(disclosure).toHaveAttribute("aria-expanded", "true");
  await expect(
    pastTask.getByRole("button", { name: "Reopen: Review archived notes" })
  ).toBeVisible();
});

test("keeps the Completed disclosure below the final task in a dense day", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers dense day-column scrolling and insertion geometry."
  );
  await gotoPlanner(page);

  const day = page.locator('[data-task-group="2026-07-27"]');
  const composer = day.getByRole("textbox", { name: "Add task to Monday, July 27, 2026" });
  for (let index = 1; index <= 8; index += 1) {
    await composer.fill(`Dense task ${index}`);
    await composer.press("Enter");
    await expect(composer).toHaveValue("");
  }

  await plannerTask(page, "demo-review", "2026-07-27")
    .getByRole("button", { name: "Complete: Review launch notes" })
    .click();
  const finalCard = day
    .locator('[data-task-id] article[data-slot="task-card"]')
    .filter({ hasText: "Dense task 8" });
  const completed = day.getByRole("button", { name: "Completed, 1" });
  await completed.scrollIntoViewIfNeeded();
  const [finalCardBox, completedBox] = await Promise.all([
    finalCard.boundingBox(),
    completed.boundingBox()
  ]);
  expect(finalCardBox).not.toBeNull();
  expect(completedBox).not.toBeNull();
  expect(completedBox!.y).toBeGreaterThanOrEqual(finalCardBox!.y + finalCardBox!.height);
});

test("uses a near-transparent completed surface and de-emphasizes past cards", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers hover and keyboard focus restoration."
  );
  await gotoPlanner(page);

  const today = page.locator('[data-task-group="2026-07-27"]');
  const task = plannerTask(page, "demo-focus", "2026-07-27");
  await task.getByRole("button", { name: "Complete: Shape the day before it shapes you" }).click();
  await expandPlannerCompletedSection(page, "2026-07-27", 1);
  const completedCard = task.locator('[data-slot="task-card"]');
  const completedTitle = completedCard.locator('[data-slot="task-card-title"]');
  const reopen = task.getByRole("button", { name: "Reopen: Shape the day before it shapes you" });
  const completedState = reopen.locator('[data-task-completion-state="completed"]');

  await expect(today.getByRole("button", { name: "Completed, 1" }).locator("..")).toHaveCSS(
    "border-top-width",
    "0px"
  );
  await expect(completedCard).toHaveCSS("opacity", "1");
  const restingBackground = await completedCard.evaluate(
    (element) => getComputedStyle(element).backgroundColor
  );
  await expect(completedTitle).toHaveCSS("text-decoration-line", "none");
  await expect(completedState).toHaveCSS("background-color", /rgba?\([^)]+\)/);
  await completedCard.hover();
  await expect
    .poll(() => completedCard.evaluate((element) => getComputedStyle(element).backgroundColor))
    .not.toBe(restingBackground);
  await page.mouse.move(0, 0);
  await reopen.focus();
  await expect
    .poll(() => completedCard.evaluate((element) => getComputedStyle(element).backgroundColor))
    .not.toBe(restingBackground);

  await page.getByRole("button", { name: "Go to previous week" }).click();
  const pastDay = page.locator('[data-task-group="2026-07-20"]');
  const pastComposer = pastDay.locator('[data-slot="task-composer"]');
  const pastInput = pastDay.getByRole("textbox", { name: "Add task to Monday, July 20, 2026" });
  await expect(
    pastDay.getByRole("region", { name: "Monday, July 20, 2026 tasks" })
  ).toHaveAttribute("data-past", "true");
  await expect(pastDay.locator('[data-slot="day-column-planned-time"]')).toHaveCount(0);
  await expect(pastComposer).toHaveCSS("opacity", "0.7");
  await pastInput.focus();
  await expect(pastComposer).toHaveCSS("opacity", "1");
  await pastInput.fill("Review archived notes");
  await pastInput.press("Enter");
  const pastTask = pastDay.locator('[data-slot="task-card"]').filter({
    hasText: "Review archived notes"
  });
  await expect(pastTask).toHaveCSS("opacity", "0.7");
  await pastTask.hover();
  await expect(pastTask).toHaveCSS("opacity", "1");
});

test("rolls back a failed completion and reports it as one notification", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");

  await installSoundFeedbackProbe(page);
  await gotoPlanner(page, { failMutations: true });
  const rail = page.locator("[data-planner-scroll-container]");
  const railBefore = await rail.boundingBox();
  expect(railBefore).not.toBeNull();

  const completion = plannerTask(page, "demo-focus").getByRole("button", {
    name: "Complete: Shape the day before it shapes you"
  });
  await expect(completion).toHaveAccessibleName("Complete: Shape the day before it shapes you");
  await completion.focus();
  await completion.click();

  const notification = appNotification(page, /Task wasn’t changed/);
  await expect(notification).toHaveCount(1);
  await expect(notification).toContainText("Your latest planner changes were kept. Try again.");
  await expect.poll(() => soundFeedbackOscillatorCount(page)).toBe(2);
  await expect(completion).toHaveAccessibleName("Complete: Shape the day before it shapes you");
  await expect(completion).toBeFocused();
  await expect.poll(async () => (await rail.boundingBox())?.y ?? null).toBe(railBefore!.y);
  await expectNoDocumentOverflow(page);

  if (isCompactLayout(page)) {
    const selectedDay = page.getByRole("button", {
      name: "Monday, July 27, 2026",
      exact: true
    });
    const mobileNavigation = page.getByRole("navigation", { name: "Mobile navigation" });
    await expect
      .poll(async () => {
        const notificationBox = await notification.boundingBox();
        const navigationBox = await mobileNavigation.boundingBox();
        if (!notificationBox || !navigationBox) return Number.NEGATIVE_INFINITY;
        return navigationBox.y - (notificationBox.y + notificationBox.height);
      })
      .toBeGreaterThanOrEqual(0);
    await swipe(notification, -80);
    await expect(selectedDay).toHaveAttribute("aria-current", "date");
    await expect(notification).toBeVisible();
  }

  await notification.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(notification).toBeHidden();
});

test("moves a task to Trash directly and offers Undo", async ({ page }, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await installSoundFeedbackProbe(page);
  await gotoPlanner(page);

  const taskCard = page.locator('[data-task-id="demo-review"]');
  const task = plannerTaskDetails(page, "demo-review", "Review launch notes");
  await task.focus();
  await task.press("Enter");

  const inspector = plannerTaskInspector(page);
  await expect(inspector).toBeVisible();
  const deleteAction = inspector.getByRole("button", { name: "Move to Trash" });
  await deleteAction.focus();
  await deleteAction.press("Enter");

  await expect(inspector).toBeHidden();
  await expect(taskCard).toHaveCount(0);
  const trashNotification = appNotification(page, /Moved Review launch notes to Trash/);
  await expect(trashNotification).toBeVisible();
  await expect.poll(() => soundFeedbackOscillatorCount(page)).toBe(2);
  await expect(plannerTask(page, "demo-focus").locator(":focus")).toHaveCount(1);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window.history.state as {
              __uredanTaskInspector?: unknown;
            } | null
          )?.__uredanTaskInspector ?? null
      )
    )
    .toBeNull();

  await page.evaluate(() => window.history.forward());
  await expect(inspector).toBeHidden();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window.history.state as {
              __uredanTaskInspector?: unknown;
            } | null
          )?.__uredanTaskInspector ?? null
      )
    )
    .toBeNull();
  await expect(taskCard).toHaveCount(0);

  await trashNotification.getByRole("button", { name: "Undo" }).click();
  await expect(trashNotification).toBeHidden();
  await expect(taskCard).toHaveCount(1);
  await expect(plannerTask(page, "demo-review").locator(":focus")).toHaveCount(1);
});

test("explains paused recurring Trash and recovers after stopping the repeat", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  let recurrenceReads = 0;
  let recurrenceMutations = 0;
  let trashMutations = 0;
  let releaseRecurrenceRead!: () => void;
  const recurrenceReadReady = new Promise<void>((resolve) => {
    releaseRecurrenceRead = resolve;
  });
  page.on("request", (request) => {
    if (request.method() === "PATCH" && request.url().includes("/api/task-system/recurrence/")) {
      recurrenceMutations += 1;
    }
  });
  await page.route("**/api/task-system/recurrence?*", async (route) => {
    recurrenceReads += 1;
    await recurrenceReadReady;
    await route.fulfill({
      json: {
        series: {
          id: "44444444-4444-4444-8444-444444444444",
          version: 4,
          status: "paused",
          currentOccurrence: { id: "demo-focus", sequence: 1, anchorDate: "2026-07-27" }
        }
      }
    });
  });
  await page.route("**/api/task-system/tasks/demo-focus", async (route) => {
    expect(route.request().method()).toBe("PATCH");
    const command = route.request().postDataJSON();
    expect(command.action).toBe("trash");
    trashMutations += 1;
    await route.fulfill({
      json: {
        task: {
          id: "demo-focus",
          title: "Shape the day before it shapes you",
          notes: "Choose the one outcome that would make today feel complete.",
          plannedMinutes: 60,
          priority: "high",
          plannedDate: "2026-07-27",
          backlogWeekStart: null,
          completedAt: null,
          rolloverCount: 0,
          sortKey: 1024,
          version: command.expectedVersion + 1,
          deletedAt: "2026-07-27T12:00:00.000Z"
        }
      }
    });
  });
  // The existing failure fixture uses the canonical mutation client with
  // synthetic task data; only the expected requests above are intercepted.
  await gotoPlanner(page, { failMutations: true });
  await plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you").click();
  const inspector = plannerTaskInspector(page);
  await inspector.getByRole("button", { name: "Add repeat" }).click();
  await inspector.getByRole("button", { name: "Add repeat", exact: true }).click();
  await inspector.getByRole("button", { name: "Edit repeat", exact: true }).click();
  await inspector.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(inspector.getByText("Every day · Paused", { exact: true })).toBeVisible();
  const notes = inspector.getByRole("textbox", { name: "Notes", exact: true });
  await expect(notes).toContainText("Choose the one outcome that would make today feel complete.");

  const trash = inspector.getByRole("button", { name: "Move to Trash", exact: true });
  if (isCompactLayout(page)) {
    await trash.tap();
  } else {
    await trash.focus();
    await trash.press("Enter");
  }
  // Assert the pending and rejected states separately instead of racing the
  // asynchronous recurrence guard with an immediate focus assertion.
  try {
    await expect.poll(() => recurrenceReads).toBe(1);
    if (!isCompactLayout(page)) await expect(trash).toBeFocused();
  } finally {
    releaseRecurrenceRead();
  }
  await expect(inspector.getByRole("alert")).toHaveText(
    "This repeating task is paused and cannot be moved to Trash. Open Edit repeat and choose Stop repeating, or Resume if you want the next occurrence to be created."
  );
  await expect(inspector).toBeVisible();
  if (!isCompactLayout(page)) await expect(trash).toBeFocused();
  await expect(notes).toContainText("Choose the one outcome that would make today feel complete.");
  await expect(plannerTask(page, "demo-focus", "2026-07-27")).toHaveCount(1);
  await expect(trash).toBeEnabled();
  await expect(appNotification(page)).toHaveCount(0);
  expect(recurrenceReads).toBe(1);
  expect(recurrenceMutations).toBe(0);
  expect(trashMutations).toBe(0);
  await expectNoDocumentOverflow(page);
  await expectNoAxeViolations(page, "[data-task-inspector]");

  await inspector.getByRole("button", { name: "Edit repeat", exact: true }).click();
  await inspector.getByRole("button", { name: "Stop repeating", exact: true }).click();
  await expect(inspector.getByRole("button", { name: "Add repeat" })).toBeVisible();
  await trash.click();
  await expect(inspector).toBeHidden();
  await expect(plannerTask(page, "demo-focus", "2026-07-27")).toHaveCount(0);
  await expect(
    appNotification(page, /Moved Shape the day before it shapes you to Trash/)
  ).toBeVisible();
  expect(trashMutations).toBe(1);
  expect(recurrenceMutations).toBe(0);
});

test("restores a failed move to Trash without losing newer work", async ({ page }, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page, { failMutations: true });

  const todayTasks = page.locator(
    '[data-task-group="2026-07-27"] [data-task-id]:not([aria-hidden="true"])'
  );
  await plannerTaskDetails(page, "demo-review", "Review launch notes", "2026-07-27").click();
  const inspector = plannerTaskInspector(page);
  const deleteAction = inspector.getByRole("button", { name: "Move to Trash" });
  await deleteAction.click();

  await expect(inspector.getByRole("alert")).toContainText("was not moved to Trash");
  await expect(todayTasks).toHaveCount(2);
  await expect(todayTasks.nth(0)).toHaveAttribute("data-task-id", "demo-focus");
  await expect(todayTasks.nth(1)).toHaveAttribute("data-task-id", "demo-review");
  await expect(appNotification(page)).toHaveCount(0);
  await expect(inspector).toBeVisible();
});

test("disables every planner mutation in the read-only fixture", async ({ page }, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page, { readOnly: true });

  const composer = plannerComposer(page, "2026-07-27");
  await expect(
    composer.getByRole("textbox", { name: "Add task to Monday, July 27, 2026" })
  ).toBeDisabled();
  await expect(
    composer.getByRole("button", { name: "Add task to Monday, July 27, 2026" })
  ).toHaveCount(0);

  const taskCard = page.locator('[data-task-id="demo-focus"]');
  await expect(
    taskCard.getByRole("button", { name: "Complete: Shape the day before it shapes you" })
  ).toBeDisabled();
  const readOnlyActions = taskCard.getByRole("button", {
    name: "More actions for Shape the day before it shapes you",
    exact: true
  });
  if (isCompactLayout(page)) {
    await expect(readOnlyActions).toBeVisible();
    await readOnlyActions.click();
    const readOnlyMenu = page.getByRole("menu", {
      name: "Actions for Shape the day before it shapes you"
    });
    await expect(readOnlyMenu.getByRole("menuitem", { name: "Open details" })).toBeEnabled();
    await expect(readOnlyMenu.getByRole("menuitem", { name: "Copy for assistant" })).toBeVisible();
    await expect(readOnlyMenu.getByRole("menuitem", { name: "Open in Codex" })).toBeVisible();
    await expect(readOnlyMenu.getByRole("menuitem", { name: "Copy as Markdown" })).toBeEnabled();
    await expect(readOnlyMenu.getByRole("menuitem", { name: "Mark complete" })).toHaveAttribute(
      "data-disabled"
    );
    await page.keyboard.press("Escape");
  } else {
    await expect(readOnlyActions).toHaveCount(0);
  }
  await expect(taskCard.getByRole("img", { name: "High priority" })).toBeVisible();
  await expect(
    taskCard.getByRole("button", {
      name: "Labels for Shape the day before it shapes you: No labels"
    })
  ).toHaveCount(0);
  const keyboardMoveControl = taskCard.locator("[data-task-keyboard-move-control]");
  await expect(keyboardMoveControl).toHaveAccessibleName(/Current list: Monday, July 27, 2026/);
  await expect(keyboardMoveControl).toBeDisabled();

  await plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you").click();
  const inspector = plannerTaskInspector(page);
  await expect(inspector).toContainText(
    "Task changes and moving to Trash are unavailable while the planner is read-only."
  );
  await expect(inspector.getByText("Read only", { exact: true })).toBeVisible();
  await expect(inspector.getByRole("textbox", { name: "Task", exact: true })).toBeDisabled();
  await expect(
    inspector.getByText("Choose the one outcome that would make today feel complete.", {
      exact: true
    })
  ).toBeVisible();
  await expect(inspector.getByRole("textbox", { name: /^Notes/ })).toHaveCount(0);
  await expect(
    inspector.getByRole("button", {
      name: "Planned time for Shape the day before it shapes you: 45 minutes"
    })
  ).toBeDisabled();
  await expect(
    inspector.getByRole("button", {
      name: "Priority for Shape the day before it shapes you: High priority"
    })
  ).toBeDisabled();
  await expect(inspector.getByRole("button", { name: /^Change task date:/ })).toBeDisabled();
  await expect(inspector.getByRole("button", { name: /^Set due date:/ })).toBeDisabled();
  await expect(inspector.getByRole("textbox", { name: "Add a task to checklist" })).toBeDisabled();
  await expect(
    inspector.getByRole("button", {
      name: "Labels for Shape the day before it shapes you: No labels"
    })
  ).toBeDisabled();
  await expect(inspector.getByRole("button", { name: "Create", exact: true })).toHaveCount(0);
  await expect(inspector.getByRole("button", { name: "Add repeat" })).toBeDisabled();
  await expect(inspector.getByRole("button", { name: "Add reminder" })).toBeDisabled();
  await expect(inspector.getByRole("button", { name: "Move to Trash" })).toBeDisabled();
  await expect(inspector.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  await expect(inspector.getByRole("button", { name: "Copy for assistant" })).toBeVisible();
  await expect(inspector.getByRole("button", { name: "Open in Codex" })).toBeVisible();
});
