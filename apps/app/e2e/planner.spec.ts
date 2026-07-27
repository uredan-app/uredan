import { expect, test } from "@playwright/test";

import {
  APP_URL,
  gotoPlanner,
  isCompactLayout,
  openBraindumpOnCompactLayout,
  plannerActionStatus,
  plannerDragStatus,
  plannerTask,
  runsInteractionChecks
} from "./helpers";

test("updates an explicit saved timezone from the nonblocking device mismatch prompt", async ({
  page,
  context
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await context.addCookies([
    {
      name: "nunc_timezone",
      value: "Europe/Zagreb",
      domain: "localhost",
      path: "/"
    }
  ]);

  await page.goto(`${APP_URL}/settings`);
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
  await expect(page.getByLabel("Time zone")).toHaveValue("UTC");
  await expect(mismatch).toBeHidden();

  await page.reload();
  await expect(mismatch).toHaveCount(0);
  await expect(page.getByLabel("Time zone")).toHaveValue("UTC");
});

test("persists a Braindump capture in the isolated mock planner", async ({ page }, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);
  await openBraindumpOnCompactLayout(page);

  const capture = page.getByPlaceholder("Capture anything");
  await capture.fill("Bring the library book");
  await capture.press("Enter");
  const capturedTask = page
    .getByRole("complementary", { name: "Braindump" })
    .getByRole("button", { name: "Bring the library book", exact: true });
  await expect(capturedTask).toBeVisible();

  await page.reload();
  await openBraindumpOnCompactLayout(page);
  await expect(capturedTask).toBeVisible();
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
  const pricing = page.getByRole("dialog", { name: "Keep planning with Nunc" });
  await expect(pricing).toContainText("€9.99");
  await expect(pricing).toContainText("€7.99/week");
  await expect(pricing).toContainText("€407.49 billed once yearly");
  await expect(pricing).toContainText("your tasks stay safe if access becomes read-only");
});

test("opens and saves the task editor using only the keyboard", async ({ page }, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);

  const task = page
    .locator('[data-task-id="demo-focus"]')
    .getByRole("button", { name: /^Shape the day before it shapes you/ });
  await task.focus();
  await task.press("Enter");

  const editor = page.getByRole("dialog", { name: "Edit task" });
  const title = editor.getByRole("textbox", { name: "Task", exact: true });
  await expect(title).toBeFocused();
  await title.fill("Shape the launch plan");
  const save = editor.getByRole("button", { name: "Save changes" });
  await save.focus();
  await save.press("Enter");

  await expect(editor).toBeHidden();
  await expect(
    plannerTask(page, "demo-focus").getByRole("button", { name: /^Shape the launch plan/ })
  ).toBeVisible();
});

test("keeps an arbitrary date-only task across navigation and reload", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);

  const taskCard = plannerTask(page, "demo-focus");
  await taskCard.getByRole("button", { name: /^Shape the day before it shapes you/ }).click();
  const editor = page.getByRole("dialog", { name: "Edit task" });
  await editor.getByLabel("Date").fill("2026-08-20");
  await editor.getByRole("button", { name: "Save changes" }).click();
  await expect(editor).toBeHidden();
  await expect(taskCard).toHaveCount(0);

  async function openDestinationRange() {
    for (let offset = 0; offset < 3; offset += 1) {
      await page.getByRole("button", { name: "Next seven days" }).click();
    }
    if (isCompactLayout(page)) {
      await page.getByRole("button", { name: "Thursday, August 20, 2026" }).click();
    }
  }

  await openDestinationRange();
  const destinationTask = plannerTask(page, "demo-focus", "2026-08-20");
  await expect(
    destinationTask.getByRole("button", { name: /^Shape the day before it shapes you/ })
  ).toBeVisible();

  await page.reload();
  await openDestinationRange();
  await expect(
    destinationTask.getByRole("button", { name: /^Shape the day before it shapes you/ })
  ).toBeVisible();
});

