import { expect, test, type Locator, type Page } from "@playwright/test";

import { createDemoTasks, type PlannerTask } from "../src/lib/planner";
import { WEEKLY_REVIEW_MOCK_COOKIE_NAME } from "../src/lib/weekly-review";
import {
  APP_URL,
  PLANNER_PATH,
  appNotification,
  expectNoAxeViolations,
  expectNoDocumentOverflow,
  gotoPlanner,
  installSoundFeedbackProbe,
  isCompactLayout,
  openBraindumpOnCompactLayout,
  openPlannerTaskPlanning,
  plannerActionStatus,
  plannerComposer,
  plannerDragStatus,
  plannerTask,
  plannerTaskDate,
  plannerTaskDayPicker,
  plannerTaskDayOption,
  plannerTaskDetails,
  plannerTaskInspector,
  runsInteractionChecks,
  soundFeedbackOscillatorCount
} from "./helpers";

test.use({ serviceWorkers: "block" });

const taskCardInteractiveSelector =
  'a[href], button:not([data-task-card-details]), input, textarea, select, summary, [role="button"], [role="link"], [contenteditable="true"]';

function dayPlanButton(page: Page, date = "Monday, July 27, 2026"): Locator {
  return page.getByRole("button", { name: `Plan ${date}`, exact: true });
}

function daySortButton(page: Page, date = "Monday, July 27, 2026"): Locator {
  return page.getByRole("button", { name: `Sort tasks for ${date}`, exact: true });
}

async function plannerGroupInset(page: Page, group: string): Promise<number> {
  return page.evaluate((targetGroup) => {
    const column = document.querySelector<HTMLElement>(
      `[data-planner-alignment-group="${targetGroup}"], [data-task-group="${targetGroup}"]`
    );
    const rail = document.querySelector<HTMLElement>("[data-planner-left-rail]");
    const scroller = document.querySelector<HTMLElement>("[data-planner-scroll-container]");
    if (!column || !scroller) throw new Error(`Planner group ${targetGroup} is not rendered.`);

    const visibleRailEdge =
      rail?.getBoundingClientRect().right ?? scroller.getBoundingClientRect().left;
    return column.getBoundingClientRect().left - visibleRailEdge;
  }, group);
}

async function scrollPlannerToLeadingDay(page: Page, date: string): Promise<void> {
  const delta = await page.evaluate((targetDate) => {
    const scroller = document.querySelector<HTMLElement>("[data-planner-scroll-container]");
    const day = scroller?.querySelector<HTMLElement>(`[data-task-group="${targetDate}"]`);
    if (!scroller || !day) throw new Error(`Planner day ${targetDate} is not rendered.`);

    const rail = scroller.querySelector<HTMLElement>("[data-planner-left-rail]");
    const anchorLeft =
      (rail?.getBoundingClientRect().right ?? scroller.getBoundingClientRect().left) + 12;
    return day.getBoundingClientRect().left - anchorLeft;
  }, date);

  await page.locator("[data-planner-scroll-container]").evaluate((scroller, value) => {
    scroller.scrollLeft += Number(value);
  }, delta);
}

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

async function nonInteractiveTaskCardPoint(
  page: Page,
  task: Locator
): Promise<{ x: number; y: number }> {
  const card = task.locator('[data-slot="task-card"]');
  const box = await card.boundingBox();
  expect(box).not.toBeNull();

  const point = {
    x: box!.x + box!.width - 4,
    y: box!.y + box!.height / 2
  };
  const hit = await page.evaluate(
    ({ x, y, interactiveSelector }) => {
      const element = document.elementFromPoint(x, y);
      return {
        insideTaskCard: Boolean(element?.closest('[data-slot="task-card"]')),
        interactive: Boolean(element?.closest(interactiveSelector))
      };
    },
    { ...point, interactiveSelector: taskCardInteractiveSelector }
  );

  expect(hit.insideTaskCard).toBe(true);
  expect(hit.interactive).toBe(false);
  return point;
}

async function schedulePlanTaskAt(page: Page, taskId: string, minutes: number): Promise<void> {
  const planList = page.locator("[data-day-plan-task-list]");
  const task = planList.locator(`[data-task-id="${taskId}"]`);
  const start = await nonInteractiveTaskCardPoint(page, task);
  const target = page.locator(`[data-timeline-drop-slot="2026-07-27:${minutes}"]`);
  const targetBox = await target.boundingBox();
  expect(targetBox).not.toBeNull();

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y + 8, { steps: 3 });
  await page.mouse.move(targetBox!.x + targetBox!.width / 2, targetBox!.y + targetBox!.height / 2, {
    steps: 16
  });
  await expect(target).toHaveAttribute("data-drop-target", "true");
  await page.mouse.up();
}

async function swipe(locator: Locator, deltaX: number, deltaY = 0): Promise<void> {
  const start = { x: 240, y: 320 };
  await locator.dispatchEvent("pointerdown", {
    pointerId: 1,
    pointerType: "touch",
    isPrimary: true,
    clientX: start.x,
    clientY: start.y
  });
  await locator.dispatchEvent("pointerup", {
    pointerId: 1,
    pointerType: "touch",
    isPrimary: true,
    clientX: start.x + deltaX,
    clientY: start.y + deltaY
  });
}

async function emptyDesktopPlannerPoint(page: Page): Promise<{ x: number; y: number }> {
  const point = await page.evaluate(() => {
    const excludedSelector =
      'a, button, input, textarea, select, summary, label, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="link"], [data-task-id], [data-planner-left-rail]';
    const columns = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-planner-pan-surface] [data-slot="day-column-content"]'
      )
    );

    for (const column of columns) {
      const rect = column.getBoundingClientRect();
      if (rect.right <= 0 || rect.left >= window.innerWidth || rect.height < 80) continue;
      const x = Math.max(rect.left + 16, Math.min(rect.right - 24, rect.left + rect.width / 2));
      for (let y = rect.bottom - 24; y > rect.top + 64; y -= 32) {
        const target = document.elementFromPoint(x, y);
        if (target?.closest("[data-planner-pan-surface]") && !target.closest(excludedSelector)) {
          return { x, y };
        }
      }
    }

    return null;
  });

  expect(point).not.toBeNull();
  return point!;
}

test("uses native desktop selection and copies the task context as Markdown", async ({
  page,
  context
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "Fine-pointer context menus and platform modifier selection need one desktop reference."
  );
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: APP_URL });
  await gotoPlanner(page);

  const firstTask = plannerTask(page, "demo-focus", "2026-07-27");
  const secondTask = plannerTask(page, "demo-review", "2026-07-27");
  const firstDetails = plannerTaskDetails(
    page,
    "demo-focus",
    "Shape the day before it shapes you",
    "2026-07-27"
  );
  const secondDetails = plannerTaskDetails(
    page,
    "demo-review",
    "Review launch notes",
    "2026-07-27"
  );
  const firstArticle = page
    .locator(
      '[data-task-group="2026-07-27"] [data-task-id="demo-focus"] article[data-slot="task-card"]'
    )
    .first();
  const firstUnsetDue = firstArticle.locator(
    '[data-task-card-optional-control="due"][data-assigned="false"]'
  );
  const unsetPriority = plannerTask(page, "demo-book", "braindump").locator(
    '[data-task-card-optional-control="priority"][data-assigned="false"]'
  );
  const namedActionText = firstArticle.getByText("Planning", { exact: true });
  const iconOnlyValueText = firstArticle.getByText("High priority", { exact: true });
  const unsetPriorityText = plannerTask(page, "demo-book", "braindump").getByText("No priority", {
    exact: true
  });
  await expect(firstArticle.getByText("Complete", { exact: true })).toHaveCount(0);
  await expect(namedActionText).toBeHidden();
  await expect(iconOnlyValueText).toBeHidden();
  await expect(unsetPriorityText).toBeHidden();
  await expect(firstUnsetDue).toHaveCSS("opacity", "0");
  await expect(unsetPriority).toHaveCSS("opacity", "0");
  await expect(unsetPriority).toHaveCSS("width", "0px");
  await plannerTask(page, "demo-book", "braindump").hover();
  await expect(unsetPriority).toHaveCSS("opacity", "1");
  await firstArticle.hover();
  await expect(namedActionText).toBeVisible();
  await expect(iconOnlyValueText).toBeHidden();
  await expect(unsetPriorityText).toBeHidden();
  await expect(firstUnsetDue).toHaveCSS("opacity", "1");
  const beforeContextBounds = await firstArticle.boundingBox();
  const beforeContextOrder = await firstArticle
    .locator('[data-slot="task-card-actions"] > *')
    .evaluateAll((elements) =>
      elements.map(
        (element) =>
          element.getAttribute("data-task-card-optional-control") ??
          element.getAttribute("data-slot") ??
          element.tagName
      )
    );

  await firstDetails.click({ button: "right" });
  const singleMenu = page.getByRole("menu", {
    name: "Actions for Shape the day before it shapes you"
  });
  await expect(singleMenu).toBeVisible();
  expect(await firstArticle.boundingBox()).toEqual(beforeContextBounds);
  expect(
    await firstArticle
      .locator('[data-slot="task-card-actions"] > *')
      .evaluateAll((elements) =>
        elements.map(
          (element) =>
            element.getAttribute("data-task-card-optional-control") ??
            element.getAttribute("data-slot") ??
            element.tagName
        )
      )
  ).toEqual(beforeContextOrder);
  await expect(singleMenu.getByRole("menuitem", { name: "Open details" })).toBeVisible();
  const openInCodex = singleMenu.getByRole("menuitem", { name: "Open in Codex" });
  await expect(openInCodex).toBeVisible();
  for (const property of ["List", "Label", "Priority", "Status", "Plan", "Due date"]) {
    await expect(singleMenu.getByRole("menuitem", { name: property, exact: true })).toBeVisible();
  }
  await singleMenu.getByRole("menuitem", { name: "Copy as Markdown" }).click();
  await expect(firstArticle).toHaveAttribute("data-selected", "true");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "- [ ] Shape the day before it shapes you\n    Choose the one outcome that would make today feel complete."
  );

  const emptyPoint = await emptyDesktopPlannerPoint(page);
  await page.mouse.click(emptyPoint.x, emptyPoint.y);
  await expect(firstArticle).not.toHaveAttribute("data-selected");

  const firstCardPoint = await nonInteractiveTaskCardPoint(page, firstTask);
  await page.keyboard.down("Meta");
  await page.mouse.click(firstCardPoint.x, firstCardPoint.y);
  await page.keyboard.up("Meta");
  const secondCardPoint = await nonInteractiveTaskCardPoint(page, secondTask);
  await page.keyboard.down("Shift");
  await page.mouse.click(secondCardPoint.x, secondCardPoint.y);
  await page.keyboard.up("Shift");
  await expect(firstArticle).toHaveAttribute("data-selected", "true");
  await expect(secondTask.getByRole("article")).toHaveAttribute("data-selected", "true");

  await secondDetails.click({ button: "right" });
  const multiMenu = page.getByRole("menu", { name: "Actions for 2 tasks selected" });
  await expect(multiMenu.getByText("2 tasks selected")).toBeVisible();
  await expect(multiMenu.getByRole("menuitem", { name: "Open details" })).toHaveCount(0);
  await expect(multiMenu.getByRole("menuitem", { name: "Open in Codex" })).toHaveCount(0);
  for (const property of ["List", "Label", "Priority", "Plan", "Due date"]) {
    await expect(multiMenu.getByRole("menuitem", { name: property, exact: true })).toBeVisible();
  }
  await expect(multiMenu.getByRole("menuitem", { name: "Status", exact: true })).toHaveCount(0);
  await multiMenu.getByRole("menuitem", { name: "Copy as Markdown" }).hover();
  await multiMenu.getByRole("menuitem", { name: "Copy as Markdown" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "- [ ] Shape the day before it shapes you\n    Choose the one outcome that would make today feel complete.\n- [ ] Review launch notes"
  );

  await secondDetails.click({ button: "right" });
  await page
    .getByRole("menu", { name: "Actions for 2 tasks selected" })
    .getByRole("menuitem", { name: "Group as checklist" })
    .click();
  const groupingDialog = page.getByRole("dialog", {
    name: "Group 2 tasks into a checklist"
  });
  await expect(groupingDialog).toBeVisible();
  await expect(groupingDialog.getByRole("textbox", { name: "Parent task title" })).toBeFocused();
  await groupingDialog.getByRole("button", { name: "Cancel" }).click();
  await expect(groupingDialog).toBeHidden();

  await page.keyboard.press("Escape");
  await expect(firstArticle).not.toHaveAttribute("data-selected");
  await expect(secondTask.getByRole("article")).not.toHaveAttribute("data-selected");

  await firstDetails.click();
  const taskDetailsDialog = page.getByRole("dialog", {
    name: "Task details for Shape the day before it shapes you"
  });
  await expect(taskDetailsDialog).toBeVisible();
  await expect(taskDetailsDialog.getByRole("button", { name: "Open in Codex" })).toBeVisible();
  await expectNoDocumentOverflow(page);
});

test("sets task status from the desktop Planner context menu", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "Fine-pointer and keyboard context-menu status paths need one desktop reference."
  );
  await gotoPlanner(page);

  const title = "Shape the day before it shapes you";
  const details = plannerTaskDetails(page, "demo-focus", title, "2026-07-27");
  const task = plannerTask(page, "demo-focus", "2026-07-27");
  await details.focus();
  await page.keyboard.press("Shift+F10");

  const menu = page.getByRole("menu", { name: `Actions for ${title}` });
  const statusTrigger = menu.getByRole("menuitem", { name: "Status", exact: true });
  await statusTrigger.hover();
  let statusMenu = page.getByRole("menu", { name: "Status", exact: true });
  await expect(
    statusMenu
      .getByRole("menuitem", { name: "New", exact: true })
      .locator("[data-task-status-current]")
  ).toHaveCount(1);
  await statusMenu.getByRole("menuitem", { name: "Doing", exact: true }).click();

  await expect(task.getByRole("button", { name: `Status for ${title}: Doing` })).toBeVisible();
  await expect(plannerActionStatus(page)).toContainText(`${title} moved to Doing.`);
  await expect(details).toBeFocused();

  await page.keyboard.press("Shift+F10");
  await page
    .getByRole("menu", { name: `Actions for ${title}` })
    .getByRole("menuitem", { name: "Status", exact: true })
    .hover();
  statusMenu = page.getByRole("menu", { name: "Status", exact: true });
  await statusMenu.getByRole("menuitem", { name: "Done", exact: true }).click();

  const day = page.locator('[data-task-group="2026-07-27"]');
  await expect(day.getByRole("button", { name: "Completed, 1" })).toHaveAttribute(
    "aria-expanded",
    "true"
  );
  await expect(task.getByRole("button", { name: `Reopen: ${title}` })).toBeVisible();
  await expect(task.getByText("Done", { exact: true })).toBeVisible();
  await expect(plannerActionStatus(page)).toContainText(`${title} moved to Done.`);
});

test("opens the complete single-task menu from the mobile ellipsis", async ({
  page,
  context
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-mobile-375",
    "One 375 px touch reference covers the mobile task-actions menu."
  );
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: APP_URL });
  await gotoPlanner(page);

  const title = "Shape the day before it shapes you";
  const task = plannerTask(page, "demo-focus", "2026-07-27");
  const trigger = task.getByRole("button", { name: `More actions for ${title}` });
  await expect(trigger).toBeVisible();
  await trigger.click();

  const menu = page.getByRole("menu", { name: `Actions for ${title}` });
  await expect(menu).toBeVisible();
  for (const action of [
    "Open details",
    "Duplicate task",
    "Open in Codex",
    "Mark complete",
    "Copy as Markdown",
    "Copy as plain text",
    "List",
    "Label",
    "Priority",
    "Status",
    "Plan",
    "Due date"
  ]) {
    const item = menu.getByRole("menuitem", { name: action, exact: true });
    await item.scrollIntoViewIfNeeded();
    await expect(item).toBeVisible();
  }
  const rootItems = menu.getByRole("menuitem");
  for (let index = 0; index < (await rootItems.count()); index += 1) {
    await expect
      .poll(async () => (await rootItems.nth(index).boundingBox())?.height ?? 0)
      .toBeGreaterThanOrEqual(44);
  }

  await menu.getByRole("menuitem", { name: "Copy as Markdown" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "- [ ] Shape the day before it shapes you\n    Choose the one outcome that would make today feel complete."
  );

  await trigger.click();
  await menu.getByRole("menuitem", { name: "Plan", exact: true }).click();
  const planMenu = page.getByRole("menu", { name: "Set planned date" });
  await expect(planMenu.getByRole("menuitem", { name: "Tomorrow" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();

  await plannerTaskDetails(page, "demo-focus", title, "2026-07-27").click();
  await expect(page.getByRole("dialog", { name: `Task details for ${title}` })).toBeVisible();
  await expectNoDocumentOverflow(page);
});

test("clears a confirmed completion from desktop task selection", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "Fine-pointer selection needs one desktop reference."
  );
  await gotoPlanner(page);

  const firstTask = plannerTask(page, "demo-focus", "2026-07-27");
  const secondTask = plannerTask(page, "demo-review", "2026-07-27");
  await expect(page.getByRole("button", { name: "Go to previous week" })).toHaveAttribute(
    "title",
    "Go to previous week"
  );
  await expect(
    firstTask.getByRole("button", { name: "Complete: Shape the day before it shapes you" })
  ).toHaveAttribute("title", "Complete: Shape the day before it shapes you");
  await expect(
    firstTask.getByRole("button", {
      name: "Priority for Shape the day before it shapes you: High priority"
    })
  ).toHaveAttribute("title", "Priority for Shape the day before it shapes you: High priority");
  await plannerTaskDetails(
    page,
    "demo-focus",
    "Shape the day before it shapes you",
    "2026-07-27"
  ).click({ modifiers: ["Meta"] });
  await expect(firstTask.getByRole("article")).toHaveAttribute("data-selected");

  await firstTask
    .getByRole("button", { name: "Complete: Shape the day before it shapes you" })
    .click();
  await expect(firstTask.getByRole("article")).not.toHaveAttribute("data-selected");

  await plannerTaskDetails(page, "demo-review", "Review launch notes", "2026-07-27").click({
    modifiers: ["Meta"]
  });
  await expect(secondTask.getByRole("article")).toHaveAttribute("data-selected");
  await expect(page.locator('[data-slot="task-card"][data-selected]')).toHaveCount(1);
});

test("opens task details from non-interactive task-card space", async ({ page }, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("desktop-1280"),
    "Exact empty-card-space pointer targeting runs on each desktop browser engine reference."
  );
  await gotoPlanner(page);

  const task = plannerTask(page, "demo-focus", "2026-07-27");
  const point = await nonInteractiveTaskCardPoint(page, task);
  await page.mouse.click(point.x, point.y);

  const inspector = plannerTaskInspector(page);
  await expect(
    page.getByRole("dialog", { name: "Task details for Shape the day before it shapes you" })
  ).toBeVisible();
  await inspector.getByRole("button", { name: "Close" }).click();
  await expect(inspector).toBeHidden();
  await expect(
    plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you", "2026-07-27")
  ).toBeFocused();
});

