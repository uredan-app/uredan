import { expect, test } from "@playwright/test";

import { createDemoTasks, type PlannerTask } from "../../src/lib/planner";
import {
  appNotification,
  gotoPlanner,
  plannerActionStatus,
  plannerDragStatus,
  plannerTask,
  plannerTaskDetails,
  plannerTaskInspector,
  runsInteractionChecks
} from "../helpers";
import {
  nonInteractiveTaskCardPoint,
  taskCardInteractiveSelector,
  waitForStableDragGeometry
} from "./helpers";

test.use({ serviceWorkers: "block" });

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
  await expect(plannerDragStatus(page)).toContainText("Shape the day before it shapes you");
  await expect(plannerTask(page, "demo-focus", "2026-07-27")).toHaveAttribute(
    "data-task-dragging",
    "true"
  );
  await page.keyboard.press("ArrowDown");
  await expect(plannerDragStatus(page)).toContainText("position 2 of 2");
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
  await expect(plannerDragStatus(page)).toContainText("Shape the day before it shapes you");
  await expect(plannerTask(page, "demo-focus", "2026-07-27")).toHaveAttribute(
    "data-task-dragging",
    "true"
  );
  await page.keyboard.press("ArrowDown");
  await expect(plannerDragStatus(page)).toContainText("position 2 of 2");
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
  await page.getByRole("button", { name: "Collapse Braindump" }).click();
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
  await expect(source).toHaveAttribute("data-task-dragging", "true");
  await page.mouse.move(
    destinationBox!.x + destinationBox!.width * 0.5,
    destinationBox!.y + Math.min(destinationBox!.height - 120, 360),
    { steps: 24 }
  );
  await expect(destination.locator('[data-planning-insertion="2026-07-28:1"]')).toHaveAttribute(
    "data-drop-target",
    "true"
  );

  // Capture deferred React and sensor work, not only the activation event.
  await page.waitForTimeout(1_500);
  await page.keyboard.press("Escape");
  await expect(plannerDragStatus(page)).toHaveText("Move cancelled.");
  await page.mouse.up();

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
  const sourceBox = await source.boundingBox();
  expect(destinationBox).not.toBeNull();
  expect(todayBox).not.toBeNull();
  expect(sourceBox).not.toBeNull();

  const start = await nonInteractiveTaskCardPoint(page, source);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y + 8, { steps: 3 });
  await expect(page.locator("[data-planner-scroll-container]")).not.toHaveAttribute(
    "data-planner-panning",
    "true"
  );
  await expect(source).toHaveAttribute("data-task-dragging", "true");
  await page.mouse.move(
    destinationBox!.x + destinationBox!.width / 2,
    Math.min(todayBox!.y + todayBox!.height - 80, destinationBox!.y + destinationBox!.height + 240),
    { steps: 12 }
  );

  await expect(trailingInsertion).toHaveAttribute("data-drop-target", "true");
  // The gap opens to the dragged card's own height, not a fixed placeholder.
  await expect
    .poll(() => trailingInsertion.evaluate((element) => element.getBoundingClientRect().height))
    .toBeCloseTo(sourceBox!.height, 0);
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
  await expect(
    today.getByText("Calendar events could not be loaded. Tasks are unaffected.", { exact: true })
  ).toBeVisible();

  const sourceBox = await source.boundingBox();
  expect(sourceBox).not.toBeNull();
  const start = await nonInteractiveTaskCardPoint(page, source);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y + 8, { steps: 3 });
  await expect(source).toHaveAttribute("data-task-dragging", "true");
  await waitForStableDragGeometry(destinationTask);
  await expect(destinationTask.locator("[data-task-card-insertion]").first()).toHaveAttribute(
    "data-task-card-insertion-enabled",
    "true"
  );
  const destinationBox = await destinationTask.boundingBox();
  expect(destinationBox).not.toBeNull();
  // Keep the point fixed while the gap opens and shifts the card beneath it.
  await page.mouse.move(
    destinationBox!.x + destinationBox!.width / 2,
    destinationBox!.y + destinationBox!.height / 4,
    { steps: 12 }
  );

  await expect(precedingInsertion).toHaveAttribute("data-drop-target", "true");
  // The gap opens to the dragged card's own height, not a fixed placeholder.
  await expect
    .poll(() => precedingInsertion.evaluate((element) => element.getBoundingClientRect().height))
    .toBeCloseTo(sourceBox!.height, 0);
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
  await expect(
    today.getByText("Calendar events could not be loaded. Tasks are unaffected.", { exact: true })
  ).toBeVisible();
  const sourceBox = await source.boundingBox();
  expect(sourceBox).not.toBeNull();
  const start = await nonInteractiveTaskCardPoint(page, source);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y + 8, { steps: 3 });
  await expect(source).toHaveAttribute("data-task-dragging", "true");
  await waitForStableDragGeometry(destinationTask);
  await expect(destinationTask.locator("[data-task-card-insertion]").first()).toHaveAttribute(
    "data-task-card-insertion-enabled",
    "true"
  );
  await expect
    .poll(async () => {
      const destinationBox = await destinationTask.boundingBox();
      expect(destinationBox).not.toBeNull();
      await page.mouse.move(
        destinationBox!.x + destinationBox!.width / 2,
        destinationBox!.y + (destinationBox!.height * 3) / 4,
        { steps: 4 }
      );
      return followingInsertion.getAttribute("data-drop-target");
    })
    .toBe("true");

  await expect(followingInsertion).toHaveAttribute("data-drop-target", "true");
  // The gap opens to the dragged card's own height, not a fixed placeholder.
  await expect
    .poll(() => followingInsertion.evaluate((element) => element.getBoundingClientRect().height))
    .toBeCloseTo(sourceBox!.height, 0);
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