test("moves tasks through Today, Tomorrow, Braindump, and relative-position controls", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);

  const title = "Shape the day before it shapes you";
  await plannerTask(page, "demo-focus", "2026-07-27")
    .getByRole("button", { name: `Move ${title}`, exact: true })
    .click();
  let movement = page.getByRole("dialog", { name: "Move task" });
  await movement.getByRole("button", { name: "Tomorrow" }).click();
  await expect(movement).toBeHidden();
  await expect(plannerTask(page, "demo-focus", "2026-07-28")).toBeVisible();

  await plannerTask(page, "demo-focus", "2026-07-28")
    .getByRole("button", { name: `Move ${title}`, exact: true })
    .click();
  movement = page.getByRole("dialog", { name: "Move task" });
  await movement.getByRole("button", { name: "Braindump" }).click();
  await expect(movement).toBeHidden();
  await expect(page.getByRole("complementary", { name: "Braindump" })).toContainText(title);

  const moveFromBraindump = plannerTask(page, "demo-focus", "braindump").getByRole("button", {
    name: `Move ${title}`,
    exact: true
  });
  await moveFromBraindump.focus();
  await moveFromBraindump.press("Enter");
  movement = page.getByRole("dialog", { name: "Move task" });
  await movement.getByRole("combobox", { name: "Position" }).click();
  await page.getByRole("option", { name: "Before Review launch notes" }).click();
  await movement.getByRole("button", { name: "Move task" }).click();
  await expect(movement).toBeHidden();

  const todayTasks = page.locator(
    '[data-task-group="2026-07-27"] [data-task-id]:not([aria-hidden="true"])'
  );
  await expect(todayTasks.nth(0)).toHaveAttribute("data-task-id", "demo-focus");
  await expect(todayTasks.nth(1)).toHaveAttribute("data-task-id", "demo-review");
});

test("rolls back a failed move and explains the failure inside the open dialog", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page, { failMutations: true });

  const title = "Shape the day before it shapes you";
  await page.getByRole("button", { name: `Move ${title}`, exact: true }).click();
  const movement = page.getByRole("dialog", { name: "Move task" });
  await movement.getByRole("button", { name: "Tomorrow" }).click();

  await expect(movement).toBeVisible();
  await expect(movement.getByRole("alert")).toContainText("The task could not be moved");
  await expect(
    page.locator('[data-task-group="2026-07-27"] [data-task-id="demo-focus"]')
  ).toHaveCount(1);
  await expect(
    page.locator('[data-task-group="2026-07-28"] [data-task-id="demo-focus"]')
  ).toHaveCount(0);

  await page.keyboard.press("Escape");
  await expect(movement).toBeHidden();
  await expect(
    plannerTask(page, "demo-focus").getByRole("button", { name: /^Shape the day before it/ })
  ).toBeFocused();
});

test("guards deletion with a named confirmation dialog", async ({ page }, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);

  const taskCard = page.locator('[data-task-id="demo-review"]');
  const task = taskCard.getByRole("button", { name: /^Review launch notes/ });
  await task.focus();
  await task.press("Enter");

  const editor = page.getByRole("dialog", { name: "Edit task" });
  const deleteAction = editor.getByRole("button", { name: "Delete", exact: true });
  await deleteAction.focus();
  await deleteAction.press("Enter");

  const confirmation = page.getByRole("dialog", { name: "Delete this task?" });
  await expect(confirmation).toContainText("“Review launch notes” will be removed");
  const confirmDelete = confirmation.getByRole("button", { name: "Delete task" });
  await confirmDelete.focus();
  await confirmDelete.press("Enter");

  await expect(confirmation).toBeHidden();
  await expect(taskCard).toHaveCount(0);
});

test("restores a failed deletion and explains the failure inside the confirmation", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page, { failMutations: true });

  const todayTasks = page.locator(
    '[data-task-group="2026-07-27"] [data-task-id]:not([aria-hidden="true"])'
  );
  const taskCard = plannerTask(page, "demo-review", "2026-07-27");
  await taskCard.getByRole("button", { name: /^Review launch notes/ }).click();
  await page
    .getByRole("dialog", { name: "Edit task" })
    .getByRole("button", { name: "Delete", exact: true })
    .click();

  const confirmation = page.getByRole("dialog", { name: "Delete this task?" });
  await confirmation.getByRole("button", { name: "Delete task" }).click();

  await expect(confirmation).toBeVisible();
  await expect(confirmation.getByRole("alert")).toContainText("The task could not be deleted");
  await expect(todayTasks).toHaveCount(2);
  await expect(todayTasks.nth(0)).toHaveAttribute("data-task-id", "demo-focus");
  await expect(todayTasks.nth(1)).toHaveAttribute("data-task-id", "demo-review");

  await confirmation.getByRole("button", { name: "Keep task" }).click();
  await expect(confirmation).toBeHidden();
  await expect(taskCard.getByRole("button", { name: /^Review launch notes/ })).toBeFocused();
});