test("offers Remove from plan in task details only after a task is planned", async ({
  page
}, testInfo) => {
  test.skip(
    !["chromium-mobile-375", "chromium-desktop-1280"].includes(testInfo.project.name),
    "Chromium mobile and desktop cover the responsive task-details field."
  );
  await gotoPlanner(page);
  await openBraindumpOnCompactLayout(page);

  await plannerTaskDetails(
    page,
    "demo-idea",
    "Capture ideas for the quarterly reset",
    "braindump"
  ).click();
  const inspector = plannerTaskInspector(page);
  await expect(inspector).toBeVisible();

  const unplannedField = inspector.getByRole("button", { name: /^Change task date/ });
  await expect(unplannedField).toHaveAccessibleName("Change task date");
  await unplannedField.click();
  const dayPicker = plannerTaskDayPicker(page);
  await expect(dayPicker.getByRole("button", { name: "Remove from plan" })).toHaveCount(0);
  await dayPicker.getByRole("button", { name: "Today" }).click();
  await expect(dayPicker).toBeHidden();
  await expect(unplannedField).toHaveAccessibleName("Change task date: Today");
  await unplannedField.click();
  await expect(
    plannerTaskDayPicker(page).getByRole("button", { name: "Remove from plan" })
  ).toBeVisible();
});

test("consumes the first outside press when dismissing a task property popover", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop pointer reference verifies popover dismissal does not click through."
  );
  await gotoPlanner(page);

  const source = plannerTask(page, "demo-focus", "2026-07-27");
  await source.hover();
  await source
    .getByRole("button", {
      name: "Due date for Shape the day before it shapes you: Not set"
    })
    .click();
  const popover = page.locator('[data-slot="popover-content"]').filter({ hasText: "Due date" });
  await expect(popover).toBeVisible();

  const underlyingAction = page.getByRole("button", { name: /New task/ });
  const quickAdd = page.getByRole("dialog", { name: "Quick Add" });
  const bounds = await underlyingAction.boundingBox();
  expect(bounds).not.toBeNull();
  const point = { x: bounds!.x + bounds!.width / 2, y: bounds!.y + bounds!.height / 2 };

  await page.mouse.click(point.x, point.y);
  await expect(popover).toHaveCount(0);
  await expect(quickAdd).toHaveCount(0);

  await underlyingAction.click();
  await expect(quickAdd).toBeVisible();
  await expect(quickAdd.getByRole("textbox", { name: "Task title" })).toBeFocused();
});

test("duplicates one task from its desktop context menu", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "The fine-pointer context-menu reference covers task duplication."
  );
  await gotoPlanner(page);

  const title = "Shape the day before it shapes you";
  const day = page.locator('[data-task-group="2026-07-27"]');
  await plannerTaskDetails(page, "demo-focus", title, "2026-07-27").click({ button: "right" });
  const menu = page.getByRole("menu", { name: `Actions for ${title}` });
  await menu.getByRole("menuitem", { name: "Duplicate task" }).click();

  await expect(day.locator("[data-task-id]").filter({ hasText: title })).toHaveCount(2);
  await expect(plannerActionStatus(page)).toContainText(`Duplicated ${title}`);
  await expect(plannerTask(page, "demo-focus", "2026-07-27")).toBeVisible();
});

test("uses the same reversible label state in the Planner task menu", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "The fine-pointer context-menu reference covers Planner label parity."
  );
  await gotoPlanner(page);

  const title = "Shape the day before it shapes you";
  const details = plannerTaskDetails(page, "demo-focus", title, "2026-07-27");
  await details.click();
  const inspector = plannerTaskInspector(page);
  await inspector.getByRole("button", { name: `Labels for ${title}: No labels` }).click();
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("textbox", { name: "Label name" }).fill("Deep work");
  await page.getByRole("button", { name: "Create and apply" }).click();
  await page.keyboard.press("Escape");
  await inspector.locator("[data-task-inspector-close]").click();
  await expect(inspector).toBeHidden();
  await expect(
    plannerTask(page, "demo-focus", "2026-07-27").getByText("Deep work", { exact: true })
  ).toBeVisible();

  await details.click({ button: "right" });
  const taskMenu = page.getByRole("menu", { name: `Actions for ${title}` });
  await expect(taskMenu).toHaveCount(1);
  const labelMenuTrigger = taskMenu.getByRole("menuitem", { name: "Label", exact: true });
  await expect(labelMenuTrigger).toBeEnabled();
  await labelMenuTrigger.hover();
  const labelChoice = page
    .getByRole("menu", { name: "Label", exact: true })
    .getByRole("menuitemcheckbox", { name: "Deep work" });
  await expect(labelChoice).toBeChecked();
  await labelChoice.click();
  await expect(labelChoice).not.toBeChecked();
  await labelChoice.click();
  await expect(labelChoice).toBeChecked();
});

test("enters the recycled desktop rail at its leading visible day without repagination", async ({
  page
}, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("desktop-1280"),
    "Desktop browser references own the horizontal rail focus boundary."
  );
  await gotoPlanner(page);
  await page.getByRole("button", { name: "Collapse Braindump" }).click();

  const scroller = page.locator("[data-planner-scroll-container]");
  await scroller.evaluate((element) => {
    element.scrollLeft = element.scrollWidth - element.clientWidth - 2;
  });
  await expect
    .poll(() =>
      scroller.evaluate((element) =>
        Array.from(element.querySelectorAll<HTMLElement>("[data-task-group]"))
          .map((group) => group.dataset.taskGroup)
          .find((group) => /^\d{4}-\d{2}-\d{2}$/.test(group ?? ""))
      )
    )
    .not.toBe("2026-07-27");

  const before = await scroller.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const days = Array.from(element.querySelectorAll<HTMLElement>("[data-task-group]"));
    const leadingDay = days.find((day) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day.dataset.taskGroup ?? "")) return false;
      const dayBounds = day.getBoundingClientRect();
      return dayBounds.left >= bounds.left - 1 && dayBounds.left < bounds.right - 1;
    });
    return {
      leadingDate: leadingDay?.dataset.taskGroup ?? null,
      scrollLeft: element.scrollLeft
    };
  });
  expect(before.leadingDate).not.toBeNull();

  const noticeDismissal = page.getByRole("button", { name: "Dismiss alpha notice" });
  await noticeDismissal.focus();
  await page.keyboard.press("Tab");
  await expect(
    page.locator(
      `[data-task-group="${before.leadingDate}"] [data-slot="task-composer"] [data-task-composer-title]`
    )
  ).toBeFocused();
  await expect
    .poll(() =>
      scroller.evaluate(
        (element, expected) => Math.abs(element.scrollLeft - Number(expected)),
        before.scrollLeft
      )
    )
    .toBeLessThanOrEqual(1);

  await page.keyboard.press("Shift+Tab");
  await expect(noticeDismissal).toBeFocused();
  await expect
    .poll(() =>
      scroller.evaluate(
        (element, expected) => Math.abs(element.scrollLeft - Number(expected)),
        before.scrollLeft
      )
    )
    .toBeLessThanOrEqual(1);
});

test("runs frequent actions and opens the full task menu from a focused card", async ({
  page,
  context
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers focused-task shortcut mutations and clipboard access."
  );
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: APP_URL });
  await installSoundFeedbackProbe(page);
  await gotoPlanner(page);

  const title = "Shape the day before it shapes you";
  const details = plannerTaskDetails(page, "demo-focus", title, "2026-07-27");
  await expect(details).toHaveAttribute(
    "aria-keyshortcuts",
    ". Shift+F10 E T B Shift+D Control+C Meta+C"
  );
  await details.focus();
  await page.keyboard.press("Shift+F10");
  const menu = page.getByRole("menu", { name: `Actions for ${title}` });
  await expect(menu).toBeVisible();
  const duplicateItem = menu.getByRole("menuitem", { name: /Duplicate task/ });
  await expect(duplicateItem).toContainText("⇧D");
  await expect(duplicateItem).toBeEnabled();
  await expect(menu.getByRole("menuitem", { name: /Mark complete/ })).toContainText("E");
  const copyAsMarkdown = menu.getByRole("menuitem", { name: /Copy as Markdown/ });
  await expect(copyAsMarkdown.locator('[data-slot="context-menu-shortcut"]')).toHaveText(
    /^(?:Ctrl|⌘)C$/
  );
  await menu.getByRole("menuitem", { name: "Plan", exact: true }).hover();
  await expect(
    page
      .getByRole("menu", { name: "Plan", exact: true })
      .getByRole("menuitem", { name: /Tomorrow/ })
  ).toContainText("T");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(details).toBeFocused();

  await page.keyboard.press(".");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(details).toBeFocused();

  await page.keyboard.press("Meta+c");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    `- [ ] ${title}\n    Choose the one outcome that would make today feel complete.`
  );
  await expect(plannerActionStatus(page)).toContainText("Copied 1 task as Markdown.");

  await page.keyboard.press("e");
  await expect(
    plannerTask(page, "demo-focus", "2026-07-27").getByRole("button", {
      name: `Reopen: ${title}`
    })
  ).toBeVisible();
  await expect.poll(() => soundFeedbackOscillatorCount(page)).toBe(2);
  const completedDetails = plannerTaskDetails(page, "demo-focus", title, "2026-07-27");
  await completedDetails.focus();
  await page.keyboard.press("e");
  await expect(
    plannerTask(page, "demo-focus", "2026-07-27").getByRole("button", {
      name: `Complete: ${title}`
    })
  ).toBeVisible();
  await expect(plannerActionStatus(page)).toContainText(`${title} marked incomplete.`);
  expect(await soundFeedbackOscillatorCount(page)).toBe(2);

  const reviewTitle = "Review launch notes";
  await plannerTaskDetails(page, "demo-review", reviewTitle, "2026-07-27").focus();
  await page.keyboard.press("t");
  await expect(plannerTask(page, "demo-review", "2026-07-28")).toBeVisible();
  await expect(plannerTask(page, "demo-review", "2026-07-27")).toHaveCount(0);
  await expect(plannerActionStatus(page)).toContainText(
    "Moved Review launch notes to Tuesday, July 28, 2026."
  );

  await plannerTaskDetails(page, "demo-focus", title, "2026-07-27").focus();
  await page.keyboard.press("Shift+d");
  await expect(
    page.locator('[data-task-group="2026-07-27"] [data-task-id]').filter({ hasText: title })
  ).toHaveCount(2);
  await expect(plannerActionStatus(page)).toContainText(`Duplicated ${title}`);

  await gotoPlanner(page, { readOnly: true });
  const readOnlyDetails = plannerTaskDetails(page, "demo-focus", title, "2026-07-27");
  await readOnlyDetails.focus();
  await page.keyboard.press("e");
  await expect(plannerActionStatus(page)).toContainText(
    "Task changes are unavailable in read-only mode."
  );
  await expect(
    plannerTask(page, "demo-focus", "2026-07-27").getByRole("button", {
      name: `Complete: ${title}`
    })
  ).toBeDisabled();
});

test("exposes next week's Backlog in the menu and moves a focused task with B", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers the contextual next-week Backlog command."
  );
  await gotoPlanner(page);

  const title = "Shape the day before it shapes you";
  const details = plannerTaskDetails(page, "demo-focus", title, "2026-07-27");
  await details.focus();
  await page.keyboard.press("Shift+F10");

  const menu = page.getByRole("menu", { name: `Actions for ${title}` });
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: "Plan", exact: true }).hover();
  const planMenu = page.getByRole("menu", { name: "Plan" });
  await expect(planMenu.getByRole("menuitem", { name: /In one week/ })).toHaveCount(0);
  await expect(planMenu.getByRole("menuitem", { name: /This week’s backlog/ })).toBeVisible();
  await expect(planMenu.getByRole("menuitem", { name: /Next week’s backlog/ })).toContainText("B");
  await expect(
    planMenu
      .getByRole("menuitem", { name: /Remove from plan/ })
      .locator('[data-slot="context-menu-item-icon"] svg')
  ).toHaveClass(/lucide-calendar-minus/);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(details).toBeFocused();

  await page.keyboard.press("b");
  await expect(plannerTask(page, "demo-focus", "2026-07-27")).toHaveCount(0);
  await expect(plannerActionStatus(page)).toContainText(
    "Moved Shape the day before it shapes you to Backlog for the week of August 3."
  );

  await page.getByRole("button", { name: "Go to next week" }).click();
  const movedTask = plannerTask(page, "demo-focus", "backlog:2026-08-03");
  await expect(movedTask).toBeVisible();
  await plannerTaskDetails(page, "demo-focus", title, "backlog:2026-08-03").focus();
  await page.keyboard.press("Shift+F10");
  const movedTaskMenu = page.getByRole("menu", { name: `Actions for ${title}` });
  await movedTaskMenu.getByRole("menuitem", { name: "Plan", exact: true }).hover();
  const movedPlanMenu = page.getByRole("menu", { name: "Plan" });
  await expect(movedPlanMenu.getByRole("menuitem", { name: /This week’s backlog/ })).toBeVisible();
  await expect(movedPlanMenu.getByRole("menuitem", { name: /Next week’s backlog/ })).toHaveCount(1);
});

test("chooses a custom planned date from the task context menu calendar", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers the context-menu calendar path."
  );
  await gotoPlanner(page);

  const taskId = "demo-focus";
  const title = "Shape the day before it shapes you";
  const sourceDate = "2026-07-27";
  const details = plannerTaskDetails(page, taskId, title, sourceDate);

  async function openContextMenuCalendar() {
    await details.focus();
    await page.keyboard.press("Shift+F10");
    const taskMenu = page.getByRole("menu", { name: `Actions for ${title}` });
    await taskMenu.getByRole("menuitem", { name: "Plan", exact: true }).hover();
    const planMenu = page.getByRole("menu", { name: "Plan" });
    await planMenu.getByRole("menuitem", { name: "Choose a date…" }).click();
    return page.getByRole("dialog", { name: "Choose a planned date" });
  }

  const cancellablePicker = await openContextMenuCalendar();
  await expect(cancellablePicker).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(cancellablePicker).toBeHidden();
  await expect(details).toBeFocused();

  const datePicker = await openContextMenuCalendar();
  const calendar = datePicker.getByRole("group", { name: "Choose a date" });
  await calendar.getByRole("button", { name: /next month/i }).click();
  await calendar.getByRole("button", { name: /Thursday, August 20/ }).click();

  await expect(datePicker).toBeHidden();
  await expect(plannerTask(page, taskId, sourceDate)).toHaveCount(0);
  await expect(plannerActionStatus(page)).toHaveText("Moved 1 task to Thursday, August 20, 2026.");
});

test("uses Apple shortcut notation and icons throughout the Planner task menu", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One deterministic desktop reference covers Apple shortcut notation."
  );
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "userAgentData", {
      configurable: true,
      value: { mobile: false, platform: "macOS" }
    });
  });
  await gotoPlanner(page);

  const title = "Shape the day before it shapes you";
  await page.locator('[data-planner-virtual-item="2026-07-27"]').scrollIntoViewIfNeeded();
  await plannerTaskDetails(page, "demo-focus", title, "2026-07-27").focus();
  await page.keyboard.press("Shift+F10");

  const menu = page.getByRole("menu", { name: `Actions for ${title}` });
  const menuItems = menu.getByRole("menuitem");
  await expect(menu).toBeVisible();
  for (let index = 0; index < (await menuItems.count()); index += 1) {
    await expect(
      menuItems.nth(index).locator('[data-slot="context-menu-item-icon"] svg')
    ).toHaveCount(1);
  }
  const copyAsMarkdown = menu.getByRole("menuitem", { name: /Copy as Markdown/ });
  await expect(copyAsMarkdown).toContainText("⌘C");
  await expect(copyAsMarkdown).not.toContainText("Ctrl");
});

test("keeps the rollover count visible inside the final task-card action", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);

  const task = plannerTask(page, "demo-review", "2026-07-27");
  const rollover = task.getByRole("img", { name: "Rolled over 1 time" });

  await expect(rollover).toBeVisible();
  await expect(rollover).toHaveCSS("opacity", "1");
  await expect(rollover.locator('[data-slot="task-card-rollover-value"]')).toHaveText("1");
  const order = await task.evaluate((element) => {
    const actionRegion = element.querySelector('[data-slot="task-card-actions"]');
    const indicator = element.querySelector('[data-slot="task-card-rollover-count"]');
    const planning = element.querySelector('[data-slot="task-card-planning-control"]');
    return {
      finalStandardAction: actionRegion?.lastElementChild === indicator,
      beforePlanning: Boolean(
        indicator &&
        planning &&
        indicator.compareDocumentPosition(planning) & Node.DOCUMENT_POSITION_FOLLOWING
      )
    };
  });
  expect(order).toEqual({ finalStandardAction: true, beforePlanning: true });
  expect(
    await task
      .getByRole("article")
      .evaluate((element) => element.scrollWidth <= element.clientWidth)
  ).toBe(true);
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

  await page.goto(`${APP_URL}/settings/profile`);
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
  await expect(page.getByLabel("Time zone")).toHaveValue(deviceTimezone);
  await expect(mismatch).toBeHidden();

  await page.reload();
  await expect(mismatch).toHaveCount(0);
  await expect(page.getByLabel("Time zone")).toHaveValue(deviceTimezone);
});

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
  const targetBox = await target.boundingBox();
  expect(targetBox).not.toBeNull();
  await page.mouse.move(scheduleStart.x, scheduleStart.y);
  await page.mouse.down();
  await page.mouse.move(scheduleStart.x + 12, scheduleStart.y + 8, { steps: 3 });
  await expect(taskToSchedule.locator("[data-task-drag-source-ghost]")).toBeVisible();
  await page.mouse.move(targetBox!.x + targetBox!.width / 2, targetBox!.y + targetBox!.height / 2, {
    steps: 16
  });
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
  await panel.getByRole("button", { name: "Zoom out timeline" }).click();
  await expect(panel.getByLabel("Timeline zoom 0.75 times")).toHaveText("0.75×");
  expect((await timelineCanvas.boundingBox())!.height).toBeLessThan(heightBefore);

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
    "Sorted flexible tasks for Monday, July 27, 2026 by shortest."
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
  await expect(notification).toContainText("The previous day order was restored. Try again.");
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

