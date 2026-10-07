import { expect, test } from "@playwright/test";

import {
  gotoPlanner,
  installSoundFeedbackProbe,
  isCompactLayout,
  openBraindumpOnCompactLayout,
  plannerComposer,
  plannerTaskDetails,
  plannerTaskInspector,
  runsInteractionChecks,
  soundFeedbackOscillatorCount
} from "../helpers";

test.use({ serviceWorkers: "block" });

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

  await expect(page.getByRole("listbox")).toHaveCount(0);
  const newTask = page.locator('[data-product-shell-new-task-trigger="true"]');
  await expect(newTask).toHaveAttribute("data-quick-add-shortcut-ready", "true");
  await newTask.focus();
  await expect(newTask).toBeFocused();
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

  await expect(newTask).toHaveAttribute("data-quick-add-shortcut-ready", "true");
  await newTask.focus();
  await expect(newTask).toBeFocused();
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
    await expect(quickAdd).toHaveCount(0);
    await expect(taskButton).toBeFocused();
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