test("moves a sidebar-filtered task across days with a pointer drag", async ({
  page
}, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("desktop-1280"),
    "Pointer drag runs on each desktop browser engine reference."
  );
  await gotoPlanner(page);

  const sidebar = page.getByRole("complementary", { name: "Planner quick links" });
  await sidebar.getByRole("button", { name: "Important" }).click();
  const source = plannerTask(page, "demo-focus", "2026-07-27");
  await expect(source).toBeVisible();
  await expect(plannerTask(page, "demo-review", "2026-07-27")).toHaveCount(0);
  await expect(source.locator("[data-task-card-insertion]").first()).toHaveAttribute(
    "data-task-card-insertion-enabled",
    "true"
  );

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

  await expect(plannerActionStatus(page)).toHaveText(
    "Moved Shape the day before it shapes you to Tuesday, July 28, 2026."
  );
  await expect(plannerTask(page, "demo-focus", "2026-07-28")).toBeVisible();
  await expect(plannerTask(page, "demo-review", "2026-07-27")).toHaveCount(0);

  await sidebar.getByRole("button", { name: "All tasks" }).click();
  await expect(plannerTask(page, "demo-review", "2026-07-27")).toBeVisible();
  await expect(plannerTask(page, "demo-walk", "2026-07-28")).toBeVisible();
  await expect(plannerTask(page, "demo-focus", "2026-07-28")).toBeVisible();
  const tuesdayTasks = page.locator(
    '[data-task-group="2026-07-28"] [data-task-id]:not([aria-hidden="true"])'
  );
  await expect(tuesdayTasks.nth(0)).toHaveAttribute("data-task-id", "demo-walk");
  await expect(tuesdayTasks.nth(1)).toHaveAttribute("data-task-id", "demo-focus");
});

test("moves a sidebar-filtered task across days with the keyboard", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers filtered keyboard placement."
  );
  await gotoPlanner(page);

  const sidebar = page.getByRole("complementary", { name: "Planner quick links" });
  await sidebar.getByRole("button", { name: "Important" }).click();
  const moveControl = plannerTask(page, "demo-focus", "2026-07-27").locator(
    "[data-task-keyboard-move-control]"
  );
  await expect(moveControl).toBeEnabled();
  await moveControl.focus();
  await moveControl.press("Space");

  const dragStatus = plannerDragStatus(page);
  await expect(dragStatus).toHaveText(
    /^(?:Picked up )?Shape the day before it shapes you(?:\.|, Monday, July 27, 2026, position 1 of 2\.)$/
  );
  const source = plannerTask(page, "demo-focus", "2026-07-27");
  await expect(source).toHaveAttribute("data-task-dragging", "true");
  await waitForStableDragGeometry(source);
  await page.keyboard.press("ArrowRight");
  await expect(dragStatus).toHaveText(
    /^Shape the day before it shapes you, Tuesday, July 28, 2026, position [12] of 2\.$/
  );
  await page.keyboard.press("Space");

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