test("keeps the week Backlog first in the continuous dated rail", async ({ page }, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);

  await expect(page.getByRole("button", { name: "Return to Today" })).toBeVisible();
  if (isCompactLayout(page)) {
    await expect(page.getByRole("heading", { name: "Today" })).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Monday, July 27, 2026", exact: true })
    ).toContainText("1h 10m");
    await expect(
      page.getByRole("button", { name: "Tuesday, July 28, 2026", exact: true })
    ).toContainText("Tomorrow");
    await expect(
      page.getByRole("button", { name: "Wednesday, July 29, 2026", exact: true })
    ).toContainText("Wednesday");
  } else {
    await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Tomorrow" })).toBeVisible();
    await expect(
      page.locator('[data-task-group="2026-07-29"]').getByRole("heading", { name: "Wednesday" })
    ).toBeVisible();
    await expect(page.locator('[data-task-group="2026-07-27"]')).toContainText("July 27");
    await expect(
      page
        .locator('[data-task-group="2026-07-27"]')
        .getByLabel("1 hour 10 minutes remaining planned time")
    ).toHaveText("1h 10m");
    await expect(page.locator('[data-planner-virtual-item="2026-08-01"]')).toHaveAttribute(
      "data-planner-virtual-state",
      "placeholder"
    );

    const backlogInset = () => plannerGroupInset(page, "backlog:2026-07-27");
    const expectWeekAligned = async () => {
      await expect.poll(backlogInset).toBeGreaterThanOrEqual(10);
      await expect.poll(backlogInset).toBeLessThanOrEqual(14);
      await expect
        .poll(
          async () =>
            (await plannerGroupInset(page, "2026-07-27")) -
            (await plannerGroupInset(page, "backlog:2026-07-27"))
        )
        .toBeGreaterThan(250);
    };
    await expectWeekAligned();

    const scroller = page.locator("[data-planner-scroll-container]");
    await scroller.evaluate((element) => {
      element.scrollLeft += 480;
    });
    await page.reload();
    await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();
    await expectWeekAligned();

    await scroller.evaluate((element) => {
      element.scrollLeft += 480;
    });
    await page.getByRole("button", { name: "Return to Today" }).click();
    await expectWeekAligned();

    await scroller.evaluate((element) => {
      element.scrollLeft = element.scrollWidth;
    });
    await expect(page.locator('[data-task-group="2026-08-30"]')).toBeAttached();
    await expect(page.locator('[data-task-group="2026-07-27"]')).toHaveCount(0);
    await page.getByRole("button", { name: "Return to Today", exact: true }).click();
    await expect(page.locator('[data-task-group="2026-07-27"]')).toBeVisible();
    await expectWeekAligned();
  }

  await page.getByRole("button", { name: "Go to previous week" }).click();
  await expect(page.getByRole("button", { name: "Return to Today" })).toBeVisible();
  await expect(page.locator('[data-task-group="2026-07-20"]')).toBeAttached();
  await expect(page.locator('[data-task-group="2026-07-26"]')).toBeAttached();

  if (isCompactLayout(page)) {
    await expect(
      page.getByRole("button", { name: "Monday, July 20, 2026", exact: true })
    ).toHaveAttribute("aria-current", "date");
    await expect(page.locator('[data-task-group="2026-07-20"]')).toBeVisible();
  }

  await page.getByRole("button", { name: "Return to Today" }).click();
  await expect(page.getByRole("button", { name: "Return to Today" })).toBeVisible();
  await expect(page.locator('[data-task-group="2026-07-27"]')).toBeVisible();

  if (!isCompactLayout(page)) {
    const currentInset = () => plannerGroupInset(page, "backlog:2026-07-27");

    await expect.poll(currentInset).toBeGreaterThanOrEqual(10);
    await expect.poll(currentInset).toBeLessThanOrEqual(14);

    await page.getByRole("button", { name: "Hide Braindump" }).click();
    const scroller = page.locator("[data-planner-scroll-container]");
    await scroller.evaluate((element) => {
      element.scrollLeft += 480;
    });
    await page.getByRole("button", { name: "Return to Today" }).click();
    await expect.poll(currentInset).toBeGreaterThanOrEqual(10);
    await expect.poll(currentInset).toBeLessThanOrEqual(14);

    const collapseBacklog = page.getByRole("button", {
      name: "Collapse Backlog for week of July 27, 2026"
    });
    await expect(collapseBacklog).toBeVisible();
    await collapseBacklog.press("Enter");
    const showBacklog = page.getByRole("button", {
      name: "Show Backlog for week of July 27, 2026"
    });
    await expect(showBacklog).toBeFocused();
    await expect(showBacklog).toHaveAttribute("aria-expanded", "false");
    await expect
      .poll(
        async () =>
          (await plannerGroupInset(page, "2026-07-27")) -
          (await plannerGroupInset(page, "backlog:2026-07-27"))
      )
      .toBeLessThan(120);
  }
});

test("mounts Planner columns only as they approach the visible rail", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await page.goto(`${APP_URL}/planner?start=2026-07-29`);
  await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();

  const dayItem = (date: string) => page.locator(`[data-planner-virtual-item="${date}"]`);

  if (isCompactLayout(page)) {
    await expect(dayItem("2026-07-29")).toHaveAttribute("data-planner-virtual-state", "mounted");
    await expect(dayItem("2026-07-28")).toHaveAttribute(
      "data-planner-virtual-state",
      "placeholder"
    );
    await expect(
      page.locator(
        '[data-planner-virtual-item]:not([data-planner-virtual-item^="backlog:"])[data-planner-virtual-state="mounted"]'
      )
    ).toHaveCount(1);

    await page.getByRole("button", { name: "Thursday, July 30, 2026", exact: true }).click();
    await expect(dayItem("2026-07-30")).toHaveAttribute("data-planner-virtual-state", "mounted");
    await expect(dayItem("2026-07-29")).toHaveAttribute(
      "data-planner-virtual-state",
      "placeholder"
    );
    await expect(
      page.locator(
        '[data-planner-virtual-item]:not([data-planner-virtual-item^="backlog:"])[data-planner-virtual-state="mounted"]'
      )
    ).toHaveCount(1);
    return;
  }

  await expect(dayItem("backlog:2026-07-27")).toHaveAttribute(
    "data-planner-virtual-state",
    "mounted"
  );
  await expect(dayItem("2026-07-27")).toHaveAttribute("data-planner-virtual-state", "mounted");
  await expect(dayItem("2026-08-01")).toHaveAttribute("data-planner-virtual-state", "placeholder");
  await expect(dayItem("2026-08-01").locator('[data-slot="day-column"]')).toHaveCount(0);

  await dayItem("2026-08-01").scrollIntoViewIfNeeded();
  await expect(dayItem("2026-08-01")).toHaveAttribute("data-planner-virtual-state", "mounted");
  await expect(dayItem("2026-08-01").locator('[data-slot="day-column"]')).toBeVisible();
});

test("uses task presence to anchor explicit desktop week navigation", async ({
  page,
  context
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await context.addCookies([
    {
      name: WEEKLY_REVIEW_MOCK_COOKIE_NAME,
      value: "2026-07-29",
      url: APP_URL
    }
  ]);
  await page.goto(`${APP_URL}/planner?start=2026-07-29`);
  await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();

  await page.getByRole("button", { name: "Go to next week" }).click();
  if (isCompactLayout(page)) {
    await expect(
      page.getByRole("button", { name: "Monday, August 3, 2026", exact: true })
    ).toHaveAttribute("aria-current", "date");
  } else {
    await expect.poll(() => plannerGroupInset(page, "2026-08-03")).toBeGreaterThanOrEqual(10);
    await expect.poll(() => plannerGroupInset(page, "2026-08-03")).toBeLessThanOrEqual(14);
    await expect(
      page.getByRole("group", { name: "Backlog for week of August 3, 2026" })
    ).toHaveAttribute("aria-description", "No tasks in this Backlog");
  }

  await page.getByRole("button", { name: "Go to previous week" }).click();
  if (isCompactLayout(page)) {
    await expect(
      page.getByRole("button", { name: "Monday, July 27, 2026", exact: true })
    ).toHaveAttribute("aria-current", "date");
  } else {
    await expect
      .poll(() => plannerGroupInset(page, "backlog:2026-07-27"))
      .toBeGreaterThanOrEqual(10);
    await expect.poll(() => plannerGroupInset(page, "backlog:2026-07-27")).toBeLessThanOrEqual(14);
    await expect
      .poll(
        async () =>
          (await plannerGroupInset(page, "2026-07-27")) -
          (await plannerGroupInset(page, "backlog:2026-07-27"))
      )
      .toBeGreaterThan(70);
    await expect
      .poll(
        async () =>
          (await plannerGroupInset(page, "2026-07-27")) -
          (await plannerGroupInset(page, "backlog:2026-07-27"))
      )
      .toBeLessThan(120);
    await expect(
      page.getByRole("button", { name: "Show Backlog for week of July 27, 2026" })
    ).toHaveAttribute("aria-expanded", "false");
  }
});

test("returns to Today first when the current Backlog is empty", async ({ page }) => {
  test.skip(isCompactLayout(page), "Desktop Today recovery owns the continuous rail alignment.");
  await gotoPlanner(page);

  await openPlannerTaskPlanning(page, "demo-week", "Outline next week", "backlog:2026-07-27");
  await plannerTaskDayOption(page, "Today").click();
  if (await plannerTaskInspector(page).isVisible()) {
    await plannerTaskInspector(page).getByRole("button", { name: "Close" }).click();
  }
  await expect(plannerTask(page, "demo-week", "backlog:2026-07-27")).toHaveCount(0);
  await expect(plannerTask(page, "demo-week", "2026-07-27")).toBeVisible();

  await page.getByRole("button", { name: "Go to next week" }).click();
  await expect.poll(() => plannerGroupInset(page, "2026-08-03")).toBeGreaterThanOrEqual(10);
  await page.getByRole("button", { name: "Return to Today" }).click();
  await expect.poll(() => plannerGroupInset(page, "2026-07-27")).toBeGreaterThanOrEqual(10);
  await expect.poll(() => plannerGroupInset(page, "2026-07-27")).toBeLessThanOrEqual(14);
});

test("keeps an empty following-week Backlog compact until it has a task", async ({ page }) => {
  test.skip(
    isCompactLayout(page),
    "The continuous week-boundary disclosure belongs to tablet and desktop rails."
  );
  await gotoPlanner(page);

  const weekStart = "2026-08-03";
  const group = `backlog:${weekStart}`;
  const emptyBacklog = page.getByRole("group", {
    name: "Backlog for week of August 3, 2026"
  });
  await page.locator('[data-planner-virtual-item="backlog:2026-08-03"]').scrollIntoViewIfNeeded();
  await emptyBacklog.scrollIntoViewIfNeeded();
  await expect(emptyBacklog).toBeVisible();
  await expect(emptyBacklog).toHaveAttribute("aria-description", "No tasks in this Backlog");
  await expect(emptyBacklog).toContainText("Next week");
  await expect(emptyBacklog).toContainText("Backlog");
  await expect(emptyBacklog).toContainText("0m");
  await expect(
    page.getByRole("button", {
      name: "Show Backlog for week of August 3, 2026"
    })
  ).toHaveCount(0);
  await expect(
    page.getByRole("region", {
      name: "Weekly backlog for August 3, 2026 tasks"
    })
  ).toHaveCount(0);
  await expectNoAxeViolations(page, '[data-week-backlog-boundary="2026-08-03"]');

  const title = "Shape the day before it shapes you";
  const todayVirtualItem = page.locator('[data-planner-virtual-item="2026-07-27"]');
  await todayVirtualItem.evaluate((element) => {
    element.scrollIntoView({ block: "nearest", inline: "center" });
  });
  await expect(todayVirtualItem).toHaveAttribute("data-planner-virtual-state", "mounted");
  await plannerTaskDetails(page, "demo-focus", title, "2026-07-27").focus();
  await page.keyboard.press("b");
  await expect(plannerActionStatus(page)).toContainText(
    "Moved Shape the day before it shapes you to Backlog for the week of August 3."
  );

  const followingWeekVirtualItem = page.locator('[data-planner-virtual-item="backlog:2026-08-03"]');
  await followingWeekVirtualItem.evaluate((element) => {
    element.scrollIntoView({ block: "nearest", inline: "center" });
  });
  await expect(followingWeekVirtualItem).toHaveAttribute("data-planner-virtual-state", "mounted");
  const showBacklog = page.getByRole("button", {
    name: "Show Backlog for week of August 3, 2026"
  });
  await showBacklog.scrollIntoViewIfNeeded();
  await expect(showBacklog).toBeVisible();
  await expect(showBacklog).toHaveAttribute("aria-expanded", "false");
  await expect(showBacklog).toHaveAttribute(
    "aria-description",
    "45 minutes remaining planned time"
  );
  await expect(showBacklog).toContainText("Next week");
  await expect(showBacklog).toContainText("Backlog");
  await expect(showBacklog).toContainText("45m");

  await showBacklog.press("Enter");
  const collapseBacklog = page.getByRole("button", {
    name: "Collapse Backlog for week of August 3, 2026"
  });
  const backlog = page.getByRole("region", {
    name: "Weekly backlog for August 3, 2026 tasks"
  });
  await expect(backlog).toBeVisible();
  await expect(collapseBacklog).toBeFocused();
  await expect(collapseBacklog).toHaveAttribute("aria-expanded", "true");
  await expectNoAxeViolations(page, '[data-week-backlog-boundary="2026-08-03"]');

  await expect(
    plannerTask(page, "demo-focus", group).getByRole("button", {
      name: `View details for ${title}`,
      exact: true
    })
  ).toBeVisible();

  await openPlannerTaskPlanning(page, "demo-focus", title, group);
  const dayPicker = plannerTaskDayPicker(page);
  await plannerTaskDayOption(page, "Remove from plan").click();
  await expect(dayPicker).toBeHidden();
  await expect(plannerTask(page, "demo-focus", group)).toHaveCount(0);
  if (await plannerTaskInspector(page).isVisible()) {
    await plannerTaskInspector(page).getByRole("button", { name: "Close" }).click();
  }
  await expect(backlog).toBeVisible();

  await collapseBacklog.press("Enter");
  const restoredEmptyBacklog = page.getByRole("group", {
    name: "Backlog for week of August 3, 2026"
  });
  await expect(restoredEmptyBacklog).toBeFocused();
  await expect(backlog).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: "Show Backlog for week of August 3, 2026"
    })
  ).toHaveCount(0);
  await expectNoAxeViolations(page, '[data-week-backlog-boundary="2026-08-03"]');
});

test("keeps Backlog before Monday when Today is late in the week", async ({
  page,
  context
}, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("desktop-1280"),
    "Desktop browser references verify the late-week rail boundary."
  );
  await context.addCookies([
    {
      name: WEEKLY_REVIEW_MOCK_COOKIE_NAME,
      value: "2026-07-27",
      url: APP_URL
    }
  ]);
  await page.goto(`${APP_URL}/planner?start=2026-07-31`);
  await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();

  const assertWeekFirst = async () => {
    await expect
      .poll(() => plannerGroupInset(page, "backlog:2026-07-27"))
      .toBeGreaterThanOrEqual(10);
    await expect.poll(() => plannerGroupInset(page, "backlog:2026-07-27")).toBeLessThanOrEqual(14);
    await expect
      .poll(
        async () =>
          (await plannerGroupInset(page, "2026-07-27")) -
          (await plannerGroupInset(page, "backlog:2026-07-27"))
      )
      .toBeGreaterThan(70);
    await expect
      .poll(
        async () =>
          (await plannerGroupInset(page, "2026-07-27")) -
          (await plannerGroupInset(page, "backlog:2026-07-27"))
      )
      .toBeLessThan(120);
    await expect(
      page.getByRole("button", { name: "Show Backlog for week of July 27, 2026" })
    ).toHaveAttribute("aria-expanded", "false");
    await expect
      .poll(
        async () =>
          (await plannerGroupInset(page, "2026-07-31")) -
          (await plannerGroupInset(page, "2026-07-27"))
      )
      .toBeGreaterThan(1_000);
  };

  await assertWeekFirst();

  const scroller = page.locator("[data-planner-scroll-container]");
  await scroller.evaluate((element) => {
    element.scrollLeft += 480;
  });
  await page.getByRole("button", { name: "Return to Today" }).click();
  await assertWeekFirst();

  await page.getByRole("button", { name: "Hide Braindump" }).click();
  await scroller.evaluate((element) => {
    element.scrollLeft += 480;
  });
  await page.getByRole("button", { name: "Return to Today" }).click();
  await assertWeekFirst();
});

test("pans the continuous desktop rail by dragging empty board space", async ({
  page
}, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("desktop-1280"),
    "The desktop fine-pointer references own board drag panning."
  );
  await gotoPlanner(page);

  const scroller = page.locator("[data-planner-scroll-container]");
  const rangeControl = page.locator("[data-planner-range-control]");
  await expect(scroller).toHaveAttribute("data-planner-pan-enabled", "true");
  await rangeControl.focus();

  const start = await emptyDesktopPlannerPoint(page);
  expect(
    await page.evaluate(({ x, y }) => {
      const target = document.elementFromPoint(x, y);
      return target ? getComputedStyle(target).cursor : null;
    }, start)
  ).toBe("auto");
  const before = await scroller.evaluate((element) => element.scrollLeft);

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x - 12, start.y, { steps: 2 });
  await expect(scroller).toHaveAttribute("data-planner-panning", "true");
  await expect(scroller).toHaveCSS("cursor", "grabbing");
  await page.mouse.move(start.x - 140, start.y, { steps: 8 });
  await expect
    .poll(() => scroller.evaluate((element) => element.scrollLeft))
    .toBeGreaterThan(before + 100);
  await expect(rangeControl).toBeFocused();
  await page.mouse.up();
  await expect(scroller).not.toHaveAttribute("data-planner-panning", "true");

  const afterLeft = await scroller.evaluate((element) => element.scrollLeft);
  const returnStart = await emptyDesktopPlannerPoint(page);
  await page.mouse.move(returnStart.x, returnStart.y);
  await page.mouse.down();
  await page.mouse.move(returnStart.x + 100, returnStart.y, { steps: 8 });
  await expect
    .poll(() => scroller.evaluate((element) => element.scrollLeft))
    .toBeLessThan(afterLeft - 70);
  await page.mouse.up();

  const beforeClick = await scroller.evaluate((element) => element.scrollLeft);
  const clickPoint = await emptyDesktopPlannerPoint(page);
  await page.mouse.click(clickPoint.x, clickPoint.y);
  await expect.poll(() => scroller.evaluate((element) => element.scrollLeft)).toBe(beforeClick);
});

test("swipes empty mobile day space across days and week boundaries", async ({
  page
}, testInfo) => {
  test.skip(
    !runsInteractionChecks(testInfo) || !isCompactLayout(page),
    "Runs on the mobile browser references."
  );
  await gotoPlanner(page);

  const mondayButton = page.getByRole("button", {
    name: "Monday, July 27, 2026",
    exact: true
  });
  await expect(mondayButton).toHaveAttribute("aria-current", "date");
  const monday = page.locator('[data-task-group="2026-07-27"] [data-slot="day-column"]');

  await swipe(monday, -80);
  const tuesdayButton = page.getByRole("button", {
    name: "Tuesday, July 28, 2026",
    exact: true
  });
  await expect(tuesdayButton).toHaveAttribute("aria-current", "date");

  const tuesday = page.locator('[data-task-group="2026-07-28"] [data-slot="day-column"]');
  await swipe(tuesday, 80);
  await expect(mondayButton).toHaveAttribute("aria-current", "date");

  await swipe(plannerTask(page, "demo-focus").getByRole("article"), -80);
  await expect(mondayButton).toHaveAttribute("aria-current", "date");

  await swipe(plannerComposer(page, "2026-07-27"), -80);
  await expect(mondayButton).toHaveAttribute("aria-current", "date");

  await swipe(monday, 10, 90);
  await expect(mondayButton).toHaveAttribute("aria-current", "date");

  await page.getByRole("button", { name: "Sunday, August 2, 2026", exact: true }).click();
  const sunday = page.locator('[data-task-group="2026-08-02"] [data-slot="day-column"]');
  await swipe(sunday, -80);
  const nextMondayButton = page.getByRole("button", {
    name: "Monday, August 3, 2026",
    exact: true
  });
  await expect(nextMondayButton).toHaveAttribute("aria-current", "date");
  await expect(page.getByRole("button", { name: "Return to Today", exact: true })).toBeVisible();

  const nextMonday = page.locator('[data-task-group="2026-08-03"] [data-slot="day-column"]');
  await swipe(nextMonday, 80);
  await expect(
    page.getByRole("button", { name: "Sunday, August 2, 2026", exact: true })
  ).toHaveAttribute("aria-current", "date");
  await expect(page.getByRole("button", { name: "Return to Today", exact: true })).toBeVisible();
});

