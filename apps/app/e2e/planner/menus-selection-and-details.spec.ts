import { expect, test } from "@playwright/test";

import {
  APP_URL,
  appNotification,
  expandPlannerCompletedSection,
  expectNoDocumentOverflow,
  gotoPlanner,
  installSoundFeedbackProbe,
  isCompactLayout,
  mobileDayButton,
  openBraindumpOnCompactLayout,
  plannerActionStatus,
  plannerCompletedDisclosure,
  plannerComposer,
  plannerTask,
  plannerTaskDayPicker,
  plannerTaskDetails,
  plannerTaskInspector,
  revealPlannerTaskControls,
  runsInteractionChecks,
  soundFeedbackOscillatorCount
} from "../helpers";
import { emptyDesktopPlannerPoint, nonInteractiveTaskCardPoint } from "./helpers";

test.use({ serviceWorkers: "block" });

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
  const iconOnlyListText = firstArticle.getByText("Planning", { exact: true });
  const iconOnlyValueText = firstArticle.getByText("High priority", { exact: true });
  const unsetPriorityText = plannerTask(page, "demo-book", "braindump").getByText("No priority", {
    exact: true
  });
  await expect(firstArticle.getByText("Complete", { exact: true })).toHaveCount(0);
  await expect(iconOnlyListText).toBeHidden();
  await expect(iconOnlyValueText).toBeHidden();
  await expect(unsetPriorityText).toBeHidden();
  await expect(firstUnsetDue).toHaveCSS("opacity", "0");
  await expect(unsetPriority).toHaveCSS("opacity", "0");
  await expect(unsetPriority).toHaveCSS("width", "0px");
  await plannerTask(page, "demo-book", "braindump").hover();
  await expect(unsetPriority).toHaveCSS("opacity", "1");
  await firstArticle.hover();
  await expect(iconOnlyListText).toBeHidden();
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
  await expect(singleMenu.getByRole("menuitem", { name: "Copy for assistant" })).toBeVisible();
  await expect(singleMenu.getByRole("menuitem", { name: "Open in Codex" })).toBeVisible();
  for (const property of ["List", "Label", "Priority", "Status", "Plan", "Due date"]) {
    await expect(singleMenu.getByRole("menuitem", { name: property, exact: true })).toBeVisible();
  }
  await expect(firstArticle).toHaveAttribute("data-selected", "true");

  await singleMenu.getByRole("menuitem", { name: "Copy as Markdown" }).click();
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
  await expect(multiMenu.getByRole("menuitem", { name: "Copy for assistant" })).toHaveCount(0);
  await expect(multiMenu.getByRole("menuitem", { name: "Open in Codex" })).toHaveCount(0);
  for (const property of ["List", "Label", "Priority", "Status", "Plan", "Due date"]) {
    await expect(multiMenu.getByRole("menuitem", { name: property, exact: true })).toBeVisible();
  }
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
  await expect(taskDetailsDialog.getByRole("button", { name: "Copy for assistant" })).toBeVisible();
  await expect(taskDetailsDialog.getByRole("button", { name: "Open in Codex" })).toBeVisible();
  await expectNoDocumentOverflow(page);
});