test("disables every planner mutation in the read-only fixture", async ({ page }, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page, { readOnly: true });

  const taskCard = page.locator('[data-task-id="demo-focus"]');
  await expect(taskCard.getByRole("checkbox")).toBeDisabled();
  await expect(
    taskCard.getByRole("button", {
      name: "Move Shape the day before it shapes you",
      exact: true
    })
  ).toBeDisabled();
  await expect(
    taskCard.getByRole("button", { name: /Current list: Monday, July 27, 2026/ })
  ).toBeDisabled();

  await taskCard.getByRole("button", { name: /^Shape the day before it shapes you/ }).click();
  const editor = page.getByRole("dialog", { name: "Edit task" });
  await expect(editor).toContainText(
    "Task changes and deletion are unavailable while the planner is read-only."
  );
  await expect(editor.getByRole("button", { name: "Delete" })).toBeDisabled();
  await expect(editor.getByRole("button", { name: "Save changes" })).toBeDisabled();
});

test("announces keyboard drag activation and cancellation", async ({ page }, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoPlanner(page);

  const handle = page.getByRole("button", {
    name: /^Move Shape the day before it shapes you\. Current list:/
  });
  await handle.focus();
  await handle.press("Space");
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

  const handle = page.getByRole("button", {
    name: /^Move Shape the day before it shapes you\. Current list:/
  });
  await handle.focus();
  await handle.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");

  const todayTasks = page.locator(
    '[data-task-group="2026-07-27"] [data-task-id]:not([aria-hidden="true"])'
  );
  await expect(todayTasks.nth(0)).toHaveAttribute("data-task-id", "demo-review");
  await expect(todayTasks.nth(1)).toHaveAttribute("data-task-id", "demo-focus");
  await expect(plannerActionStatus(page)).toHaveText(/Moved Shape the day.*Monday, July 27, 2026/);
});

test("moves a task across days with a pointer drag", async ({ page }, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("desktop-1280"),
    "Pointer drag runs on each desktop browser engine reference."
  );
  await gotoPlanner(page);

  const source = page.getByRole("button", {
    name: /^Move Shape the day before it shapes you\. Current list:/
  });
  const destination = page.locator('[data-task-group="2026-07-28"]');
  const sourceBox = await source.boundingBox();
  const destinationBox = await destination.boundingBox();
  expect(sourceBox).not.toBeNull();
  expect(destinationBox).not.toBeNull();

  const startX = sourceBox!.x + sourceBox!.width / 2;
  const startY = sourceBox!.y + sourceBox!.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 12, startY + 8, { steps: 3 });
  await page.mouse.move(
    destinationBox!.x + destinationBox!.width * 0.85,
    destinationBox!.y + Math.min(destinationBox!.height - 120, 360),
    { steps: 16 }
  );
  await expect(destination).toHaveAttribute("data-drop-target", "true");
  await page.mouse.up();

  await expect(plannerActionStatus(page)).toHaveText(/Moved Shape the day.*Tuesday, July 28, 2026/);
  await expect(plannerTask(page, "demo-focus", "2026-07-28")).toBeVisible();
});

test("activates touch dragging only after the handle hold delay", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-mobile-375",
    "Chromium exposes deterministic native touch input for the mobile reference."
  );
  await gotoPlanner(page);

  const source = page.getByRole("button", {
    name: /^Move Shape the day before it shapes you\. Current list:/
  });
  const target = page.locator('[data-task-id="demo-review"]');
  const sourceBox = await source.boundingBox();
  const targetBox = await target.boundingBox();
  expect(sourceBox).not.toBeNull();
  expect(targetBox).not.toBeNull();

  const cdp = await page.context().newCDPSession(page);
  const start = {
    x: sourceBox!.x + sourceBox!.width / 2,
    y: sourceBox!.y + sourceBox!.height / 2
  };
  const end = {
    x: targetBox!.x + targetBox!.width / 2,
    y: targetBox!.y + targetBox!.height - 8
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
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: []
  });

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

  const mobileNavigation = page.getByRole("navigation", { name: "Mobile navigation" });
  await expect(mobileNavigation).toBeVisible();
  await mobileNavigation.getByRole("button", { name: "Braindump" }).click();
  await expect(page.getByRole("complementary", { name: "Braindump" })).toBeVisible();
  await mobileNavigation.getByRole("button", { name: "Planner" }).click();
  await expect(page.getByRole("region", { name: "Seven-day planner" })).toBeVisible();

  testInfo.annotations.push({
    type: "viewport",
    description: `${page.viewportSize()?.width}x${page.viewportSize()?.height}`
  });
});