test("keeps mobile Today visible while Backlog stays outside weekday scrolling", async ({
  page
}, testInfo) => {
  test.skip(
    !runsInteractionChecks(testInfo) || !isCompactLayout(page),
    "Runs on the mobile browser references."
  );
  await gotoPlanner(page);
  await expect(page.locator('[data-week-backlog-boundary="2026-08-03"]')).toBeHidden();

  const planningNavigation = page.getByRole("navigation", { name: "Choose a planning list" });
  const backlog = planningNavigation.getByRole("button", {
    name: "Weekly backlog for July 27, 2026"
  });
  const dayStrip = planningNavigation.locator("[data-mobile-day-strip]");
  const today = planningNavigation.getByRole("button", {
    name: "Monday, July 27, 2026",
    exact: true
  });
  const sunday = planningNavigation.getByRole("button", {
    name: "Sunday, August 2, 2026",
    exact: true
  });

  await expect(backlog).toBeInViewport();
  await expect(backlog.locator("span").nth(1)).toHaveText("20m");
  await expect(backlog).toHaveAttribute("aria-description", "20 minutes remaining planned time");
  await expect(today).toHaveAttribute("aria-current", "date");
  const todayDate = today.locator("[data-mobile-day-date]");
  const todayTime = today.locator("[data-mobile-day-time]");
  await expect(todayDate).toHaveText("Jul 27");
  await expect(todayTime).toBeVisible();
  const todayDateBounds = await todayDate.boundingBox();
  const todayTimeBounds = await todayTime.boundingBox();
  expect(todayDateBounds).not.toBeNull();
  expect(todayTimeBounds).not.toBeNull();
  expect(todayDateBounds!.x + todayDateBounds!.width).toBeLessThanOrEqual(todayTimeBounds!.x);
  await expect(today).toBeInViewport();

  const initialBacklogLeft = await backlog.evaluate(
    (element) => element.getBoundingClientRect().left
  );
  await sunday.click();
  await expect(sunday).toHaveAttribute("aria-current", "date");
  await expect(sunday.locator("[data-mobile-day-date]")).toHaveText("Aug 2");
  await expect(sunday).toBeInViewport();
  await expect(backlog).toBeInViewport();
  await expect
    .poll(() => backlog.evaluate((element) => element.getBoundingClientRect().left))
    .toBe(initialBacklogLeft);

  await backlog.click();
  await expect(backlog).toHaveAttribute("aria-current", "page");
  await expect(sunday).not.toHaveAttribute("aria-current", "date");
  await dayStrip.evaluate((element) => {
    element.scrollLeft = 0;
  });
  await expect(backlog).toBeInViewport();

  await page.getByRole("button", { name: "Return to Today" }).click();
  await expect(today).toHaveAttribute("aria-current", "date");
  await expect(today).toBeInViewport();
  await expect(backlog).toBeInViewport();
});

test("reveals each day's task progress from the selected mobile date", async ({
  page
}, testInfo) => {
  test.skip(
    !["chromium-desktop-1280", "chromium-mobile-375"].includes(testInfo.project.name),
    "Desktop hover and mobile touch references cover the shared breakdown."
  );
  await gotoPlanner(page);
  const undurationedTitle = "Follow up without an estimate";
  const mondayComposer = page.getByRole("textbox", {
    name: "Add task to Monday, July 27, 2026"
  });
  await mondayComposer.fill(undurationedTitle);
  await mondayComposer.press("Enter");
  await expect(page.getByText(undurationedTitle, { exact: true })).toBeVisible();
  await plannerTask(page, "demo-review", "2026-07-27")
    .getByRole("button", { name: "Complete: Review launch notes" })
    .click();
  await expect(plannerActionStatus(page)).toContainText("Review launch notes marked complete.");

  if (isCompactLayout(page)) {
    const monday = page.getByRole("button", { name: "Monday, July 27, 2026", exact: true });
    const tuesday = page.getByRole("button", { name: "Tuesday, July 28, 2026", exact: true });
    const dayBounds = await monday.boundingBox();
    expect(dayBounds).not.toBeNull();
    expect(dayBounds!.width).toBeGreaterThanOrEqual(44);
    expect(dayBounds!.height).toBeGreaterThanOrEqual(44);
    await expect(monday).toHaveAttribute("aria-current", "date");
    await expect(monday).toContainText("Today");
    const mondayDate = monday.locator("[data-mobile-day-date]");
    const mondayTime = monday.locator("[data-mobile-day-time]");
    await expect(mondayDate).toHaveText("Jul 27");
    await expect(mondayTime).toHaveText("45m");
    await expect(
      page.getByRole("button", { name: "45 minutes remaining planned time" })
    ).toHaveCount(0);

    await monday.click();
    const mondayDialog = page.getByRole("dialog", { name: "Task progress" });
    await expect(mondayDialog).toContainText(
      "Monday, July 27, 2026 · 45 minutes remaining planned time"
    );
    await expect(mondayDialog.getByRole("region", { name: "Overall progress" })).toContainText(
      "1 of 3 tasks completed45m remaining"
    );
    const mondayLists = mondayDialog.getByRole("region", { name: "Lists" });
    await expect(mondayLists.locator('[data-segment="Planning"]')).toContainText(
      "Planning1/2 completed45m remaining"
    );
    await expect(mondayLists.locator('[data-segment="No list"]')).toContainText(
      "No list0/1 completed0m remaining"
    );
    await expect(
      mondayDialog.getByRole("region", { name: "Labels" }).locator('[data-segment="No labels"]')
    ).toContainText("No labels1/3 completed45m remaining");
    const mondayPriority = mondayDialog.getByRole("region", { name: "Priority" });
    await expect(mondayPriority.locator('[data-segment="high"]')).toContainText(
      "High priority0/1 completed45m remaining"
    );
    await expect(mondayPriority.locator('[data-segment="medium"]')).toContainText(
      "Medium priority1/1 completed0m remaining"
    );
    await page.keyboard.press("Escape");
    await expect(monday).toBeFocused();

    await tuesday.click();
    await expect(tuesday).toHaveAttribute("aria-current", "date");
    await expect(monday).not.toHaveAttribute("aria-current", "date");
    await page.waitForTimeout(300);
    await expect(page.getByRole("dialog", { name: "Task progress" })).toHaveCount(0);

    await tuesday.click();
    const dialog = page.getByRole("dialog", { name: "Task progress" });
    await expect(dialog).toContainText(
      "Tuesday, July 28, 2026 · 30 minutes remaining planned time"
    );
    await expect(dialog.getByRole("region", { name: "Overall progress" })).toContainText(
      "0 of 1 task completed30m remaining"
    );
    await expect(
      dialog.getByRole("region", { name: "Lists" }).locator('[data-segment="Planning"]')
    ).toContainText("Planning0/1 completed30m remaining");
    await expect(
      dialog.getByRole("region", { name: "Priority" }).locator('[data-segment="low"]')
    ).toContainText("Low priority0/1 completed30m remaining");
    await expect(
      dialog.getByRole("region", { name: "Labels" }).locator('[data-segment="No labels"]')
    ).toContainText("No labels0/1 completed30m remaining");
    await page.keyboard.press("Escape");
    await expect(tuesday).toBeFocused();
    await expectNoDocumentOverflow(page);
    return;
  }

  const mondayTotal = page
    .locator('[data-task-group="2026-07-27"]')
    .getByRole("button", { name: "45 minutes remaining planned time" });
  await mondayTotal.hover();
  const dialog = page.getByRole("dialog", { name: "Task progress" });
  await expect(dialog).toContainText("Monday, July 27, 2026 · 45 minutes remaining planned time");
  await expect(dialog.getByRole("region", { name: "Overall progress" })).toContainText(
    "1 of 3 tasks completed45m remaining"
  );
  await expect(
    dialog.getByRole("region", { name: "Lists" }).locator('[data-segment="Planning"]')
  ).toContainText("Planning1/2 completed45m remaining");
  await expect(
    dialog.getByRole("region", { name: "Labels" }).locator('[data-segment="No labels"]')
  ).toContainText("No labels1/3 completed45m remaining");
  const priority = dialog.getByRole("region", { name: "Priority" });
  await expect(priority.locator('[data-segment="high"]')).toContainText(
    "High priority0/1 completed45m remaining"
  );
  await expect(priority.locator('[data-segment="medium"]')).toContainText(
    "Medium priority1/1 completed0m remaining"
  );

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await mondayTotal.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(mondayTotal).toBeFocused();
});

test("connects the sticky mobile planning strip directly to the app header", async ({
  page
}, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("mobile-375"),
    "Each mobile browser engine verifies the connected navigation stack."
  );
  await gotoPlanner(page);

  const notice = page.getByRole("complementary", { name: "Alpha notice" });
  if (await notice.isVisible()) {
    await notice.getByRole("button", { name: "Dismiss alpha notice" }).click();
    await expect(notice).toHaveCount(0);
  }

  const header = page.locator("header").first();
  const planningNavigation = page.getByRole("navigation", { name: "Choose a planning list" });
  await expect(header).toHaveCSS("position", "sticky");
  await expect(planningNavigation).toHaveCSS("position", "sticky");
  await expect(planningNavigation).toHaveCSS("border-top-width", "0px");

  const [headerBox, planningBox] = await Promise.all([
    header.boundingBox(),
    planningNavigation.boundingBox()
  ]);
  expect(headerBox).not.toBeNull();
  expect(planningBox).not.toBeNull();
  expect(Math.abs(planningBox!.y - (headerBox!.y + headerBox!.height))).toBeLessThanOrEqual(1);
  await expectNoDocumentOverflow(page);
});

test("persists a Braindump capture in the isolated mock planner", async ({ page }, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);
  await openBraindumpOnCompactLayout(page);

  const capture = plannerComposer(page, "braindump").getByRole("textbox", {
    name: "Add task to Braindump"
  });
  const composer = plannerComposer(page, "braindump");
  const initialCaptureHeight = (await capture.boundingBox())!.height;
  await capture.fill(
    "Prepare the detailed customer review before the afternoon planning call with the complete project team"
  );
  expect((await capture.boundingBox())!.height).toBeGreaterThan(initialCaptureHeight);
  await capture.press("Escape");
  await capture.fill("Bring the library book");
  await expect(composer.getByRole("button", { name: "Priority: No priority" })).toBeVisible();
  await expect(composer.getByRole("button", { name: "Planned time: Not set" })).toBeVisible();
  await expect(
    composer.getByRole("combobox", { name: "List for new task: No list" })
  ).toBeVisible();
  await expect(
    composer.getByRole("button", { name: "Due date for new task: Not set" })
  ).toBeVisible();
  await expect(
    composer.getByRole("button", { name: "Labels for new task: No labels" })
  ).toBeVisible();
  await capture.press("Enter");
  await expect(capture).toHaveValue("");
  await expect(capture).toBeFocused();
  const capturedTask = page.getByRole("complementary", { name: "Braindump" }).getByRole("button", {
    name: "View details for Bring the library book",
    exact: true
  });
  await expect(capturedTask).toBeVisible();

  await page.reload();
  await openBraindumpOnCompactLayout(page);
  await expect(capturedTask).toBeVisible();
});

test("restores unfinished contextual and Quick Add values after refresh", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers owner-bound IndexedDB draft recovery."
  );
  await gotoPlanner(page);

  const composer = plannerComposer(page, "braindump");
  const contextualTitle = composer.getByRole("textbox", { name: "Add task to Braindump" });
  await contextualTitle.fill("Prepare the partner briefing");
  await composer.getByRole("button", { name: "Priority: No priority" }).click();
  await page.getByRole("button", { name: "High priority", exact: true }).click();
  await composer.getByRole("button", { name: "Planned time: Not set" }).click();
  await page.getByRole("button", { name: "30m", exact: true }).click();
  await composer.getByRole("combobox", { name: "List for new task: No list" }).click();
  await page.getByRole("option", { name: "Planning" }).click();

  await page.keyboard.press("q");
  const quickAdd = page.getByRole("dialog", { name: "Quick Add" });
  await quickAdd.getByRole("textbox", { name: "Task title" }).fill("Send the final agenda");
  await quickAdd.getByRole("button", { name: "Add details" }).click();
  await quickAdd.getByRole("combobox", { name: "Priority" }).click();
  await page.getByRole("option", { name: "Medium" }).click();
  await quickAdd.getByRole("button", { name: "Close Quick Add" }).click();

  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<string[]>((resolve, reject) => {
            const request = indexedDB.open("uredan-planner-replica-v1");
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
              const database = request.result;
              const transaction = database.transaction("meta", "readonly");
              const records = transaction.objectStore("meta").getAll();
              records.onerror = () => reject(records.error);
              records.onsuccess = () => {
                const keys = records.result.flatMap((record) =>
                  Object.keys(record.taskCreationDrafts ?? {})
                );
                database.close();
                resolve(keys.sort());
              };
            };
          })
      )
    )
    .toEqual(["contextual:braindump", "quick-add"]);

  await page.reload();
  await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();
  const restoredComposer = plannerComposer(page, "braindump");
  await expect(
    restoredComposer.getByRole("textbox", { name: "Add task to Braindump" })
  ).toHaveValue("Prepare the partner briefing");
  await expect(
    restoredComposer.getByRole("button", { name: "Priority: High priority" })
  ).toBeVisible();
  await expect(
    restoredComposer.getByRole("button", { name: "Planned time: 30 minutes" })
  ).toBeVisible();
  await expect(
    restoredComposer.getByRole("combobox", { name: "List for new task: Planning" })
  ).toBeVisible();

  await page.keyboard.press("q");
  const restoredQuickAdd = page.getByRole("dialog", { name: "Quick Add" });
  await expect(restoredQuickAdd.getByRole("textbox", { name: "Task title" })).toHaveValue(
    "Send the final agenda"
  );
  await expect(restoredQuickAdd.getByRole("combobox", { name: "Priority" })).toHaveText("medium");
});

test("keeps completed Braindump thoughts collapsed and reopens them in place", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  const verifiesMobileSound = testInfo.project.name.endsWith("mobile-375");
  if (verifiesMobileSound) {
    await installSoundFeedbackProbe(page);
  }
  await gotoPlanner(page);
  await openBraindumpOnCompactLayout(page);

  const braindump = page.getByRole("complementary", { name: "Braindump" });
  await braindump.getByRole("button", { name: "Complete: Book the dentist appointment" }).click();
  if (verifiesMobileSound) {
    await expect.poll(() => soundFeedbackOscillatorCount(page)).toBe(2);
  }
  const completed = braindump.getByRole("button", { name: "Completed, 1" });
  await expect(completed).toHaveAttribute("aria-expanded", "false");
  await expect(
    braindump.getByRole("button", {
      name: "View details for Book the dentist appointment",
      exact: true
    })
  ).toHaveCount(0);

  await completed.click();
  await braindump.getByRole("button", { name: "Reopen: Book the dentist appointment" }).click();
  await expect(
    braindump.getByRole("button", {
      name: "View details for Book the dentist appointment",
      exact: true
    })
  ).toBeVisible();
});

test("collapses and restores the desktop Braindump without changing the planner scroll anchor", async ({
  page
}, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("desktop-1280"),
    "The desktop reference owns the collapsible left rail."
  );
  await gotoPlanner(page);

  const scroller = page.locator("[data-planner-scroll-container]");
  const planner = page.getByRole("region", { name: "Weekly planner" });
  const braindump = page.getByRole("complementary", { name: "Braindump" });
  const toggle = page.getByRole("button", { name: "Hide Braindump" });
  await expect(toggle.locator("[data-braindump-toggle-icon]")).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(braindump).toHaveAttribute("data-slot", "side-panel");
  await expect(braindump).toHaveAttribute("data-side", "left");
  await expect(
    braindump
      .getByRole("button", { name: "Collapse Braindump" })
      .locator("[data-side-panel-collapse-icon='left']")
  ).toBeVisible();
  const before = await scroller.evaluate((element) => element.scrollLeft);
  const plannerBefore = await planner.boundingBox();
  expect(plannerBefore).not.toBeNull();

  await page.getByRole("button", { name: "Collapse Braindump" }).click();
  const restore = page.getByRole("button", { name: "Show Braindump" });
  await expect(restore).toBeFocused();
  await expect(restore).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("complementary", { name: "Braindump" })).toHaveCount(0);
  await expect
    .poll(async () => {
      const plannerAfter = await planner.boundingBox();
      if (!plannerAfter || !plannerBefore) return null;
      return plannerBefore.x - plannerAfter.x;
    })
    .toBeGreaterThan(300);
  await expect.poll(() => scroller.evaluate((element) => element.scrollLeft)).toBe(before);

  await restore.click();
  await expect(page.getByRole("complementary", { name: "Braindump" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Hide Braindump" })).toBeFocused();
  await expect.poll(() => scroller.evaluate((element) => element.scrollLeft)).toBe(before);
});

test("keeps planner and global Quick Add captures durable through reconnect and reload", async ({
  page,
  context
}, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("desktop-1280"),
    "The desktop browser references prove offline transitions."
  );
  await gotoPlanner(page);
  await context.setOffline(true);

  const capture = plannerComposer(page, "2026-07-27").getByRole("textbox", {
    name: "Add task to Monday"
  });
  await capture.fill("Draft the train agenda");
  await capture.press("Enter");

  await expect(
    page.locator('[data-task-group="2026-07-27"]').getByRole("button", {
      name: "View details for Draft the train agenda",
      exact: true
    })
  ).toBeVisible();
  await expect(
    page.getByText("Offline · Your saved tasks are available on this device.")
  ).toBeVisible();

  await capture.press("Tab");
  await page.keyboard.press("q");
  const quickAdd = page.getByRole("dialog", { name: "Quick Add" });
  const quickTitle = quickAdd.getByRole("textbox", { name: "Task title" });
  await expect(quickTitle).toBeFocused();
  await quickTitle.fill("Captured offline from anywhere");
  await quickAdd.getByRole("button", { name: "Queue task" }).click();
  await quickAdd.getByRole("button", { name: "Close Quick Add" }).click();
  await expect(
    page.getByRole("complementary", { name: "Braindump" }).getByRole("button", {
      name: "View details for Captured offline from anywhere",
      exact: true
    })
  ).toBeVisible();

  await context.setOffline(false);
  await expect(
    page.getByText("Offline · Your saved tasks are available on this device.")
  ).toBeHidden();
  await page.reload();
  await expect(
    page.locator('[data-task-group="2026-07-27"]').getByRole("button", {
      name: "View details for Draft the train agenda",
      exact: true
    })
  ).toBeVisible();
  await expect(
    page.getByRole("complementary", { name: "Braindump" }).getByRole("button", {
      name: "View details for Captured offline from anywhere",
      exact: true
    })
  ).toBeVisible();
});