test("restores assistant copy and device messages without changing ordinary copy", async ({
  page,
  context
}, testInfo) => {
  test.skip(
    !testInfo.project.name.startsWith("chromium-"),
    "Chromium covers clipboard export at all four responsive reference sizes."
  );
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: APP_URL });
  await page.goto(`${APP_URL}/settings/appearance`);
  const prefix = page.getByRole("textbox", { name: "Before each task" });
  const suffix = page.getByRole("textbox", { name: "After each task" });
  await prefix.fill("Keep changes scoped.");
  await suffix.fill("Report the verification.");
  await page.getByRole("button", { name: "Save assistant copy" }).click();
  await expect(page.getByText("Assistant copy messages saved on this device.")).toBeVisible();
  await page.reload();
  await expect(prefix).toHaveValue("Keep changes scoped.");
  await expect(suffix).toHaveValue("Report the verification.");
  await gotoPlanner(page);
  await plannerTaskDetails(
    page,
    "demo-focus",
    "Shape the day before it shapes you",
    "2026-07-27"
  ).click();
  const inspector = page.getByRole("dialog", {
    name: "Task details for Shape the day before it shapes you"
  });
  const copy = inspector.getByRole("button", { name: "Copy for assistant" });
  await copy.focus();
  await copy.press("Enter");
  await expect(
    inspector.getByRole("status").filter({ hasText: "Assistant handoff copied" })
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(
      "Keep changes scoped.\n\nWork on this Uredan task. Use the task ID to reference it through Uredan if needed.\n\n" +
        "Uredan task ID: demo-focus\n\n- [ ] Shape the day before it shapes you\n    Choose the one outcome that would make today feel complete.\n\nReport the verification."
    );
  await expect(inspector.getByRole("button", { name: "Open in Codex" })).toBeEnabled();
  await expectNoDocumentOverflow(page);
  await page.screenshot({ path: testInfo.outputPath("restored-assistant-handoff.png") });
  await page.keyboard.press("Escape");
  await plannerTaskDetails(
    page,
    "demo-focus",
    "Shape the day before it shapes you",
    "2026-07-27"
  ).focus();
  await page.keyboard.press("Control+C");
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(
      "- [ ] Shape the day before it shapes you\n    Choose the one outcome that would make today feel complete."
    );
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

  await expect(plannerCompletedDisclosure(page, "2026-07-27", 1)).toHaveAttribute(
    "aria-expanded",
    "false"
  );
  await expandPlannerCompletedSection(page, "2026-07-27", 1);
  await expect(task.getByRole("button", { name: `Reopen: ${title}` })).toBeVisible();
  await expect(task.getByRole("button", { name: `Status for ${title}: Done` })).toBeVisible();
  await expect(plannerActionStatus(page)).toContainText(`${title} moved to Done.`);
});