test("opens the same anchored Quick Add from New task and Q without stealing editable keystrokes", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);

  const quickAdd = page.getByRole("dialog", { name: "Quick Add" });
  if (!isCompactLayout(page)) {
    const taskButton = page.getByRole("button", { name: "New task" });
    await taskButton.click();
    await expect(quickAdd).toBeVisible();
    const [triggerBounds, popupBounds] = await Promise.all([
      taskButton.boundingBox(),
      quickAdd.boundingBox()
    ]);
    expect(triggerBounds).not.toBeNull();
    expect(popupBounds).not.toBeNull();
    expect(
      Math.abs(popupBounds!.y - (triggerBounds!.y + triggerBounds!.height + 8))
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(popupBounds!.x + popupBounds!.width - (triggerBounds!.x + triggerBounds!.width))
    ).toBeLessThanOrEqual(1);
    await quickAdd.getByRole("button", { name: "Close Quick Add" }).click();
  }

  await page.keyboard.press("q");
  await expect(quickAdd).toBeVisible();
  const quickTitle = quickAdd.getByRole("textbox", { name: "Task title" });
  await expect(quickTitle).toBeFocused();
  await quickTitle.fill("Retain this capture");
  const accountMenuTrigger = page.getByRole("button", { name: /Open account menu/ });
  const accountMenuTriggerBox = await accountMenuTrigger.boundingBox();
  expect(accountMenuTriggerBox).not.toBeNull();
  await page.mouse.click(
    accountMenuTriggerBox!.x + accountMenuTriggerBox!.width / 2,
    accountMenuTriggerBox!.y + accountMenuTriggerBox!.height / 2
  );
  await expect(quickAdd).toHaveCount(0);
  await expect(page.getByRole("menu")).toHaveCount(0);

  await page.keyboard.press("q");
  await expect(quickAdd).toBeVisible();
  await expect(quickTitle).toHaveValue("Retain this capture");
  await quickTitle.fill("");
  await quickTitle.fill("Captured from anywhere");
  await quickTitle.press("Enter");
  await expect(quickTitle).toHaveValue("");
  await quickAdd.getByRole("button", { name: "Close Quick Add" }).click();

  await openBraindumpOnCompactLayout(page);
  await expect(
    page.getByRole("button", {
      name: "View details for Captured from anywhere",
      exact: true
    })
  ).toBeVisible();

  const contextualTitle = plannerComposer(page, "braindump").getByRole("textbox", {
    name: "Add task to Braindump"
  });
  await contextualTitle.fill("");
  await contextualTitle.press("q");
  await expect(contextualTitle).toHaveValue("q");
  await expect(quickAdd).toBeHidden();
});

test("focuses contextual capture and opens created task details in a responsive dialog", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);

  const composer = plannerComposer(page, "2026-07-27");
  const title = composer.getByRole("textbox", {
    name: "Add task to Monday, July 27, 2026"
  });
  await title.click();
  await expect(title).toBeFocused();
  await expect(
    composer.getByRole("button", { name: "Add task to Monday, July 27, 2026" })
  ).toHaveCount(0);

  await title.fill("A draft that should clear");
  await expect(
    composer.getByRole("button", { name: "Add task to Monday, July 27, 2026" })
  ).toBeVisible();
  await title.press("Escape");
  await expect(title).toHaveValue("");
  await expect(title).not.toBeFocused();
  await expect(
    composer.getByRole("button", { name: "Add task to Monday, July 27, 2026" })
  ).toHaveCount(0);

  await title.click();
  await title.fill("Capture from the contextual composer");
  await composer.getByRole("button", { name: "Add task to Monday, July 27, 2026" }).click();
  await expect(title).toHaveValue("");
  await expect(title).toBeFocused();
  await expect(
    composer.getByRole("button", { name: "Add task to Monday, July 27, 2026" })
  ).toHaveCount(0);
  await expect(
    page.locator('[data-task-group="2026-07-27"]').getByRole("button", {
      name: "View details for Capture from the contextual composer",
      exact: true
    })
  ).toBeVisible();
  await title.fill("Outline the launch brief");
  await title.press("Control+Enter");

  const inspector = plannerTaskInspector(page);
  await expect(inspector).toBeVisible();
  await expect(inspector).toHaveAccessibleName("Task details");
  await expect(inspector.getByRole("textbox", { name: "Task", exact: true })).toHaveValue(
    "Outline the launch brief"
  );
  const detailsDialog = page.getByRole("dialog", {
    name: "Task details for Outline the launch brief"
  });
  await expect(detailsDialog).toBeVisible();
  await expect(detailsDialog).toHaveAttribute("aria-modal", "true");
  const detailsBounds = await detailsDialog.boundingBox();
  expect(detailsBounds).not.toBeNull();
  if (isCompactLayout(page)) {
    expect(detailsBounds).toMatchObject({ x: 0, y: 0, width: 375 });
  } else {
    expect(detailsBounds!.x).toBeGreaterThan(0);
    expect(detailsBounds!.width).toBeLessThan(page.viewportSize()!.width);
  }

  const close = inspector.getByRole("button", {
    name: isCompactLayout(page) ? "Back" : "Close"
  });
  await expect(close).toBeFocused();
  await close.click();
  const createdTaskBody = page.getByRole("button", {
    name: "View details for Outline the launch brief",
    exact: true
  });
  const createdTaskCard = createdTaskBody.locator("xpath=ancestor::*[@data-task-id][1]");
  await expect(createdTaskCard.locator(":focus")).toHaveCount(1);
});

test("renders Markdown task text and applies selected smart capture directives", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers the shared Markdown and directive flow."
  );
  await gotoPlanner(page);

  const existingTitle = "Shape the day before it shapes you";
  await plannerTaskDetails(page, "demo-focus", existingTitle, "2026-07-27").click();
  const existingInspector = plannerTaskInspector(page);
  await existingInspector
    .getByRole("button", { name: `Labels for ${existingTitle}: No labels` })
    .click();
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("textbox", { name: "Label name" }).fill("Deep work");
  await page.getByRole("button", { name: "Create and apply" }).click();
  await page.keyboard.press("Escape");
  await existingInspector.locator("[data-task-inspector-close]").click();

  const composer = plannerComposer(page, "2026-07-27");
  const title = composer.getByRole("textbox", {
    name: "Add task to Monday, July 27, 2026"
  });
  await title.click();
  await title.pressSequentially("Publish **launch** at https://example.com/really/long/path #pla");
  await expect(page.getByRole("option", { name: "Planning, List" })).toBeVisible();
  await title.press("Enter");
  await expect(title).toHaveValue("Publish **launch** at https://example.com/really/long/path ");

  await title.pressSequentially("@deep");
  await expect(page.getByRole("option", { name: "Deep work, Label" })).toBeVisible();
  await title.press("Enter");
  await expect(
    composer.getByRole("button", { name: "Labels for new task: Deep work" })
  ).toBeVisible();

  await title.pressSequentially("!h");
  await expect(page.getByRole("option", { name: "High, Priority" })).toBeVisible();
  await title.press("Enter");
  await expect(composer.getByRole("button", { name: "Priority: High priority" })).toBeVisible();

  await title.pressSequentially("!help");
  await expect(page.getByRole("listbox", { name: "Task property suggestions" })).toHaveCount(0);
  const rawTitle = "Publish **launch** at https://example.com/really/long/path !help";
  await expect(title).toHaveValue(rawTitle);
  await composer.getByRole("button", { name: "Add task to Monday, July 27, 2026" }).click();

  const details = page.getByRole("button", { name: `View details for ${rawTitle}` });
  const card = details.locator("xpath=ancestor::*[@data-task-id][1]");
  await expect(card.getByText("launch", { exact: true })).toHaveJSProperty("tagName", "STRONG");
  const taskLink = card.getByRole("link", { name: /example\.com\/really/ });
  await expect(taskLink).toHaveText("example.com/really…");
  await expect(taskLink).toHaveAttribute("href", "https://example.com/really/long/path");
  await expect(taskLink).toHaveAttribute("target", "_blank");

  await details.focus();
  await details.press("Enter");
  const inspector = plannerTaskInspector(page);
  const toolbar = inspector.getByRole("toolbar", { name: "Notes formatting" });
  await expect(toolbar).toBeVisible();
  const notes = inspector.getByRole("textbox", { name: /^Notes/ });
  const editorSurface = notes.locator("xpath=ancestor::*[@data-slot='markdown-editor'][1]");
  const editorBody = editorSurface.locator('[data-slot="markdown-editor-body"]');
  await expect(inspector.locator('[data-placeholder]:not([data-placeholder=""])')).toHaveCount(0);
  await expect(editorBody).toHaveCSS("min-height", "72px");
  await expect(editorBody).toHaveCSS("max-height", "288px");
  await expect(editorBody).toHaveCSS("overflow-y", "auto");
  const emptyEditorBodyBox = await editorBody.boundingBox();
  expect(emptyEditorBodyBox).not.toBeNull();
  await page.mouse.click(
    emptyEditorBodyBox!.x + emptyEditorBodyBox!.width / 2,
    emptyEditorBodyBox!.y + emptyEditorBodyBox!.height - 8
  );
  await expect(notes).toBeFocused();
  await expect(toolbar).toHaveCSS("border-bottom-width", "0px");
  await expect(notes).toHaveCSS("outline-style", "none");
  await expect(editorSurface).not.toHaveCSS("box-shadow", "none");
  const toolbarIconStyles = await toolbar.locator("button.bn-button svg").evaluateAll((icons) =>
    icons.map((icon) => {
      const bounds = icon.getBoundingClientRect();
      return {
        width: bounds.width,
        height: bounds.height,
        strokeWidth: getComputedStyle(icon).strokeWidth
      };
    })
  );
  expect(toolbarIconStyles.length).toBeGreaterThan(0);
  expect(new Set(toolbarIconStyles.map((icon) => icon.width))).toEqual(new Set([16]));
  expect(new Set(toolbarIconStyles.map((icon) => icon.height))).toEqual(new Set([16]));
  expect(new Set(toolbarIconStyles.map((icon) => icon.strokeWidth))).toEqual(new Set(["2px"]));
  await notes.pressSequentially("## Ready");
  await notes.press("Enter");
  await notes.pressSequentially("- [ ] Verify **formatted** notes");
  await expect
    .poll(async () => (await editorBody.boundingBox())?.height ?? 0)
    .toBeGreaterThan(emptyEditorBodyBox!.height);
  expect((await editorBody.boundingBox())!.height).toBeLessThanOrEqual(288);
  await expect(inspector.getByRole("heading", { name: "Ready" })).toBeVisible();
  await expect(inspector.getByText("formatted", { exact: true })).toHaveJSProperty(
    "tagName",
    "STRONG"
  );
  const editorChecklistItem = inspector.getByRole("checkbox", {
    name: "Mark complete: Verify formatted notes"
  });
  await expect(editorChecklistItem).not.toBeChecked();
  await editorChecklistItem.click();
  await expect(
    inspector.getByRole("checkbox", { name: "Mark incomplete: Verify formatted notes" })
  ).toBeChecked();
  await notes.blur();
  await inspector.locator("[data-task-inspector-close]").click();
  const reopenedDetails = page.getByRole("button", { name: `View details for ${rawTitle}` });
  await reopenedDetails.focus();
  await reopenedDetails.press("Enter");
  const reopenedInspector = plannerTaskInspector(page);
  await expect(reopenedInspector.getByRole("heading", { name: "Ready" })).toBeVisible();
  await expect(reopenedInspector.getByText("formatted", { exact: true })).toHaveJSProperty(
    "tagName",
    "STRONG"
  );
  await expect(
    reopenedInspector.getByRole("checkbox", { name: "Mark incomplete: Verify formatted notes" })
  ).toBeChecked();
});

test("inserts contextual day and Braindump captures directly below their composers", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers the shared contextual capture order."
  );
  await gotoPlanner(page);

  const dayComposer = plannerComposer(page, "2026-07-27").getByRole("textbox", {
    name: "Add task to Monday, July 27, 2026"
  });
  await dayComposer.fill("Newest day task");
  await dayComposer.press("Enter");
  const dayTasks = page
    .locator('[data-task-group="2026-07-27"]')
    .locator('[data-task-id]:not([aria-hidden="true"])');
  await expect(dayTasks.nth(0)).toContainText("Newest day task");

  const braindumpComposer = plannerComposer(page, "braindump").getByRole("textbox", {
    name: "Add task to Braindump"
  });
  await braindumpComposer.fill("Newest Braindump task");
  await braindumpComposer.press("Enter");
  const braindumpTasks = page
    .locator('[data-task-group="braindump"]')
    .locator('[data-task-id]:not([aria-hidden="true"])');
  await expect(braindumpTasks.nth(0)).toContainText("Newest Braindump task");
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

test("edits task details inline by keyboard and restores focus on close", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);

  const taskCard = plannerTask(page, "demo-focus", "2026-07-27");
  const taskBody = plannerTaskDetails(
    page,
    "demo-focus",
    "Shape the day before it shapes you",
    "2026-07-27"
  );
  await taskBody.focus();
  await taskBody.press("Enter");

  const inspector = plannerTaskInspector(page);
  await expect(inspector).toBeVisible();
  await expect(inspector).toHaveAccessibleName("Task details");
  await expect(taskCard.locator('button[aria-pressed="true"]')).toHaveCount(1);
  const close = inspector.getByRole("button", {
    name: isCompactLayout(page) ? "Back" : "Close"
  });
  await expect(close).toBeFocused();
  await expect(
    inspector.getByRole("button", {
      name: "Priority for Shape the day before it shapes you: High priority"
    })
  ).toContainText("High priority");
  await expect(
    inspector.getByRole("button", {
      name: "Planned time for Shape the day before it shapes you: 45 minutes"
    })
  ).toContainText("45 minutes");
  await close.press("Tab");

  const title = inspector.getByRole("textbox", { name: "Task", exact: true });
  await expect(title).toBeFocused();
  await title.fill("A title that should be reverted");
  await title.press("Escape");
  await expect(title).toHaveValue("Shape the day before it shapes you");
  await expect(title).toBeFocused();

  await title.fill("Shape the launch plan");
  await title.press("Enter");

  await expect(inspector.getByText("Saved", { exact: true })).toBeVisible();
  await expect(title).toHaveValue("Shape the launch plan");
  await expect(page.getByRole("dialog", { name: "Edit task" })).toHaveCount(0);

  const scheduledTime = inspector.getByLabel("Scheduled time");
  await expect(scheduledTime).toBeEnabled();
  await expect(scheduledTime).toHaveValue("");
  await scheduledTime.fill("09:30");
  await scheduledTime.press("Tab");
  await expect(inspector.getByText("Saved", { exact: true })).toBeVisible();
  await expect(taskCard.locator('[data-slot="task-card-start-time"]')).toHaveText("09:30");
  await scheduledTime.fill("");
  await scheduledTime.press("Tab");
  await expect(inspector.getByText("Saved", { exact: true })).toBeVisible();
  await expect(taskCard.locator('[data-slot="task-card-start-time"]')).toHaveCount(0);
  await scheduledTime.fill("09:30");
  await scheduledTime.press("Tab");
  await expect(inspector.getByText("Saved", { exact: true })).toBeVisible();

  await inspector.getByRole("button", { name: "Set due date" }).click();
  await page.getByRole("button", { name: "Tomorrow", exact: true }).click();
  await expect(
    inspector.getByRole("button", { name: "Set due date: Tomorrow", exact: true })
  ).toBeVisible();
  const dueTime = inspector.getByLabel("Due time");
  await dueTime.fill("09:30");
  await dueTime.press("Tab");
  await expect(inspector.getByText("Saved", { exact: true })).toBeVisible();

  await close.click();
  await expect(inspector).toBeHidden();
  const renamedTask = plannerTaskDetails(page, "demo-focus", "Shape the launch plan");
  await expect(renamedTask).toBeVisible();
  await expect(taskCard.locator('[data-slot="task-card-start-time"]')).toHaveText("09:30");
  await expect(taskCard.locator(":focus")).toHaveCount(1);
});

test("completes and reopens a task without closing task details", async ({ page }, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);

  const title = "Shape the day before it shapes you";
  const card = plannerTask(page, "demo-focus", "2026-07-27");
  await plannerTaskDetails(page, "demo-focus", title, "2026-07-27").click();

  const inspector = plannerTaskInspector(page);
  const dialog = page.getByRole("dialog", { name: `Task details for ${title}` });
  const complete = inspector.getByRole("button", { name: "Complete task" });
  await expect(complete).toBeEnabled();
  await complete.click();

  const reopen = inspector.getByRole("button", { name: "Reopen task" });
  await expect(dialog).toBeVisible();
  await expect(reopen).toBeFocused();
  await expect(inspector.getByRole("button", { name: `Status for ${title}: Done` })).toBeVisible();

  await reopen.click();
  await expect(dialog).toBeVisible();
  await expect(inspector.getByRole("button", { name: "Complete task" })).toBeFocused();
  await expect(inspector.getByRole("button", { name: `Status for ${title}: New` })).toBeVisible();
  await inspector.getByRole("button", { name: isCompactLayout(page) ? "Back" : "Close" }).click();
  await expect(card.getByRole("button", { name: `Complete: ${title}` })).toBeVisible();
});

test("keeps task details open when completion fails", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop browser reference verifies the scoped failure state."
  );
  await gotoPlanner(page, { failMutations: true });

  const title = "Shape the day before it shapes you";
  await plannerTaskDetails(page, "demo-focus", title, "2026-07-27").click();
  const inspector = plannerTaskInspector(page);
  await inspector.getByRole("button", { name: "Complete task" }).click();

  await expect(page.getByRole("dialog", { name: `Task details for ${title}` })).toBeVisible();
  await expect(inspector.getByText("The task could not be completed. Try again.")).toBeVisible();
  await expect(inspector.getByRole("button", { name: "Complete task" })).toBeFocused();
  await expect(appNotification(page, "Task wasn’t changed")).toHaveCount(0);
});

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

  const listControl = plannerTask(page, "demo-focus", "2026-07-27").getByRole("combobox", {
    name: "List for Shape the day before it shapes you: No list"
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

  const task = plannerTask(page, "demo-focus", "2026-07-27");
  const listControl = task.getByRole("combobox", {
    name: "List for Shape the day before it shapes you: No list"
  });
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
  await expectNoAxeViolations(page, '[data-task-id="demo-focus"]');
});

test("task URL navigation makes Back close details before leaving the planner", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await page.goto(`${APP_URL}/offline`);
  await gotoPlanner(page);

  const plannerUrl = page.url();
  const historyBeforeOpen = await page.evaluate(() => ({
    length: window.history.length,
    state: window.history.state as unknown
  }));
  const taskCard = plannerTask(page, "demo-focus", "2026-07-27");
  const taskBody = plannerTaskDetails(
    page,
    "demo-focus",
    "Shape the day before it shapes you",
    "2026-07-27"
  );
  await taskBody.click();

  const inspector = plannerTaskInspector(page);
  await expect(inspector).toBeVisible();
  const taskUrl = new URL(plannerUrl);
  taskUrl.searchParams.set("task", "demo-focus");
  await expect(page).toHaveURL(taskUrl.href);
  const historyAfterOpen = await page.evaluate(() => ({
    length: window.history.length,
    state: window.history.state as unknown
  }));
  expect({ historyAfterOpen, historyBeforeOpen }).toMatchObject({
    historyAfterOpen: {
      length: historyBeforeOpen.length + 1,
      state: { __uredanTaskInspector: { taskId: "demo-focus" } }
    }
  });
  const title = inspector.getByRole("textbox", { name: "Task", exact: true });
  await title.fill("Shape the day without losing the draft");
  await page.evaluate(() => window.history.back());

  await expect(page).toHaveURL(plannerUrl);
  await expect(inspector).toBeHidden();
  await expect(
    plannerTaskDetails(page, "demo-focus", "Shape the day without losing the draft")
  ).toBeVisible();
  await expect(taskCard.locator(":focus")).toHaveCount(1);

  await page.evaluate(() => window.history.forward());
  await expect(page).toHaveURL(taskUrl.href);
  await expect(inspector).toBeVisible();
  const close = inspector.getByRole("button", {
    name: isCompactLayout(page) ? "Back" : "Close"
  });
  await expect(close).toBeFocused();

  await close.click();
  await expect(inspector).toBeHidden();
  await expect(page).toHaveURL(plannerUrl);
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

  await page.goBack();
  await expect(page).toHaveURL(`${APP_URL}/offline`);

  await page.goto(taskUrl.href);
  await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();
  await expect(plannerTaskInspector(page)).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(plannerUrl);
  await expect(plannerTaskInspector(page)).toBeHidden();
  await page.goBack();
  await expect(page).toHaveURL(`${APP_URL}/offline`);
});

test("keeps the scrolled desktop Planner day in the URL through refresh and one Back step", async ({
  page
}, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("desktop-1280"),
    "The desktop reference owns the horizontal day rail."
  );
  await gotoPlanner(page);
  const entryUrl = page.url();

  await scrollPlannerToLeadingDay(page, "2026-07-30");
  await expect(page).toHaveURL(`${APP_URL}/planner?start=2026-07-27&date=2026-07-30`);
  const historyAfterFirstScroll = await page.evaluate(() => window.history.length);

  await scrollPlannerToLeadingDay(page, "2026-07-31");
  await expect(page).toHaveURL(`${APP_URL}/planner?start=2026-07-27&date=2026-07-31`);
  expect(await page.evaluate(() => window.history.length)).toBe(historyAfterFirstScroll);

  await page.reload();
  await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();
  await expect(page).toHaveURL(`${APP_URL}/planner?start=2026-07-27&date=2026-07-31`);
  await expect.poll(() => plannerGroupInset(page, "2026-07-31")).toBeGreaterThanOrEqual(10);
  await expect.poll(() => plannerGroupInset(page, "2026-07-31")).toBeLessThanOrEqual(14);

  await page.goBack();
  await expect(page).toHaveURL(entryUrl);
  await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();
  await expect(page.locator('[data-planner-alignment-group="backlog:2026-07-27"]')).toBeVisible();
  await expect.poll(() => plannerGroupInset(page, "backlog:2026-07-27")).toBeGreaterThanOrEqual(10);
  await expect.poll(() => plannerGroupInset(page, "backlog:2026-07-27")).toBeLessThanOrEqual(14);
});

test("keeps the selected mobile Planner day in the URL and returns to Today with one Back step", async ({
  page
}, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("mobile-375"),
    "The mobile reference owns single-day navigation."
  );
  await gotoPlanner(page);
  const entryUrl = page.url();
  const historyBeforeDayChange = await page.evaluate(() => window.history.length);

  await page.getByRole("button", { name: "Tuesday, July 28, 2026", exact: true }).click();
  await expect(page).toHaveURL(`${APP_URL}/planner?start=2026-07-27&date=2026-07-28`);
  await page.getByRole("button", { name: "Wednesday, July 29, 2026", exact: true }).click();
  await expect(page).toHaveURL(`${APP_URL}/planner?start=2026-07-27&date=2026-07-29`);
  expect(await page.evaluate(() => window.history.length)).toBe(historyBeforeDayChange + 1);

  await page.reload();
  await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();
  await expect(page).toHaveURL(`${APP_URL}/planner?start=2026-07-27&date=2026-07-29`);
  await expect(
    page.getByRole("button", { name: "Wednesday, July 29, 2026", exact: true })
  ).toHaveAttribute("aria-current", "date");

  await page.goBack();
  await expect(page).toHaveURL(entryUrl);
  await expect(
    page.getByRole("button", { name: "Monday, July 27, 2026", exact: true })
  ).toHaveAttribute("aria-current", "date");
});

test("opening task details preserves the desktop horizontal day position", async ({
  page
}, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("desktop-1280"),
    "The desktop reference owns the horizontal day rail."
  );
  await gotoPlanner(page);

  const futureVirtualItem = page.locator('[data-planner-virtual-item="2026-08-03"]');
  await futureVirtualItem.evaluate((element) => {
    element.scrollIntoView({ block: "nearest", inline: "center" });
  });
  await expect(futureVirtualItem).toHaveAttribute("data-planner-virtual-state", "mounted");
  const futureComposer = plannerComposer(page, "2026-08-03");
  const title = futureComposer.getByRole("textbox", {
    name: "Add task to Monday, August 3, 2026"
  });
  await title.fill("Keep this horizontal position");
  await title.press("Enter");

  const scroller = page.locator("[data-planner-scroll-container]");
  const before = await scroller.evaluate((element) => element.scrollLeft);
  expect(before).toBeGreaterThan(0);
  await page
    .locator('[data-task-group="2026-08-03"]')
    .getByRole("button", { name: "View details for Keep this horizontal position" })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Task details for Keep this horizontal position" })
  ).toBeVisible();
  await expect.poll(() => scroller.evaluate((element) => element.scrollLeft)).toBe(before);

  await plannerTaskInspector(page).getByRole("button", { name: "Close" }).click();
  await expect.poll(() => scroller.evaluate((element) => element.scrollLeft)).toBe(before);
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

test("presents clear repeat defaults and explicit boundaries", async ({ page }, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);

  await plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you").click();
  const inspector = plannerTaskInspector(page);
  const unrelatedNotification = page.getByRole("button", { name: "Dismiss notification" });
  if (await unrelatedNotification.isVisible()) await unrelatedNotification.click();
  await inspector.getByRole("button", { name: "Add repeat" }).click();

  const repeatPattern = inspector.getByRole("combobox", {
    name: "Repeat pattern",
    exact: true
  });
  await expect(repeatPattern).toHaveText("Daily");
  await expect(inspector.getByRole("combobox", { name: "Repeat from" })).toHaveText("Planned date");
  await expect(inspector.getByPlaceholder("No limit")).toBeVisible();
  await expect(
    inspector.getByRole("button", { name: "Change repeat end date: No end date" })
  ).toBeVisible();
  await expect(
    inspector.getByText(
      "Only the current task appears in Planner. The next task is created after this one is completed, skipped, or moved to Trash."
    )
  ).toHaveCount(1);

  await repeatPattern.click();
  await page.getByRole("option", { name: "Selected weekdays" }).click();
  const detailsScroller = inspector.locator("[data-task-inspector-scroll]");
  const monday = inspector.getByRole("button", { name: "Mon", exact: true });
  const tuesday = inspector.getByRole("button", { name: "Tue", exact: true });
  const wednesday = inspector.getByRole("button", { name: "Wed", exact: true });
  const thursday = inspector.getByRole("button", { name: "Thu", exact: true });
  const friday = inspector.getByRole("button", { name: "Fri", exact: true });
  await expect(monday).toHaveAttribute("aria-pressed", "true");
  await expect(tuesday).toHaveAttribute("aria-pressed", "true");
  await expect(wednesday).toHaveAttribute("aria-pressed", "true");
  await expect(thursday).toHaveAttribute("aria-pressed", "true");
  await expect(friday).toHaveAttribute("aria-pressed", "true");
  const scrollTopBeforeWeekdayChanges = await detailsScroller.evaluate(
    (element) => element.scrollTop
  );
  await monday.click();
  await wednesday.click();
  await thursday.click();
  await friday.click();
  await expect(monday).toHaveAttribute("aria-pressed", "false");
  await expect(tuesday).toHaveAttribute("aria-pressed", "true");
  await expect(wednesday).toHaveAttribute("aria-pressed", "false");
  await expect(thursday).toHaveAttribute("aria-pressed", "false");
  await expect(friday).toHaveAttribute("aria-pressed", "false");
  await expect
    .poll(() => detailsScroller.evaluate((element) => element.scrollTop))
    .toBe(scrollTopBeforeWeekdayChanges);
  await inspector.getByRole("button", { name: "Add repeat", exact: true }).click();
  await expect(
    inspector.getByText("Every week · One task at a time", { exact: true })
  ).toBeVisible();

  await inspector.getByRole("button", { name: /^(Close|Back)$/ }).click();
  if (isCompactLayout(page)) {
    await page.getByRole("button", { name: "Tuesday, July 28, 2026", exact: true }).click();
  }
  const tomorrowDay = page.locator('[data-task-group="2026-07-28"]');
  const plannedRepeat = tomorrowDay.getByRole("note", {
    name: /Shape the day before it shapes you.*Planned repeat.*45 minutes.*High priority.*List Planning/
  });
  await expect(plannedRepeat).toBeVisible();
  await expect(plannedRepeat.getByTitle("Planned repeat")).toBeVisible();
  await expect(plannedRepeat.getByText("Planned repeat", { exact: true })).toHaveCount(0);
  await expect(plannedRepeat).toContainText("45m");
  await expect(plannedRepeat).toContainText("Planning");
  await expect(plannedRepeat.locator("a, input, [data-task-id]")).toHaveCount(0);
  const dismissPlannedRepeat = plannedRepeat.getByRole("button", {
    name: "Dismiss Shape the day before it shapes you on Tuesday, July 28, 2026"
  });
  await expect(dismissPlannedRepeat).toBeVisible();
  await dismissPlannedRepeat.click();
  await expect(plannedRepeat).toHaveCount(0);
  const dismissedRepeatNotification = appNotification(
    page,
    /Dismissed .*Shape the day before it shapes you.*Tuesday, July 28, 2026/
  );
  await expect(dismissedRepeatNotification).toContainText("The repeating schedule stays the same.");
  if (isCompactLayout(page)) {
    await expect(
      page.getByRole("button", { name: "Tuesday, July 28, 2026", exact: true })
    ).toContainText("30m");
  } else {
    await expect(tomorrowDay.getByLabel("30 minutes remaining planned time")).toHaveText("30m");
  }
  await dismissedRepeatNotification.getByRole("button", { name: "Undo" }).click();
  await expect(dismissedRepeatNotification).toBeHidden();
  await expect(plannedRepeat).toBeVisible();
  await expect(dismissPlannedRepeat).toBeFocused();
  if (isCompactLayout(page)) {
    await expect(
      page.getByRole("button", { name: "Tuesday, July 28, 2026", exact: true })
    ).toContainText("1h 15m");
    await page.getByRole("button", { name: "Wednesday, July 29, 2026", exact: true }).click();
    await expect(
      page.locator('[data-task-group="2026-07-29"] [data-slot="planned-repeat-preview"]')
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Monday, July 27, 2026", exact: true }).click();
  } else {
    await expect(tomorrowDay.getByLabel("1 hour 15 minutes remaining planned time")).toHaveText(
      "1h 15m"
    );
    await expect(
      page.locator('[data-task-group="2026-07-29"] [data-slot="planned-repeat-preview"]')
    ).toHaveCount(0);
  }
  const repeatTrigger = page.getByRole("button", {
    name: "Repeat for Shape the day before it shapes you: Repeating task"
  });
  await expect(repeatTrigger).toBeVisible();
  await repeatTrigger.click();
  const repeatPopover = page.getByRole("dialog", {
    name: "Repeat settings for Shape the day before it shapes you"
  });
  await expect(repeatPopover.getByRole("combobox", { name: "Repeat pattern" })).toBeVisible();
  await expect(repeatPopover.getByRole("button", { name: /^(Add|Save) repeat$/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(repeatTrigger).toBeFocused();
});

test("manages checklist, labels, recurrence, and reminder from task details", async ({
  page,
  context
}, testInfo) => {
  test.slow();
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: APP_URL });
  await gotoPlanner(page);

  await plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you").click();
  const inspector = plannerTaskInspector(page);
  await expect(
    inspector.getByText("List membership does not change the planned or due date.")
  ).toHaveCount(0);
  await expect(inspector.getByRole("searchbox", { name: "Search labels" })).toHaveCount(0);
  await expect(inspector.getByRole("combobox", { name: "Repeat pattern" })).toHaveCount(0);
  await expect(inspector.getByLabel("Reminder date")).toHaveCount(0);

  const checklistComposer = inspector.getByRole("textbox", {
    name: "Add a task to checklist"
  });
  await checklistComposer.fill("Draft outline");
  await checklistComposer.press("Enter");
  await expect(checklistComposer).toBeFocused();
  await checklistComposer.fill("Share outline");
  await checklistComposer.press("Enter");
  await expect(inspector.getByText("0 of 2 complete")).toBeVisible();
  await expect(inspector.locator("[data-checklist-task-card]")).toHaveCount(2);
  await expect(inspector.getByRole("textbox", { name: /Checklist item/ })).toHaveCount(0);

  const plannedTimeLabel = inspector.getByText("Planned time", { exact: true });
  const splitTask = inspector.getByRole("button", { name: "Split task", exact: true });
  await expect(splitTask).toBeVisible();
  const [plannedTimeBox, splitTaskBox] = await Promise.all([
    plannedTimeLabel.boundingBox(),
    splitTask.boundingBox()
  ]);
  expect(plannedTimeBox).not.toBeNull();
  expect(splitTaskBox).not.toBeNull();
  expect(
    Math.abs(
      plannedTimeBox!.y + plannedTimeBox!.height / 2 - (splitTaskBox!.y + splitTaskBox!.height / 2)
    )
  ).toBeLessThanOrEqual(2);

  await inspector.getByRole("button", { name: "Complete: Draft outline" }).click();
  await expect(inspector.getByText("1 of 2 complete")).toBeVisible();

  await inspector.getByRole("button", { name: "Copy", exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "- [x] Draft outline\n- [ ] Share outline"
  );

  const shareReorder = inspector.getByRole("button", { name: "Reorder Share outline" });
  if (isCompactLayout(page)) {
    await shareReorder.focus();
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Space");
  } else {
    const source = await shareReorder.boundingBox();
    const target = await inspector
      .locator("[data-checklist-task-card]")
      .filter({ hasText: "Draft outline" })
      .boundingBox();
    expect(source).not.toBeNull();
    expect(target).not.toBeNull();
    await page.mouse.move(source!.x + source!.width / 2, source!.y + source!.height / 2);
    await page.mouse.down();
    await page.mouse.move(source!.x + source!.width / 2 + 8, source!.y + source!.height / 2, {
      steps: 2
    });
    await page.mouse.move(target!.x + target!.width / 2, target!.y + target!.height / 2, {
      steps: 5
    });
    await page.mouse.up();
  }
  await expect(inspector.locator("[data-checklist-item-id]").nth(0)).toContainText("Share outline");
  await inspector.getByRole("button", { name: "More actions for Share outline" }).click();
  await page.getByRole("menuitem", { name: "Move down" }).click();
  await expect(inspector.locator("[data-checklist-item-id]").nth(1)).toContainText("Share outline");

  await inspector.getByRole("button", { name: "More actions for Share outline" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(inspector.getByText("Deleted “Share outline”.")).toBeVisible();
  await inspector.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(inspector.locator("[data-checklist-item-id]").nth(1)).toContainText("Share outline");

  await inspector
    .getByRole("button", { name: "Labels for Shape the day before it shapes you: No labels" })
    .click();
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("combobox", { name: "Label color" }).click();
  await page.getByRole("option", { name: "Rose" }).click();
  await page.getByRole("textbox", { name: "Label name" }).fill("Deep work");
  await page.getByRole("button", { name: "Create and apply" }).click();
  await expect(page.getByText("1 label applied")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    inspector
      .getByRole("button", {
        name: "Labels for Shape the day before it shapes you: Deep work"
      })
      .locator('[data-label-color="rose"][data-label-indicator="tag"]')
  ).toBeVisible();

  await inspector.getByRole("button", { name: "Add repeat" }).click();
  await inspector.getByRole("combobox", { name: "Repeat pattern", exact: true }).click();
  await page.getByRole("option", { name: "Selected weekdays" }).click();
  await inspector.getByRole("button", { name: "Add repeat", exact: true }).click();
  await expect(
    inspector.getByText("Every week · One task at a time", { exact: true })
  ).toBeVisible();
  const recurrencePreview = page.locator(
    '[data-task-group="2026-07-28"] [data-slot="planned-repeat-preview"]'
  );
  const showsAdjacentDay = !isCompactLayout(page);
  if (showsAdjacentDay) {
    await expect(recurrencePreview).toHaveCount(1);
    await expect(recurrencePreview).toContainText("45m");
    await expect(recurrencePreview).toContainText("Planning");
    await expect(recurrencePreview).toContainText("0/2");
    await expect(recurrencePreview).toContainText("Deep work");
    await expect(recurrencePreview.locator('[data-task-priority="high"]')).toHaveCount(1);
  }
  await expect(inspector.getByRole("button", { name: "Pause", exact: true })).toHaveCount(0);
  await inspector.getByRole("button", { name: "Edit repeat", exact: true }).click();
  await expect(
    inspector.getByText(
      "Only the current task appears in Planner. The next task is created after this one is completed, skipped, or moved to Trash."
    )
  ).toBeVisible();
  await inspector.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(inspector.getByText("Every week · Paused")).toBeVisible();
  if (showsAdjacentDay) await expect(recurrencePreview).toHaveCount(0);
  await inspector.getByRole("button", { name: "Edit repeat", exact: true }).click();
  await inspector.getByRole("button", { name: "Resume", exact: true }).click();
  if (showsAdjacentDay) await expect(recurrencePreview).toHaveCount(1);

  await inspector.getByRole("button", { name: "Add reminder" }).click();
  await inspector.getByLabel("Reminder date").fill("2099-07-28");
  await inspector.getByLabel("Reminder time").fill("10:30");
  await inspector.getByRole("button", { name: "Set reminder" }).click();
  await expect(inspector.getByText(/2099-07-28 at 10:30/)).toBeVisible();
  await expect(inspector.getByLabel("Reminder date")).toHaveCount(0);
  await inspector.getByRole("button", { name: "Edit reminder" }).click();
  await inspector.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(inspector.getByText("Reminder removed.")).toBeVisible();
  await inspector.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(inspector.getByText(/2099-07-28 at 10:30/)).toBeVisible();

  await inspector.getByRole("button", { name: /^(Close|Back)$/ }).click();
  const parentCard = plannerTask(page, "demo-focus", "2026-07-27");
  const checklistTrigger = parentCard.locator("[data-task-checklist-trigger]");
  await expect(checklistTrigger).toHaveAttribute("aria-expanded", "false");
  await checklistTrigger.click();
  await expect(checklistTrigger).toHaveAttribute("aria-expanded", "true");
  const expandedChecklist = parentCard.getByRole("region", {
    name: "Checklist for Shape the day before it shapes you"
  });
  await expect(expandedChecklist.locator("[data-checklist-task-card]")).toHaveCount(2);
  await expect(
    expandedChecklist.getByRole("button", {
      name: "View details for Draft outline",
      exact: true
    })
  ).toBeVisible();
  await expect(
    expandedChecklist.getByRole("button", {
      name: "View details for Share outline",
      exact: true
    })
  ).toBeVisible();
  await expect(
    expandedChecklist.getByRole("button", { name: "Reorder Share outline" })
  ).toBeVisible();
  await expect(expandedChecklist.getByRole("textbox", { name: /Checklist item/ })).toHaveCount(0);
  if (isCompactLayout(page)) {
    const disclosureBounds = await checklistTrigger.boundingBox();
    expect(disclosureBounds).not.toBeNull();
    expect(disclosureBounds!.height).toBeGreaterThanOrEqual(44);
    expect(disclosureBounds!.width).toBeGreaterThanOrEqual(44);
  }
  await checklistTrigger.click();
  await expect(expandedChecklist).toBeHidden();
  await expect(checklistTrigger).toHaveAttribute("aria-expanded", "false");
  await expect(checklistTrigger).toBeFocused();

  if (!isCompactLayout(page)) {
    await page
      .getByRole("button", {
        name: "View details for Shape the day before it shapes you. Repeating task"
      })
      .click({ button: "right" });
    await page
      .getByRole("menu", { name: "Actions for Shape the day before it shapes you" })
      .getByRole("menuitem", { name: "Copy as Markdown" })
      .click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      "- [ ] Shape the day before it shapes you\n" +
        "    Choose the one outcome that would make today feel complete.\n" +
        "    - [x] Draft outline\n" +
        "    - [ ] Share outline"
    );
    const emptyPoint = await emptyDesktopPlannerPoint(page);
    await page.mouse.click(emptyPoint.x, emptyPoint.y);
    await expect(parentCard.getByRole("article")).not.toHaveAttribute("data-selected");
  }

  await checklistTrigger.click();
  const shareOutlineItem = expandedChecklist
    .locator("[data-task-id]")
    .filter({ hasText: "Share outline" });
  const shareOutlineTaskId = await shareOutlineItem.getAttribute("data-task-id");
  expect(shareOutlineTaskId).not.toBeNull();

  await shareOutlineItem
    .getByRole("button", { name: "Planned time for Share outline: Not set" })
    .click();
  const childDuration = page.getByRole("dialog", { name: "Planned time" });
  await childDuration.getByLabel("Duration").fill("30m");
  await childDuration.getByRole("button", { name: "Save" }).click();
  await expect(
    shareOutlineItem.getByRole("button", {
      name: "Planned time for Share outline: 30 minutes"
    })
  ).toBeVisible();

  await shareOutlineItem
    .getByRole("button", { name: "Priority for Share outline: No priority" })
    .click();
  await page
    .getByRole("dialog", { name: "Priority" })
    .getByRole("button", { name: "Medium priority" })
    .click();
  await expect(
    shareOutlineItem.getByRole("button", {
      name: "Priority for Share outline: Medium priority"
    })
  ).toBeVisible();

  await shareOutlineItem
    .getByRole("button", { name: "Labels for Share outline: No labels" })
    .click();
  await page.getByRole("checkbox", { name: "Apply Deep work" }).click();
  await page.keyboard.press("Escape");
  await expect(
    shareOutlineItem.getByRole("button", { name: "Labels for Share outline: Deep work" })
  ).toBeVisible();

  await shareOutlineItem.getByRole("button", { name: "Plan Share outline" }).click();
  await page
    .getByRole("dialog", { name: "Plan task" })
    .getByRole("button", { name: "Tomorrow" })
    .click();
  const scheduledChild = plannerTask(page, shareOutlineTaskId!, "2026-07-28");
  if (showsAdjacentDay) {
    await expect(scheduledChild).toBeVisible();
  } else {
    await expect(scheduledChild).toHaveCount(0);
  }

  await shareOutlineItem.getByRole("button", { name: "More actions for Share outline" }).click();
  await page.getByRole("menuitem", { name: "Open task details" }).click();

  const childInspector = plannerTaskInspector(page);
  await expect(page.getByRole("dialog", { name: "Task details for Share outline" })).toBeVisible();
  await expect(childInspector.getByRole("combobox", { name: "Task List" })).toBeDisabled();
  await expect(
    childInspector.getByText(
      "Inherited from the parent task. Change the parent List to move both together."
    )
  ).toBeVisible();
  await expect(
    childInspector.getByRole("textbox", { name: "Add a task to checklist" })
  ).toHaveCount(0);
  await expect(childInspector.getByRole("button", { name: "Add repeat" })).toHaveCount(0);

  await expect(
    childInspector.getByRole("button", { name: "Planned time for Share outline: 30 minutes" })
  ).toBeVisible();

  await expect(
    childInspector.getByRole("button", { name: "Priority for Share outline: Medium priority" })
  ).toBeVisible();

  await expect(
    childInspector.getByRole("button", { name: "Change task date: Tomorrow" })
  ).toBeVisible();
  await expect(
    childInspector.getByRole("button", { name: "Labels for Share outline: Deep work" })
  ).toBeVisible();

  await childInspector.getByRole("button", { name: "Add reminder" }).click();
  await childInspector.getByLabel("Reminder date").fill("2099-07-28");
  await childInspector.getByLabel("Reminder time").fill("10:30");
  await childInspector.getByRole("button", { name: "Set reminder" }).click();
  await expect(childInspector.getByText(/2099-07-28 at 10:30/)).toBeVisible();
});

test("contains planner navigation while details are open and restores task focus on close", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);

  await plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you").click();
  const inspector = plannerTaskInspector(page);
  await expect(inspector).toBeVisible();
  await expect(page.getByRole("button", { name: "Go to next week" })).toHaveCount(0);

  await inspector.getByRole("button", { name: isCompactLayout(page) ? "Back" : "Close" }).click();
  await expect(
    plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you")
  ).toBeFocused();
});

test("keeps an arbitrary date-only task across navigation and reload", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);

  const taskCard = plannerTask(page, "demo-focus", "2026-07-27");
  if (isCompactLayout(page)) {
    await plannerTaskDetails(
      page,
      "demo-focus",
      "Shape the day before it shapes you",
      "2026-07-27"
    ).click();
    await expect(plannerTaskInspector(page)).toBeVisible();
    await plannerTaskInspector(page)
      .getByRole("button", { name: /^Change task date/ })
      .click();
  } else {
    await openPlannerTaskPlanning(page, "demo-focus", "Shape the day before it shapes you");
  }
  const dayPicker = page.getByRole("dialog", { name: /^(Move task|Plan task)$/ });
  await expect(dayPicker).toBeVisible();
  await expect(dayPicker).not.toHaveAttribute("aria-modal", "true");
  const calendar = dayPicker.getByRole("group", { name: "Choose a date" });
  await calendar.getByRole("button", { name: /next month/i }).click();
  await calendar.getByRole("button", { name: /Thursday, August 20/ }).click();
  await expect(dayPicker).toBeHidden();
  await expect(taskCard).toHaveCount(0);
  await expect(appNotification(page, /Moved Shape the day before it shapes you/)).toHaveCount(0);
  await expect(plannerActionStatus(page)).toHaveText(
    "Moved Shape the day before it shapes you to Thursday, August 20, 2026."
  );
  if (await plannerTaskInspector(page).isVisible()) {
    await plannerTaskInspector(page)
      .getByRole("button", { name: isCompactLayout(page) ? "Back" : "Close" })
      .click();
  }
  await expect(page.getByRole("button", { name: "Return to Today" })).toBeVisible();

  async function openDestinationRange() {
    for (let offset = 0; offset < 3; offset += 1) {
      await page.getByRole("button", { name: "Go to next week" }).click();
    }
    if (isCompactLayout(page)) {
      await page.getByRole("button", { name: "Thursday, August 20, 2026" }).click();
    }
  }

  await openDestinationRange();
  const destinationTask = plannerTask(page, "demo-focus", "2026-08-20");
  await expect(
    plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you", "2026-08-20")
  ).toBeVisible();

  await page.reload();
  await openDestinationRange();
  await expect(destinationTask).toHaveCount(1);
  await expect(
    plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you", "2026-08-20")
  ).toBeVisible();
});