test("sets status for a desktop Planner multi-selection", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "Fine-pointer context-menu status paths need one desktop reference."
  );
  await gotoPlanner(page);

  const firstTitle = "Shape the day before it shapes you";
  const secondTitle = "Review launch notes";
  const firstTask = plannerTask(page, "demo-focus", "2026-07-27");
  const secondTask = plannerTask(page, "demo-review", "2026-07-27");
  const secondDetails = plannerTaskDetails(page, "demo-review", secondTitle, "2026-07-27");

  const firstCardPoint = await nonInteractiveTaskCardPoint(page, firstTask);
  await page.keyboard.down("Meta");
  await page.mouse.click(firstCardPoint.x, firstCardPoint.y);
  await page.keyboard.up("Meta");
  const secondCardPoint = await nonInteractiveTaskCardPoint(page, secondTask);
  await page.keyboard.down("Shift");
  await page.mouse.click(secondCardPoint.x, secondCardPoint.y);
  await page.keyboard.up("Shift");
  await expect(firstTask.getByRole("article")).toHaveAttribute("data-selected", "true");
  await expect(secondTask.getByRole("article")).toHaveAttribute("data-selected", "true");

  await secondDetails.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Actions for 2 tasks selected" });
  await menu.getByRole("menuitem", { name: "Status", exact: true }).hover();
  await page
    .getByRole("menu", { name: "Status", exact: true })
    .getByRole("menuitem", { name: "Doing", exact: true })
    .click();

  await expect(
    firstTask.getByRole("button", { name: `Status for ${firstTitle}: Doing` })
  ).toBeVisible();
  await expect(
    secondTask.getByRole("button", { name: `Status for ${secondTitle}: Doing` })
  ).toBeVisible();
  await expect(plannerActionStatus(page)).toContainText("moved to Doing.");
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
  await expect(menu.getByRole("menuitem", { name: "Copy for assistant" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Open in Codex" })).toBeVisible();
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
  await expect(plannerCompletedDisclosure(page, "2026-07-27", 1)).toHaveAttribute(
    "aria-expanded",
    "false"
  );
  await expect(firstTask).toHaveCount(0);
  await expect(page.locator('[data-slot="task-card"][data-selected]')).toHaveCount(0);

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
  const dayPicker = page.getByRole("dialog").filter({
    has: page.getByRole("heading", { name: "Move task", exact: true })
  });
  await expect(dayPicker.getByRole("button", { name: "Remove from plan" })).toHaveCount(0);
  await dayPicker.getByRole("button", { name: "Today" }).click();
  await expect(dayPicker).toBeHidden();
  await expect(unplannedField).toHaveAccessibleName("Change task date: Today");
  await unplannedField.click();
  await expect(dayPicker.getByRole("button", { name: "Remove from plan" })).toBeVisible();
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

test("duplicates a task as a local command while offline", async ({ page, context }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "The fine-pointer context-menu reference covers local duplication."
  );
  await gotoPlanner(page);
  await context.setOffline(true);
  await expect(
    page.getByText("Offline · Your saved tasks are available on this device.")
  ).toBeVisible();

  const title = "Shape the day before it shapes you";
  const day = page.locator('[data-task-group="2026-07-27"]');
  await plannerTaskDetails(page, "demo-focus", title, "2026-07-27").click({ button: "right" });
  const menu = page.getByRole("menu", { name: `Actions for ${title}` });
  const duplicate = menu.getByRole("menuitem", { name: "Duplicate task" });
  await expect(duplicate).toBeEnabled();
  await duplicate.click();

  await expect(day.locator("[data-task-id]").filter({ hasText: title })).toHaveCount(2);
  await expect(plannerActionStatus(page)).toContainText(`Duplicated ${title}`);

  await context.setOffline(false);
  await page.reload();
  await expect(
    page.locator('[data-task-group="2026-07-27"] [data-task-id]').filter({ hasText: title })
  ).toHaveCount(2);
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
  const plannerCard = plannerTask(page, "demo-focus", "2026-07-27");
  await expect(
    plannerCard.getByRole("button", { name: `Labels for ${title}: Deep work` })
  ).toBeVisible();
  await expect(plannerCard.getByText("Deep work", { exact: true })).toBeHidden();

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
  await expect(plannerCompletedDisclosure(page, "2026-07-27", 1)).toHaveAttribute(
    "aria-expanded",
    "false"
  );
  await expandPlannerCompletedSection(page, "2026-07-27", 1);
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
  // Let the move's scheduled source-day focus restoration finish before the next shortcut.
  await expect(
    page.getByRole("button", { name: "Plan Monday, July 27, 2026", exact: true })
  ).toBeFocused();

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
  // A week the owner has not opened keeps its Backlog collapsed.
  await page.getByRole("button", { name: "Show Backlog for week of August 3, 2026" }).click();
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

  await title.fill("");
  await title.press("Enter");
  await expect(title).toHaveAccessibleDescription("A task needs a title.");
  await expect(inspector.getByText("A task needs a title.")).toBeVisible();
  await title.fill("Shape the launch plan");
  await expect(title).not.toHaveAttribute("aria-describedby");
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

test("keeps a failed title draft through repeated blur and retries once", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await page.emulateMedia({ reducedMotion: "reduce" });
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const titles: string[] = [];
  await page.route("**/api/task-system/tasks/demo-focus", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    const command = route.request().postDataJSON();
    titles.push(command.values.title);
    if (titles.length === 1) {
      await pending;
      return route.fulfill({ status: 503, json: { error: "Title save failed." } });
    }
    return route.fulfill({
      json: {
        task: {
          id: "demo-focus",
          title: command.values.title,
          plannedMinutes: 45,
          priority: "high",
          plannedDate: "2026-07-27",
          backlogWeekStart: null,
          completedAt: null,
          rolloverCount: 0,
          sortKey: 1024,
          version: command.expectedVersion + 1
        }
      }
    });
  });
  await gotoPlanner(page, { failMutations: true });
  await plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you").click();
  const inspector = plannerTaskInspector(page);
  const title = inspector.getByRole("textbox", { name: "Task", exact: true });
  await title.fill("Review the launch plan");
  await title.press("Enter");
  try {
    await expect.poll(() => titles.length).toBe(1);
    await expect(title).not.toBeEditable();
    await expect(inspector.getByText("Saving title…")).toBeVisible();
    await title.focus();
    await title.press("Tab");
  } finally {
    release();
  }
  await expect(title).toHaveAccessibleDescription(/Title save failed.*Enter.*retry/);
  await expect(title).toHaveValue("Review the launch plan");
  await expect(title).toBeEditable();
  await expect(inspector.getByText(/Title save failed/)).toBeInViewport();
  await title.press("Enter");
  await expect(inspector.getByText("Saved", { exact: true })).toBeVisible();
  await expect(title).not.toHaveAttribute("aria-describedby");
  expect(titles).toEqual(["Review the launch plan", "Review the launch plan"]);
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
    await mobileDayButton(page, "Tuesday, July 28, 2026").click();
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
  if (isCompactLayout(page)) {
    await expect(dismissPlannedRepeat).toHaveCSS("opacity", "1");
  } else {
    await expect(dismissPlannedRepeat).toHaveCSS("opacity", "0");
    await plannedRepeat.hover();
    await expect(dismissPlannedRepeat).toHaveCSS("opacity", "1");
    await page.mouse.move(0, 0);
    await dismissPlannedRepeat.focus();
    await expect(dismissPlannedRepeat).toBeFocused();
    await expect(dismissPlannedRepeat).toHaveCSS("opacity", "1");
  }
  await dismissPlannedRepeat.click();
  await expect(plannedRepeat).toHaveCount(0);
  const dismissedRepeatNotification = appNotification(
    page,
    /Dismissed .*Shape the day before it shapes you.*Tuesday, July 28, 2026/
  );
  await expect(dismissedRepeatNotification).toContainText("The repeating schedule stays the same.");
  if (isCompactLayout(page)) {
    await expect(mobileDayButton(page, "Tuesday, July 28, 2026")).toContainText("30m");
  } else {
    await expect(tomorrowDay.getByLabel("30 minutes remaining planned time")).toHaveText("30m");
  }
  await dismissedRepeatNotification.getByRole("button", { name: "Undo" }).click();
  await expect(dismissedRepeatNotification).toBeHidden();
  await expect(plannedRepeat).toBeVisible();
  await expect(dismissPlannedRepeat).toBeFocused();
  if (isCompactLayout(page)) {
    await expect(mobileDayButton(page, "Tuesday, July 28, 2026")).toContainText("1h 15m");
    await mobileDayButton(page, "Wednesday, July 29, 2026").click();
    await expect(
      page.locator('[data-task-group="2026-07-29"] [data-slot="planned-repeat-preview"]')
    ).toHaveCount(0);
    await mobileDayButton(page, "Monday, July 27, 2026").click();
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
  const canReadClipboard = testInfo.project.name.startsWith("chromium");
  if (canReadClipboard) {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: APP_URL });
  }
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
  await expect(
    inspector.getByRole("status").filter({ hasText: "Copied 2 checklist items." })
  ).toBeVisible();
  if (canReadClipboard) {
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      "- [x] Draft outline\n- [ ] Share outline"
    );
  }

  const shareReorder = inspector.getByRole("button", { name: "Reorder Share outline" });
  if (isCompactLayout(page)) {
    await shareReorder.focus();
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Space");
  } else {
    await shareReorder.hover();
    const source = await shareReorder.boundingBox();
    expect(source).not.toBeNull();
    await page.mouse.move(source!.x + source!.width / 2, source!.y + source!.height / 2);
    await page.mouse.down();
    await page.mouse.move(source!.x + source!.width / 2 + 8, source!.y + source!.height / 2, {
      steps: 2
    });
    await expect(
      inspector
        .locator('[data-checklist-item-id]:not([aria-hidden="true"])')
        .filter({ hasText: "Share outline" })
    ).toHaveAttribute("data-dragging", "true");
    const target = await inspector
      .locator('[data-checklist-task-card]:not([aria-hidden="true"])')
      .filter({ hasText: "Draft outline" })
      .boundingBox();
    expect(target).not.toBeNull();
    await page.mouse.move(target!.x + target!.width / 2, target!.y + target!.height / 2, {
      steps: 5
    });
    await expect(
      inspector.getByRole("status").filter({ hasText: "Share outline, position 1 of 2." })
    ).toHaveText("Share outline, position 1 of 2.");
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
  await expect(checklistTrigger).toHaveText(/^\d+\/\d+$/);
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
  await checklistTrigger.focus();
  await checklistTrigger.press("Enter");
  await expect(expandedChecklist).toBeVisible();
  await checklistTrigger.press("Enter");
  await expect(expandedChecklist).toBeHidden();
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
    await expect(plannerActionStatus(page)).toHaveText(
      /^Copied (?:1 task|Shape the day before it shapes you) as Markdown\.$/
    );
    if (canReadClipboard) {
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
        "- [ ] Shape the day before it shapes you\n" +
          "    Choose the one outcome that would make today feel complete.\n" +
          "    - [x] Draft outline\n" +
          "    - [ ] Share outline"
      );
    }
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

  if (!isCompactLayout(page)) await revealPlannerTaskControls(shareOutlineItem);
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

  if (!isCompactLayout(page)) await revealPlannerTaskControls(shareOutlineItem);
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

  if (!isCompactLayout(page)) await revealPlannerTaskControls(shareOutlineItem);
  await shareOutlineItem
    .getByRole("button", { name: "Labels for Share outline: No labels" })
    .click();
  const childLabel = page.getByRole("checkbox", { name: "Apply Deep work" });
  // The checklist task is a replica row: the label shows once its local write commits.
  await childLabel.click();
  await expect(childLabel).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-slot="popover-content"]')).toHaveCount(0);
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
    await expect(scheduledChild).toBeHidden();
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