test("keeps each weekly backlog isolated while preserving it across navigation", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);

  const title = "Shape the day before it shapes you";
  await openPlannerTaskPlanning(page, "demo-focus", title, "2026-07-27");
  await plannerTaskDayOption(page, "This week’s backlog").click();
  if (await plannerTaskInspector(page).isVisible()) {
    await plannerTaskInspector(page).getByRole("button", { name: "Close" }).click();
  }

  const firstWeekBacklog = "backlog:2026-07-27";
  if (isCompactLayout(page)) {
    const backlogButton = page
      .getByRole("navigation", { name: "Choose a planning list" })
      .getByRole("button", { name: /Weekly backlog for July 27, 2026/ });
    await expect(backlogButton.locator("span").nth(1)).toHaveText("1h 5m");
    await backlogButton.click();
  }
  await expect(plannerTask(page, "demo-focus", firstWeekBacklog)).toBeVisible();

  await page.getByRole("button", { name: "Go to next week" }).click();
  if (isCompactLayout(page)) {
    const nextWeekBacklogButton = page
      .getByRole("navigation", { name: "Choose a planning list" })
      .getByRole("button", { name: /Weekly backlog for August 3, 2026/ });
    await expect(nextWeekBacklogButton.locator("span").nth(1)).toHaveText("0m");
    await expect(nextWeekBacklogButton).toHaveAttribute(
      "aria-description",
      "0 minutes remaining planned time"
    );
    await nextWeekBacklogButton.click();
  }
  await expect(plannerTask(page, "demo-focus", "backlog:2026-08-03")).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "Weekly backlog for August 3, 2026 tasks" })
  ).toBeVisible();

  await page.getByRole("button", { name: "Go to previous week" }).click();
  if (isCompactLayout(page)) {
    await page
      .getByRole("navigation", { name: "Choose a planning list" })
      .getByRole("button", { name: /Weekly backlog for July 27, 2026/ })
      .click();
  }
  await expect(plannerTask(page, "demo-focus", firstWeekBacklog)).toBeVisible();

  await page.reload();
  if (isCompactLayout(page)) {
    await page
      .getByRole("navigation", { name: "Choose a planning list" })
      .getByRole("button", { name: /Weekly backlog for July 27, 2026/ })
      .click();
  }
  await expect(plannerTask(page, "demo-focus", firstWeekBacklog)).toBeVisible();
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
  await expect(plannerTask(page, "demo-focus", "2026-07-28")).toHaveCount(1);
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
  await openPlannerTaskPlanning(page, "demo-focus", title, "2026-07-28");
  dayPicker = plannerTaskDayPicker(page);
  await plannerTaskDayOption(page, "Remove from plan").click();
  await expect(dayPicker).toBeHidden();
  await expect(plannerTask(page, "demo-focus", "2026-07-28")).toHaveCount(0);
  await expect(plannerTask(page, "demo-focus", "braindump")).toBeAttached();
  await expect(appNotification(page, /Moved Shape the day before it shapes you/)).toHaveCount(0);
  await expect(plannerActionStatus(page)).toHaveText(
    "Moved Shape the day before it shapes you to Braindump."
  );
  if (isCompactLayout(page)) {
    await expect(page.getByRole("region", { name: "Weekly planner" })).toBeVisible();
  }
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
  await durationEditor.getByLabel("Hours").fill("5");
  await durationEditor.getByLabel("Minutes").fill("30");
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

test("shows completed planner tasks by default and still allows local collapse", async ({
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

  const disclosure = page
    .locator('[data-task-group="2026-07-28"]')
    .getByRole("button", { name: "Completed, 1" });
  await expect(disclosure).toHaveAttribute("aria-expanded", "true");
  await expect(
    completedTask.getByRole("button", { name: "Reopen: Take a screen-free walk" })
  ).toBeVisible();

  await disclosure.click();
  await expect(disclosure).toHaveAttribute("aria-expanded", "false");
  await expect(completedTask).toHaveCount(0);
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
  await expect(inspector.getByRole("textbox", { name: /^Notes/ })).toBeDisabled();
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
});

test("announces keyboard drag activation and cancellation", async ({ page }, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);

  const task = plannerTask(page, "demo-focus", "2026-07-27");
  const moveControl = task.locator("[data-task-keyboard-move-control]");
  await expect(moveControl).toHaveAccessibleName(
    /^Move Shape the day before it shapes you\. Current list:/
  );
  await expect(
    task.locator('[data-slot="task-card"] [data-task-keyboard-move-control]')
  ).toHaveCount(0);
  expect(
    await task.evaluate((element) =>
      element
        .querySelector('[data-slot="task-card"]')
        ?.nextElementSibling?.matches("[data-task-keyboard-move-control]")
    )
  ).toBe(true);
  await expect(moveControl.locator("svg")).toHaveCount(0);
  await expect(task.locator("svg.lucide-grip-vertical")).toHaveCount(0);
  await moveControl.focus();
  await moveControl.press("Space");
  await expect(plannerDragStatus(page)).toHaveText(
    /^(?:Picked up )?Shape the day before it shapes you(?:\.|, Monday, July 27, 2026, position 1 of 2\.)$/
  );
  await page.keyboard.press("Escape");
  await expect(plannerDragStatus(page)).toHaveText("Move cancelled.");
});

test("reorders a day with the keyboard and announces the final position", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);

  const moveControl = plannerTask(page, "demo-focus", "2026-07-27").locator(
    "[data-task-keyboard-move-control]"
  );
  await expect(moveControl).toHaveAccessibleName(
    /^Move Shape the day before it shapes you\. Current list:/
  );
  await moveControl.focus();
  await moveControl.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");

  const todayTasks = page.locator(
    '[data-task-group="2026-07-27"] [data-task-id]:not([aria-hidden="true"])'
  );
  await expect(todayTasks.nth(0)).toHaveAttribute("data-task-id", "demo-review");
  await expect(todayTasks.nth(1)).toHaveAttribute("data-task-id", "demo-focus");
  await expect(plannerActionStatus(page)).toHaveText(/Moved Shape the day.*Monday, July 27, 2026/);
});

test("rolls back a failed reorder and reports it as one notification", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers failed reorder feedback and rollback."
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

  const moveControl = plannerTask(page, "demo-focus", "2026-07-27").locator(
    "[data-task-keyboard-move-control]"
  );
  await expect(moveControl).toHaveAccessibleName(
    /^Move Shape the day before it shapes you\. Current list:/
  );
  await moveControl.focus();
  await moveControl.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");

  const todayTasks = page.locator(
    '[data-task-group="2026-07-27"] [data-task-id]:not([aria-hidden="true"])'
  );
  await expect(todayTasks.nth(0)).toHaveAttribute("data-task-id", "demo-review");
  await expect(todayTasks.nth(1)).toHaveAttribute("data-task-id", "demo-focus");
  releaseFailure();

  await expect(todayTasks.nth(0)).toHaveAttribute("data-task-id", "demo-focus");
  await expect(todayTasks.nth(1)).toHaveAttribute("data-task-id", "demo-review");
  const notification = appNotification(page, /Task wasn’t moved/);
  await expect(notification).toHaveCount(1);
  await expect(notification).toContainText("Your latest planner changes were kept. Try again.");
});

test("does not start a pointer drag from task-card controls", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers interactive descendants of the card drag surface."
  );
  await gotoPlanner(page);

  const task = plannerTask(page, "demo-focus", "2026-07-27");
  const details = plannerTaskDetails(
    page,
    "demo-focus",
    "Shape the day before it shapes you",
    "2026-07-27"
  );
  await expect(details).toHaveCSS("cursor", "grab");
  await details.click();
  const inspector = plannerTaskInspector(page);
  await expect(inspector).toBeVisible();
  await inspector.getByRole("button", { name: "Close" }).click();
  await expect(inspector).toBeHidden();
  await expect(details).toBeFocused();

  const controls = [
    task.getByRole("button", { name: "Complete: Shape the day before it shapes you" }),
    task.getByRole("button", {
      name: "Priority for Shape the day before it shapes you: High priority"
    }),
    task.getByRole("button", {
      name: "Planned time for Shape the day before it shapes you: 45 minutes"
    }),
    task.getByRole("button", {
      name: "Due date for Shape the day before it shapes you: Not set"
    })
  ];
  await expect(controls[0]).toHaveCSS("cursor", "pointer");

  for (const control of controls) {
    await task.hover();
    const box = await control.boundingBox();
    expect(box).not.toBeNull();
    const start = {
      x: box!.x + box!.width / 2,
      y: box!.y + box!.height / 2
    };
    expect(
      await page.evaluate(
        ({ x, y, interactiveSelector }) =>
          Boolean(document.elementFromPoint(x, y)?.closest(interactiveSelector)),
        { ...start, interactiveSelector: taskCardInteractiveSelector }
      )
    ).toBe(true);

    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 12, start.y + 8, { steps: 3 });
    await expect(plannerDragStatus(page)).toBeEmpty();
    await page.mouse.move(1, 1, { steps: 3 });
    await expect(plannerDragStatus(page)).toBeEmpty();
    await page.mouse.up();
    await expect(page.getByRole("dialog", { name: /^Task details for/ })).toHaveCount(0);
  }
});

test("keeps dense-list pointer dragging free of catastrophic main-thread stalls", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "Chromium Long Tasks provide one deterministic desktop performance guard."
  );

  const date = "2026-07-27";
  const denseTasks: PlannerTask[] = [
    ...createDemoTasks(date),
    ...Array.from({ length: 118 }, (_, index) => ({
      id: `drag-density-${String(index + 1).padStart(3, "0")}`,
      title: `Dense drag task ${String(index + 1).padStart(3, "0")}`,
      plannedMinutes: 15,
      priority: "none" as const,
      listId: "demo-planning",
      plannedDate: date,
      backlogWeekStart: null,
      completed: false,
      rolloverCount: 0,
      sortKey: (index + 3) * 1024
    }))
  ];

  await page.addInitScript(
    ({ tasks }) => {
      window.localStorage.setItem("uredan:planner:v1:uredan-local-user", JSON.stringify(tasks));
    },
    { tasks: denseTasks }
  );
  await gotoPlanner(page, { failMutations: true });

  const todayTasks = page.locator(
    `[data-task-group="${date}"] [data-task-id]:not([aria-hidden="true"])`
  );
  await expect(todayTasks).toHaveCount(120);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );
  });

  expect(
    await page.evaluate(() => PerformanceObserver.supportedEntryTypes.includes("longtask"))
  ).toBe(true);
  await page.evaluate(() => {
    const marker = document.createElement("span");
    marker.id = "uredan-drag-long-task-probe";
    marker.hidden = true;

    const durations: number[] = [];
    const observer = new PerformanceObserver((list) => {
      durations.push(...list.getEntries().map((entry) => entry.duration));
    });
    marker.addEventListener(
      "uredan-stop-drag-probe",
      () => {
        durations.push(...observer.takeRecords().map((entry) => entry.duration));
        observer.disconnect();
        marker.dataset.longestTaskMs = String(Math.max(0, ...durations));
      },
      { once: true }
    );
    document.body.append(marker);
    observer.observe({ type: "longtask" });
  });

  const source = plannerTask(page, "demo-focus", date);
  const destination = page.locator('[data-task-group="2026-07-28"]');
  const destinationBox = await destination.boundingBox();
  expect(destinationBox).not.toBeNull();

  const start = await nonInteractiveTaskCardPoint(page, source);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y + 8);
  await expect(source.locator("[data-task-drag-source-ghost]")).toBeVisible();
  await page.mouse.move(
    destinationBox!.x + destinationBox!.width * 0.8,
    destinationBox!.y + Math.min(destinationBox!.height - 120, 360),
    { steps: 24 }
  );
  await expect(destination).toHaveAttribute("data-drop-target", "true");

  // Capture deferred React and sensor work, not only the activation event.
  await page.waitForTimeout(1_500);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(plannerDragStatus(page)).toHaveText("Move cancelled.");

  const longestTaskMs = await page.evaluate(() => {
    const marker = document.querySelector<HTMLElement>("#uredan-drag-long-task-probe");
    if (!marker) throw new Error("Drag performance probe is missing.");
    marker.dispatchEvent(new Event("uredan-stop-drag-probe"));
    const result = Number(marker.dataset.longestTaskMs);
    marker.remove();
    return result;
  });

  expect(
    longestTaskMs,
    `Dense pointer dragging blocked the main thread for ${Math.round(longestTaskMs)}ms.`
  ).toBeLessThan(1_000);
});

test("reorders the first task to the end from empty space through a card-height insertion gap", async ({
  page
}, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("desktop-1280"),
    "Pointer insertion feedback runs on each desktop browser engine reference."
  );
  await gotoPlanner(page);

  const today = page.locator('[data-task-group="2026-07-27"]');
  const todayTasks = today.locator('[data-task-id]:not([aria-hidden="true"])');
  await expect(todayTasks).toHaveCount(2);
  await expect(todayTasks.nth(0)).toHaveAttribute("data-task-id", "demo-focus");
  await expect(todayTasks.nth(1)).toHaveAttribute("data-task-id", "demo-review");

  const source = plannerTask(page, "demo-focus", "2026-07-27");
  const destinationTask = plannerTask(page, "demo-review", "2026-07-27");
  const trailingInsertion = today.locator('[data-planning-insertion="2026-07-27:2"]');
  const destinationBox = await destinationTask.boundingBox();
  const todayBox = await today.boundingBox();
  expect(destinationBox).not.toBeNull();
  expect(todayBox).not.toBeNull();

  const start = await nonInteractiveTaskCardPoint(page, source);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y + 8, { steps: 3 });
  await expect(page.locator("[data-planner-scroll-container]")).not.toHaveAttribute(
    "data-planner-panning",
    "true"
  );
  await expect(source.locator("[data-task-drag-source-ghost]")).toBeVisible();
  await page.mouse.move(
    destinationBox!.x + destinationBox!.width / 2,
    Math.min(todayBox!.y + todayBox!.height - 80, destinationBox!.y + destinationBox!.height + 240),
    { steps: 12 }
  );

  await expect(trailingInsertion).toHaveAttribute("data-drop-target", "true");
  await expect(trailingInsertion).toHaveCSS("height", "80px");
  await expect(trailingInsertion).toHaveCSS("margin-top", "0px");
  await expect(trailingInsertion).toHaveCSS("margin-bottom", "0px");
  await expect
    .poll(() => trailingInsertion.evaluate((element) => getComputedStyle(element).backgroundColor))
    .not.toBe("rgba(0, 0, 0, 0)");

  await page.mouse.up();

  await expect(page.getByRole("dialog", { name: /^Task details for/ })).toHaveCount(0);

  await expect(plannerActionStatus(page)).toHaveText(
    "Moved Shape the day before it shapes you to Monday, July 27, 2026."
  );
  await expect(todayTasks.nth(0)).toHaveAttribute("data-task-id", "demo-review");
  await expect(todayTasks.nth(1)).toHaveAttribute("data-task-id", "demo-focus");
});

test("opens the preceding insertion gap over the upper half of a task card", async ({
  page
}, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("desktop-1280"),
    "Pointer insertion feedback runs on each desktop browser engine reference."
  );
  await gotoPlanner(page);

  const today = page.locator('[data-task-group="2026-07-27"]');
  const todayTasks = today.locator('[data-task-id]:not([aria-hidden="true"])');
  const source = plannerTask(page, "demo-review", "2026-07-27");
  const destinationTask = plannerTask(page, "demo-focus", "2026-07-27");
  const precedingInsertion = today.locator('[data-planning-insertion="2026-07-27:0"]');
  const destinationBox = await destinationTask.boundingBox();
  expect(destinationBox).not.toBeNull();

  const start = await nonInteractiveTaskCardPoint(page, source);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y + 8, { steps: 3 });
  await expect(destinationTask.locator("[data-task-card-insertion]").first()).toHaveAttribute(
    "data-task-card-insertion-enabled",
    "true"
  );
  await page.mouse.move(
    destinationBox!.x + destinationBox!.width / 2,
    destinationBox!.y + destinationBox!.height / 4,
    { steps: 12 }
  );

  await expect(precedingInsertion).toHaveAttribute("data-drop-target", "true");
  await expect(precedingInsertion).toHaveCSS("height", "80px");
  await page.mouse.up();

  await expect(todayTasks.nth(0)).toHaveAttribute("data-task-id", "demo-review");
  await expect(todayTasks.nth(1)).toHaveAttribute("data-task-id", "demo-focus");
});

test("opens the following insertion gap over the lower half of a task card", async ({
  page
}, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("desktop-1280"),
    "Pointer insertion feedback runs on each desktop browser engine reference."
  );
  await gotoPlanner(page);

  const today = page.locator('[data-task-group="2026-07-27"]');
  const todayTasks = today.locator('[data-task-id]:not([aria-hidden="true"])');
  const source = plannerTask(page, "demo-focus", "2026-07-27");
  const destinationTask = plannerTask(page, "demo-review", "2026-07-27");
  const followingInsertion = today.locator('[data-planning-insertion="2026-07-27:2"]');
  const destinationBox = await destinationTask.boundingBox();
  expect(destinationBox).not.toBeNull();

  const start = await nonInteractiveTaskCardPoint(page, source);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y + 8, { steps: 3 });
  await expect(destinationTask.locator("[data-task-card-insertion]").first()).toHaveAttribute(
    "data-task-card-insertion-enabled",
    "true"
  );
  await page.mouse.move(
    destinationBox!.x + destinationBox!.width / 2,
    destinationBox!.y + (destinationBox!.height * 3) / 4,
    { steps: 12 }
  );
  const movedDestinationBox = await destinationTask.boundingBox();
  expect(movedDestinationBox).not.toBeNull();
  await page.mouse.move(
    movedDestinationBox!.x + movedDestinationBox!.width / 2,
    movedDestinationBox!.y + (movedDestinationBox!.height * 3) / 4,
    { steps: 4 }
  );

  await expect(followingInsertion).toHaveAttribute("data-drop-target", "true");
  await expect(followingInsertion).toHaveCSS("height", "80px");
  await page.mouse.up();

  await expect(todayTasks.nth(0)).toHaveAttribute("data-task-id", "demo-review");
  await expect(todayTasks.nth(1)).toHaveAttribute("data-task-id", "demo-focus");
});

test("moves a task across days with a pointer drag", async ({ page }, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("desktop-1280"),
    "Pointer drag runs on each desktop browser engine reference."
  );
  await gotoPlanner(page);

  const source = plannerTask(page, "demo-focus", "2026-07-27");
  const destination = page.locator('[data-task-group="2026-07-28"]');
  const destinationBox = await destination.boundingBox();
  expect(destinationBox).not.toBeNull();

  const start = await nonInteractiveTaskCardPoint(page, source);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y + 8, { steps: 3 });
  await page.mouse.move(
    destinationBox!.x + destinationBox!.width * 0.2,
    destinationBox!.y + Math.min(destinationBox!.height - 120, 360),
    { steps: 16 }
  );
  await expect(plannerDragStatus(page)).toHaveText(
    /^Shape the day before it shapes you, Tuesday, July 28, 2026, position [12] of 2\.$/
  );
  await page.mouse.up();

  await expect(appNotification(page, /Moved Shape the day before it shapes you/)).toHaveCount(0);
  await expect(plannerActionStatus(page)).toHaveText(
    "Moved Shape the day before it shapes you to Tuesday, July 28, 2026."
  );
  await expect(plannerTask(page, "demo-focus", "2026-07-28")).toBeVisible();
});

test("moves selected tasks across days as one ordered pointer-drag block", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers selected block placement and its atomic announcement."
  );
  await gotoPlanner(page);

  const first = plannerTask(page, "demo-focus", "2026-07-27");
  const second = plannerTask(page, "demo-review", "2026-07-27");
  for (const task of [first, second]) {
    const point = await nonInteractiveTaskCardPoint(page, task);
    await page.keyboard.down("Meta");
    await page.mouse.click(point.x, point.y);
    await page.keyboard.up("Meta");
  }
  await expect(first.getByRole("article")).toHaveAttribute("data-selected", "true");
  await expect(second.getByRole("article")).toHaveAttribute("data-selected", "true");

  const destination = page.locator('[data-task-group="2026-07-28"]');
  const destinationBox = await destination.boundingBox();
  expect(destinationBox).not.toBeNull();
  const start = await nonInteractiveTaskCardPoint(page, first);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y + 8, { steps: 3 });
  await page.mouse.move(
    destinationBox!.x + destinationBox!.width * 0.2,
    destinationBox!.y + Math.min(destinationBox!.height - 120, 360),
    { steps: 16 }
  );
  await expect(plannerDragStatus(page)).toContainText(
    "2 tasks, Tuesday, July 28, 2026, starting at position"
  );
  await page.mouse.up();

  await expect(plannerActionStatus(page)).toHaveText("Moved 2 tasks to Tuesday, July 28, 2026.");
  await expect(plannerTask(page, "demo-focus", "2026-07-28")).toBeVisible();
  await expect(plannerTask(page, "demo-review", "2026-07-28")).toBeVisible();
});

test("plans a Braindump task into a day with a pointer drag", async ({ page }, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("desktop-1280"),
    "Braindump and day columns are simultaneously visible on desktop."
  );
  await gotoPlanner(page);

  const braindumpTasks = page.locator(
    '[data-task-group="braindump"] [data-task-id]:not([aria-hidden="true"])'
  );
  await expect(braindumpTasks).toHaveCount(2);
  await expect(braindumpTasks.nth(0)).toHaveAttribute("data-task-id", "demo-book");
  await expect(braindumpTasks.nth(1)).toHaveAttribute("data-task-id", "demo-idea");

  const source = plannerTask(page, "demo-book", "braindump");
  const destination = page.locator('[data-task-group="2026-07-28"]');
  const destinationBox = await destination.boundingBox();
  expect(destinationBox).not.toBeNull();

  const start = await nonInteractiveTaskCardPoint(page, source);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y + 8, {
    steps: 3
  });
  await page.mouse.move(
    destinationBox!.x + destinationBox!.width * 0.2,
    destinationBox!.y + Math.min(destinationBox!.height - 120, 360),
    { steps: 16 }
  );
  await expect(plannerDragStatus(page)).toHaveText(
    /^Book the dentist appointment, Tuesday, July 28, 2026, position [12] of 2\.$/
  );
  await page.mouse.up();

  await expect(appNotification(page, /Moved Book the dentist appointment/)).toHaveCount(0);
  await expect(plannerActionStatus(page)).toHaveText(
    "Moved Book the dentist appointment to Tuesday, July 28, 2026."
  );
  await expect(plannerTask(page, "demo-book", "2026-07-28")).toBeVisible();
  await expect(braindumpTasks).toHaveCount(1);
  await expect(braindumpTasks.nth(0)).toHaveAttribute("data-task-id", "demo-idea");
});

test("plans a Braindump task into a day with the keyboard", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers the cross-list keyboard drag contract."
  );
  await gotoPlanner(page);

  const moveControl = plannerTask(page, "demo-book", "braindump").locator(
    "[data-task-keyboard-move-control]"
  );
  await expect(moveControl).toHaveAccessibleName(
    /^Move Book the dentist appointment\. Current list: Braindump$/
  );
  await moveControl.focus();
  await moveControl.press("Space");

  const dragStatus = plannerDragStatus(page);
  let reachedTuesday = false;
  for (let step = 0; step < 8; step += 1) {
    const previousStatus = await dragStatus.textContent();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => dragStatus.textContent()).not.toBe(previousStatus);
    if ((await dragStatus.textContent())?.includes("Tuesday, July 28, 2026")) {
      reachedTuesday = true;
      break;
    }
  }
  expect(reachedTuesday).toBe(true);
  await expect(dragStatus).toHaveText(
    /^Book the dentist appointment, Tuesday, July 28, 2026, position [12] of 2\.$/
  );
  await page.keyboard.press("Space");

  await expect(appNotification(page, /Moved Book the dentist appointment/)).toHaveCount(0);
  await expect(plannerActionStatus(page)).toHaveText(
    "Moved Book the dentist appointment to Tuesday, July 28, 2026."
  );
  await expect(plannerTask(page, "demo-book", "2026-07-28")).toBeVisible();
  const braindumpTasks = page.locator(
    '[data-task-group="braindump"] [data-task-id]:not([aria-hidden="true"])'
  );
  await expect(braindumpTasks).toHaveCount(1);
  await expect(braindumpTasks.nth(0)).toHaveAttribute("data-task-id", "demo-idea");
});

test("moves a planned task back to Braindump without a success notification", async ({
  page
}, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("desktop-1280"),
    "Braindump and day columns are simultaneously visible on desktop."
  );
  await gotoPlanner(page);

  const source = plannerTask(page, "demo-focus", "2026-07-27");
  const destination = page.locator('[data-task-group="braindump"]');
  const destinationBox = await destination.boundingBox();
  expect(destinationBox).not.toBeNull();

  const start = await nonInteractiveTaskCardPoint(page, source);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x - 12, start.y + 8, { steps: 3 });
  await page.mouse.move(
    destinationBox!.x + destinationBox!.width / 2,
    destinationBox!.y + Math.min(destinationBox!.height - 120, 360),
    { steps: 16 }
  );
  await expect(plannerDragStatus(page)).toContainText("Braindump");
  await expect(destination).toHaveAttribute("data-drop-target", "true");
  const railDropFeedback = await destination.evaluate((element) => {
    const styles = getComputedStyle(element, "::after");
    return {
      backgroundColor: styles.backgroundColor,
      boxShadow: styles.boxShadow,
      content: styles.content
    };
  });
  expect(railDropFeedback.content).not.toBe("none");
  expect(railDropFeedback.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
  expect(railDropFeedback.boxShadow).not.toBe("none");
  await page.mouse.up();

  await expect(appNotification(page, /Moved Shape the day before it shapes you/)).toHaveCount(0);
  await expect(plannerActionStatus(page)).toHaveText(
    "Moved Shape the day before it shapes you to Braindump."
  );
  await expect(plannerTask(page, "demo-focus", "2026-07-27")).toHaveCount(0);
  await expect(plannerTask(page, "demo-focus", "braindump")).toBeVisible();
});

test("moves a planned task back to Braindump with the keyboard", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers the reverse cross-list keyboard drag contract."
  );
  await gotoPlanner(page);

  const moveControl = plannerTask(page, "demo-focus", "2026-07-27").locator(
    "[data-task-keyboard-move-control]"
  );
  await expect(moveControl).toHaveAccessibleName(
    /^Move Shape the day before it shapes you\. Current list:/
  );
  await moveControl.focus();
  await moveControl.press("Space");

  const dragStatus = plannerDragStatus(page);
  let reachedBraindump = false;
  for (let step = 0; step < 8; step += 1) {
    const previousStatus = await dragStatus.textContent();
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => dragStatus.textContent()).not.toBe(previousStatus);
    if ((await dragStatus.textContent())?.includes("Braindump")) {
      reachedBraindump = true;
      break;
    }
  }
  expect(reachedBraindump).toBe(true);
  await page.keyboard.press("Space");

  await expect(appNotification(page, /Moved Shape the day before it shapes you/)).toHaveCount(0);
  await expect(plannerActionStatus(page)).toHaveText(
    "Moved Shape the day before it shapes you to Braindump."
  );
  await expect(plannerTask(page, "demo-focus", "2026-07-27")).toHaveCount(0);
  await expect(plannerTask(page, "demo-focus", "braindump")).toBeVisible();
});

test("activates touch dragging only after the card hold delay", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-mobile-375",
    "Chromium exposes deterministic native touch input for the mobile reference."
  );
  await gotoPlanner(page);

  const source = plannerTask(page, "demo-focus", "2026-07-27");
  const target = page.locator('[data-task-id="demo-review"]');
  const targetBox = await target.boundingBox();
  expect(targetBox).not.toBeNull();

  const cdp = await page.context().newCDPSession(page);
  const titleSurface = source.locator("[data-task-card-details]");
  const titleSurfaceBox = await titleSurface.boundingBox();
  expect(titleSurfaceBox).not.toBeNull();
  const start = {
    x: titleSurfaceBox!.x + titleSurfaceBox!.width / 2,
    y: titleSurfaceBox!.y + titleSurfaceBox!.height / 2
  };
  const end = {
    x: targetBox!.x + targetBox!.width - 36,
    y: targetBox!.y + targetBox!.height + 56
  };
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ ...start, id: 1 }]
  });
  await page.waitForTimeout(150);
  await expect(plannerDragStatus(page)).toBeEmpty();
  await page.waitForTimeout(125);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: start.x + 1, y: start.y + 1, id: 1 }]
  });
  await expect(plannerDragStatus(page)).toHaveText(
    /^(?:Picked up )?Shape the day before it shapes you(?:\.|, Monday, July 27, 2026, position 1 of 2\.)$/
  );
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ ...end, id: 1 }]
  });
  await expect(plannerDragStatus(page)).toHaveText(
    /Shape the day before it shapes you, Monday, July 27, 2026, position 2 of 2\./
  );
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: []
  });

  await expect(page.getByRole("dialog", { name: /^Task details for/ })).toHaveCount(0);

  const todayTasks = page.locator(
    '[data-task-group="2026-07-27"] [data-task-id]:not([aria-hidden="true"])'
  );
  await expect(plannerActionStatus(page)).toHaveText(/Moved Shape the day/);
  await expect(todayTasks.nth(0)).toHaveAttribute("data-task-id", "demo-review");
  await expect(todayTasks.nth(1)).toHaveAttribute("data-task-id", "demo-focus");
});

test("provides one-day mobile navigation below the desktop breakpoint", async ({
  page
}, testInfo) => {
  test.skip(!isCompactLayout(page), "Compact-layout behavior is below 768 CSS pixels.");
  await gotoPlanner(page);

  const mobileTask = plannerTask(page, "demo-focus", "2026-07-27");
  await expect(mobileTask.getByText("Complete", { exact: true })).toHaveCount(0);
  await expect(mobileTask.getByText("Planning", { exact: true })).toBeVisible();
  await expect(mobileTask.getByText("High priority", { exact: true })).toBeHidden();
  await expect(
    mobileTask.getByRole("button", {
      name: "Priority for Shape the day before it shapes you: High priority"
    })
  ).toBeVisible();
  await expect(
    mobileTask.getByRole("combobox", {
      name: "List for Shape the day before it shapes you: Planning"
    })
  ).toBeVisible();
  await expect(
    mobileTask.getByRole("button", {
      name: "More actions for Shape the day before it shapes you"
    })
  ).toBeVisible();
  await plannerTaskDetails(
    page,
    "demo-focus",
    "Shape the day before it shapes you",
    "2026-07-27"
  ).dispatchEvent("contextmenu");
  await expect(page.locator('[data-slot="context-menu-content"]')).toHaveCount(0);

  const mobileNavigation = page.getByRole("navigation", { name: "Mobile navigation" });
  const mobileNavigationItems = mobileNavigation.locator(":scope > *");
  const plannerItem = mobileNavigation.getByRole("button", { name: "Planner" });
  const braindumpItem = mobileNavigation.getByRole("button", { name: "Braindump" });

  await expect(mobileNavigation).toBeVisible();
  await expect(mobileNavigationItems).toHaveCount(3);
  await expect(mobileNavigationItems.nth(0)).toContainText("Braindump");
  await expect(mobileNavigationItems.nth(1)).toContainText("Planner");
  await expect(mobileNavigationItems.nth(2)).toContainText("Tasks");
  await expect(mobileNavigation.getByRole("button", { name: "Account" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Open account menu for/ })).toBeVisible();
  await expect(plannerItem).toHaveAttribute("aria-current", "page");
  await expect(plannerItem).toHaveClass(/bg-accent/);

  await braindumpItem.click();
  await expect(page.getByRole("complementary", { name: "Braindump" })).toBeVisible();
  await expect(braindumpItem).toHaveAttribute("aria-current", "page");
  await expect(braindumpItem).toHaveClass(/bg-accent/);

  await plannerItem.click();
  await expect(page.getByRole("region", { name: "Weekly planner" })).toBeVisible();
  await expect(plannerItem).toHaveAttribute("aria-current", "page");
  await expect(plannerItem).toHaveClass(/bg-accent/);

  testInfo.annotations.push({
    type: "viewport",
    description: `${page.viewportSize()?.width}x${page.viewportSize()?.height}`
  });
});
