import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import {
  APP_URL,
  installSoundFeedbackProbe,
  isCompactLayout,
  runsInteractionChecks,
  soundFeedbackOscillatorCount
} from "./helpers";

type ElementBounds = { x: number; y: number; width: number; height: number };

function elementGap(first: ElementBounds, second: ElementBounds): number {
  const horizontalGap = Math.max(
    first.x - (second.x + second.width),
    second.x - (first.x + first.width),
    0
  );
  const verticalGap = Math.max(
    first.y - (second.y + second.height),
    second.y - (first.y + first.height),
    0
  );
  return Math.hypot(horizontalGap, verticalGap);
}

async function expectTasksShellReady(page: Page) {
  // A document load can briefly leave a second copy of the streamed shell in the
  // page, and a strict locator fails immediately on that transient duplicate.
  await page.waitForFunction(
    () => document.querySelectorAll('[data-tasks-ready="true"]').length === 1
  );
  await expect(page.locator('[data-tasks-ready="true"]')).toBeVisible();
}

async function gotoTasks(page: Page) {
  await page.goto(`${APP_URL}/tasks/today`);
  await expectTasksShellReady(page);
  await expect(page.getByRole("complementary", { name: "Alpha notice" })).toContainText(
    "Uredan is in alpha."
  );
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
}

async function selectTaskView(page: Page, name: string) {
  if (isCompactLayout(page)) {
    await page.getByRole("combobox", { name: "Task view" }).click();
    await page.getByRole("option", { name }).click();
    return;
  }
  await page.getByRole("navigation", { name: "Task views" }).getByRole("button", { name }).click();
}

async function openTaskViewActions(page: Page) {
  await page.getByRole("button", { name: "More task view actions" }).click();
  await expect(page.getByRole("menu")).toBeVisible();
}

function taskNotification(page: Page, title: string): Locator {
  return page.locator("[data-sonner-toast]").filter({ hasText: title });
}

async function dismissTaskNotification(notification: Locator) {
  await expect
    .poll(async () => {
      if ((await notification.count()) === 0) return 0;
      try {
        await notification
          .getByRole("button", { name: "Dismiss notification", exact: true })
          .last()
          .click({ timeout: 1_000 });
      } catch {
        // A timed notification can finish closing while the action awaits stability.
        // Retry only while it remains; removal is also the desired settled outcome.
      }
      return notification.count();
    })
    .toBe(0);
}

test("stages dropped and pasted images in task capture and keeps the Files library central", async ({
  page
}, testInfo) => {
  test.skip(
    !["chromium-mobile-375", "chromium-desktop-1280"].includes(testInfo.project.name),
    "One desktop and one narrow viewport cover the shared attachment journey."
  );
  await gotoTasks(page);

  if (testInfo.project.name === "chromium-desktop-1280") {
    const composer = page.getByRole("textbox", { name: "Add task to Braindump" });
    await composer.evaluate((element) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(["drop-data"], "dropped-plan.png", { type: "image/png" }));
      element.dispatchEvent(
        new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer })
      );
      element.dispatchEvent(
        new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer })
      );
    });
    await expect(page.getByText("dropped-plan.png")).toBeVisible();
    await expect(composer).toBeFocused();
    await composer.fill("Keep dropped plan");
    await page.getByRole("button", { name: "Add task to Braindump" }).click();
    await expect(page.getByText("Keep dropped plan", { exact: true })).toBeVisible();

    await composer.evaluate((element) => {
      const clipboard = new DataTransfer();
      clipboard.setData("text/plain", "https://images.example.test/garden.jpg");
      element.dispatchEvent(
        new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: clipboard })
      );
    });
    await expect(composer).toHaveValue("");
    await expect(page.getByText("images.example.test")).toBeVisible();
    await composer.fill("Review garden photo");
    await page.getByRole("button", { name: "Add task to Braindump" }).click();
    await expect(page.getByText("Review garden photo", { exact: true })).toBeVisible();

    await composer.evaluate((element) => {
      const clipboard = new DataTransfer();
      clipboard.items.add(new File(["image-data"], "garden.png", { type: "image/png" }));
      element.dispatchEvent(
        new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: clipboard })
      );
    });
    await expect(page.getByText("garden.png")).toBeVisible();
    await composer.fill("Keep garden file");
    await page.getByRole("button", { name: "Add task to Braindump" }).click();
    await expect(page.getByText("Keep garden file", { exact: true })).toBeVisible();
  }

  await page.getByRole("button", { name: "Files", exact: true }).click();
  const libraryContent = page.locator('[data-slot="task-library-content"]');
  await expect(libraryContent.getByRole("heading", { name: "Files", exact: true })).toBeVisible();
  const categoryGroup = libraryContent.getByRole("group", { name: "File category" });
  const photosCategory = categoryGroup.getByRole("button", { name: "Photos", exact: true });
  const filesCategory = categoryGroup.getByRole("button", { name: "Files", exact: true });
  const filters = libraryContent.getByRole("button", { name: /^Filters/ });
  const more = libraryContent.getByRole("button", { name: "More task view actions" });
  await expect(photosCategory).toHaveAttribute("aria-pressed", "true");
  const [groupBox, photosBox, filesBox, filtersBox] = await Promise.all([
    categoryGroup.boundingBox(),
    photosCategory.boundingBox(),
    filesCategory.boundingBox(),
    filters.boundingBox()
  ]);
  const expectedControlHeight = isCompactLayout(page) ? 44 : 32;
  for (const box of [groupBox, photosBox, filesBox, filtersBox]) {
    expect(box).not.toBeNull();
    expect(box!.height).toBeCloseTo(expectedControlHeight, 0);
  }
  await expect(filters).toHaveCSS("border-top-width", "0px");
  await expect(more).toHaveCSS("border-top-width", "0px");
  expect(
    await filters.evaluate((element) => element.nextElementSibling?.getAttribute("aria-label"))
  ).toBe("More task view actions");
  await expect(libraryContent.getByRole("heading", { name: "No photos attached" })).toBeVisible();
  await filesCategory.click();
  await expect(libraryContent.getByRole("heading", { name: "No files attached" })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
});

async function openTaskFilters(page: Page) {
  const disclosure = page.getByRole("button", { name: /^Filters/ });
  if ((await disclosure.getAttribute("aria-expanded")) !== "true") {
    await disclosure.click();
  }
  await expect(disclosure).toHaveAttribute("aria-expanded", "true");
}

async function clickNonInteractiveTaskCardSpace(page: Page, details: Locator) {
  const card = details.locator("xpath=ancestor::article");
  const box = await card.boundingBox();
  expect(box).not.toBeNull();
  const point = {
    x: box!.x + box!.width - 4,
    y: box!.y + box!.height / 2
  };
  const interactive = await page.evaluate(({ x, y }) => {
    const target = document.elementFromPoint(x, y);
    return Boolean(
      target?.closest(
        'a, button, input, textarea, select, summary, label, [role="button"], [role="link"], [contenteditable]:not([contenteditable="false"])'
      )
    );
  }, point);
  expect(interactive).toBe(false);

  await page.mouse.click(point.x, point.y);
}

async function dragTaskLibraryNavigationItem(
  source: Locator,
  target: Locator,
  intent: "before" | "after" | "nest" = "after"
) {
  await source.evaluate(
    (sourceElement, payload) => {
      const targetElement = payload.target;
      if (!(targetElement instanceof HTMLElement)) throw new Error("Missing drag target.");
      const rect = targetElement.getBoundingClientRect();
      const clientX = rect.left + rect.width / 2;
      const clientY =
        payload.intent === "before"
          ? rect.top + rect.height * 0.12
          : payload.intent === "after"
            ? rect.top + rect.height * 0.88
            : rect.top + rect.height / 2;
      const transfer = new DataTransfer();
      const point = { clientX, clientY };
      sourceElement.dispatchEvent(
        new DragEvent("dragstart", {
          bubbles: true,
          cancelable: true,
          dataTransfer: transfer,
          ...point
        })
      );
      targetElement.dispatchEvent(
        new DragEvent("dragover", {
          bubbles: true,
          cancelable: true,
          dataTransfer: transfer,
          ...point
        })
      );
      targetElement.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer: transfer,
          ...point
        })
      );
      sourceElement.dispatchEvent(
        new DragEvent("dragend", {
          bubbles: true,
          cancelable: true,
          dataTransfer: transfer,
          ...point
        })
      );
    },
    { target: await target.elementHandle(), intent }
  );
}

async function dragTaskViewCard(page: Page, source: Locator, target: Locator) {
  const [sourceBox, targetBox] = await Promise.all([
    source.locator("[data-task-card-details]").boundingBox(),
    target.boundingBox()
  ]);
  expect(sourceBox).not.toBeNull();
  expect(targetBox).not.toBeNull();
  const start = {
    x: sourceBox!.x + sourceBox!.width / 2,
    y: sourceBox!.y + sourceBox!.height / 2
  };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y + 8, { steps: 3 });
  await page.mouse.move(targetBox!.x + targetBox!.width / 2, targetBox!.y + targetBox!.height / 2, {
    steps: 8
  });
  await page.mouse.up();
}

async function selectTask(page: Page, name: string) {
  const checkbox = page.getByRole("checkbox", { name: `Select ${name}` });
  const positioned = await checkbox.evaluate((element) => {
    const library = element.closest('[data-slot="task-library"]');
    const stickyControls = Array.from(library?.querySelectorAll("div") ?? []).find(
      (candidate) =>
        getComputedStyle(candidate).position === "sticky" &&
        candidate.getBoundingClientRect().height > 0
    );
    const mobileNavigation = document.querySelector<HTMLElement>(
      'nav[aria-label="Mobile navigation"]'
    );
    if (!stickyControls || !mobileNavigation) return false;

    const controlBox = element.getBoundingClientRect();
    const availableTop = stickyControls.getBoundingClientRect().bottom + 12;
    const availableBottom = mobileNavigation.getBoundingClientRect().top - 12;
    const targetTop = availableTop + (availableBottom - availableTop - controlBox.height) / 2;
    window.scrollBy(0, controlBox.top - targetTop);
    return true;
  });
  expect(positioned).toBe(true);
  await checkbox.click();
}

test("keeps icon-labelled primary navigation in the desktop task library", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers the shared primary navigation treatment."
  );
  await gotoTasks(page);

  const header = page.getByRole("banner");
  const tasksShell = page.locator("[data-tasks-shell]");
  await expect(header).toHaveClass(/bg-background\/80/);
  await expect(header).toHaveClass(/backdrop-blur-xl/);
  await expect(tasksShell).toHaveAttribute("data-uredan-theme-scope");
  await page.evaluate(() => {
    document.documentElement.dataset.visualTheme = "ocean";
  });
  await expect(tasksShell).toHaveCSS("background-image", /gradient/);
  const logo = header.getByRole("img", { name: "Uredan" });
  await expect(logo).toBeVisible();
  const [gradientId, circleFill] = await Promise.all([
    logo.locator("linearGradient").getAttribute("id"),
    logo.locator("circle").first().getAttribute("fill")
  ]);
  expect(gradientId).toBeTruthy();
  expect(circleFill).toBe(`url(#${gradientId})`);
  expect((await header.innerText()).toLowerCase()).not.toContain("uredan");
  const navigation = page.getByRole("navigation", { name: "Primary navigation" });
  // The toggle sits beside the identity in the header row, outside the link nav.
  const braindumpToggle = header.getByRole("button", { name: "Hide Braindump" });
  const plannerLink = navigation.getByRole("link", { name: "Planner" });
  const tasksLink = navigation.getByRole("link", { name: "Tasks" });
  const controlIcons = [
    braindumpToggle.locator("svg"),
    plannerLink.locator("svg"),
    tasksLink.locator("svg")
  ];
  for (const icon of controlIcons) await expect(icon).toHaveCount(1);
  const [toggleBox, plannerBox, tasksBox, navigationBox, ...iconBoxes] = await Promise.all([
    braindumpToggle.boundingBox(),
    plannerLink.boundingBox(),
    tasksLink.boundingBox(),
    navigation.boundingBox(),
    ...controlIcons.map((icon) => icon.boundingBox())
  ]);
  expect(toggleBox).not.toBeNull();
  expect(plannerBox).not.toBeNull();
  expect(tasksBox).not.toBeNull();
  expect(navigationBox).not.toBeNull();
  for (const box of [toggleBox, plannerBox, tasksBox]) {
    expect(box!.height).toBeCloseTo(32, 0);
  }
  for (const box of iconBoxes) {
    expect(box).not.toBeNull();
    expect(box!.width).toBeCloseTo(16, 0);
    expect(box!.height).toBeCloseTo(16, 0);
  }
  expect(plannerBox!.x - (toggleBox!.x + toggleBox!.width)).toBeCloseTo(4, 0);
  expect(tasksBox!.x - (plannerBox!.x + plannerBox!.width)).toBeCloseTo(4, 0);
  const controlColors = await Promise.all(
    [braindumpToggle, plannerLink, tasksLink].map((control) =>
      control.evaluate((element) => getComputedStyle(element).color)
    )
  );
  expect(new Set(controlColors).size).toBe(1);
  const resultTaskList = page.locator('[data-task-library-group] [data-slot="task-list"]').first();
  await expect(resultTaskList).toBeVisible();
  await expect(resultTaskList).toHaveCSS("row-gap", "4px");
});

test("keeps the desktop Braindump familiar and the New List editor anchored", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "Desktop placement and anchored geometry need one stable viewport reference."
  );
  await gotoTasks(page);

  const braindump = page.getByRole("complementary", { name: "Braindump" });
  await expect(braindump).toBeVisible();
  await expect(braindump.locator('[data-work-source-tab="braindump"] svg')).toBeVisible();
  await expect(braindump).toHaveAttribute("data-slot", "side-panel");
  await expect(braindump).toHaveAttribute("data-side", "left");
  await expect(
    braindump
      .getByRole("button", { name: "Collapse Braindump" })
      .locator("[data-side-panel-collapse-icon='left']")
  ).toBeVisible();

  const createList = page.getByRole("button", { name: "Create a List" });
  await createList.click();
  const editor = page.locator('[data-slot="popover-content"][aria-label="Create a List"]');
  await expect(editor).toBeVisible();
  const [triggerBox, editorBox] = await Promise.all([
    createList.boundingBox(),
    editor.boundingBox()
  ]);
  expect(triggerBox).not.toBeNull();
  expect(editorBox).not.toBeNull();
  expect(Math.abs(editorBox!.x - triggerBox!.x)).toBeLessThanOrEqual(8);
  expect(elementGap(triggerBox!, editorBox!)).toBeLessThanOrEqual(8);

  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(createList).toBeFocused();
});

test("anchors the New label editor to its visible section action", async ({ page }, testInfo) => {
  test.skip(
    !["chromium-mobile-375", "chromium-desktop-1280"].includes(testInfo.project.name),
    "One desktop and one narrow viewport cover the responsive label editor."
  );
  await gotoTasks(page);

  const createLabel = page.getByRole("button", { name: "Create a label" });
  await createLabel.click();
  const labelEditor = page.locator('[data-slot="popover-content"][aria-label="Create a label"]');
  await expect(labelEditor).toBeVisible();
  const [labelTriggerBox, labelEditorBox] = await Promise.all([
    createLabel.boundingBox(),
    labelEditor.boundingBox()
  ]);
  expect(labelTriggerBox).not.toBeNull();
  expect(labelEditorBox).not.toBeNull();
  expect(elementGap(labelTriggerBox!, labelEditorBox!)).toBeLessThanOrEqual(8);
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  expect(labelEditorBox!.x).toBeGreaterThanOrEqual(0);
  expect(labelEditorBox!.y).toBeGreaterThanOrEqual(0);
  expect(labelEditorBox!.x + labelEditorBox!.width).toBeLessThanOrEqual(viewport!.width + 1);
  expect(labelEditorBox!.y + labelEditorBox!.height).toBeLessThanOrEqual(viewport!.height + 1);

  await page.keyboard.press("Escape");
  await expect(labelEditor).toHaveCount(0);
  await expect(createLabel).toBeFocused();
});

test("adds tasks inside constructible views with inherited properties", async ({
  page
}, testInfo) => {
  test.skip(
    !["chromium-mobile-375", "chromium-desktop-1280"].includes(testInfo.project.name),
    "One desktop and one narrow viewport cover direct view capture."
  );
  await gotoTasks(page);

  await page.getByRole("button", { name: "Create a List" }).click();
  await page.getByRole("textbox", { name: "List name" }).fill("Direct capture");
  await page.getByRole("button", { name: "Create List" }).click();
  await expect(page.getByRole("heading", { name: "Direct capture", exact: true })).toBeVisible();

  const listComposer = page.getByRole("textbox", { name: "Add task to Direct capture" });
  await expect(listComposer).toBeVisible();
  await listComposer.fill("Created in its List");
  await expect(
    page.getByRole("combobox", { name: "List for new task: Direct capture" })
  ).toBeVisible();
  await listComposer.press("Enter");
  await expect(
    page
      .getByRole("region", { name: "Tasks", exact: true })
      .last()
      .getByText("Created in its List", { exact: true })
  ).toBeVisible();
  await expect(listComposer).toBeFocused();
  await expect(listComposer).toHaveValue("");

  await selectTaskView(page, "Important");
  const importantComposer = page.getByRole("textbox", { name: "Add task to Important" });
  await importantComposer.fill("Inherited high priority");
  await expect(page.getByRole("button", { name: "Priority: High priority" })).toBeVisible();
  await importantComposer.press("Enter");
  await expect(
    page
      .getByRole("region", { name: "Tasks", exact: true })
      .last()
      .getByText("Inherited high priority", { exact: true })
  ).toBeVisible();
  await expect(importantComposer).toBeFocused();

  await selectTaskView(page, "Upcoming");
  await expect(page.getByRole("textbox", { name: "Add task to Upcoming" })).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
});

test("reorders Lists and labels by dragging desktop sidebar rows", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "Desktop sidebar drag ordering needs one fine-pointer reference."
  );
  await gotoTasks(page);

  for (const name of ["First List", "Second List"]) {
    await page.getByRole("button", { name: "Create a List" }).click();
    await page.getByRole("textbox", { name: "List name" }).fill(name);
    await page.getByRole("button", { name: "Create List" }).click();
  }
  const navigation = page.getByRole("navigation", { name: "Task views" });
  const listRows = navigation.locator('[data-task-library-reorder-item^="list:"]');
  await expect(listRows).toHaveCount(2);
  await expect(listRows.nth(0)).toContainText("First List");
  await expect(listRows.nth(0)).toHaveAttribute("draggable", "true");
  await dragTaskLibraryNavigationItem(listRows.nth(0), listRows.nth(1), "after");
  await expect(listRows.nth(0)).toContainText("Second List");
  await expect(listRows.nth(1)).toContainText("First List");
  await expect(listRows.nth(0)).toHaveAttribute("data-depth", "0");
  await expect(listRows.nth(1)).toHaveAttribute("data-depth", "0");

  for (const name of ["First label", "Second label"]) {
    await page.getByRole("button", { name: "Create a label" }).click();
    await page.getByRole("textbox", { name: "Label name" }).fill(name);
    await page.getByRole("button", { name: "Create label", exact: true }).click();
  }
  const labelRows = navigation.locator('[data-task-library-reorder-item^="label:"]');
  await expect(labelRows).toHaveCount(2);
  await expect(labelRows.nth(0)).toContainText("First label");
  await expect(labelRows.nth(0)).toHaveAttribute("draggable", "true");
  await dragTaskLibraryNavigationItem(labelRows.nth(0), labelRows.nth(1));
  await expect(labelRows.nth(0)).toContainText("Second label");
  await expect(labelRows.nth(1)).toContainText("First label");
});

test("nests Lists from the sidebar and includes sublist tasks on demand", async ({
  page
}, testInfo) => {
  test.skip(
    !["chromium-mobile-375", "chromium-desktop-1280"].includes(testInfo.project.name),
    "One desktop and one narrow viewport cover nested Lists and List scope."
  );
  await gotoTasks(page);

  for (const name of ["Work", "Clients"]) {
    await page.getByRole("button", { name: "Create a List" }).click();
    await page.getByRole("textbox", { name: "List name" }).fill(name);
    await page.getByRole("button", { name: "Create List" }).click();
  }

  if (!isCompactLayout(page)) {
    const navigation = page.getByRole("navigation", { name: "Task views" });
    const listRows = navigation.locator('[data-task-library-reorder-item^="list:"]');
    await expect(listRows.nth(0)).toContainText("Work");
    await expect(listRows.nth(1)).toContainText("Clients");
    await dragTaskLibraryNavigationItem(listRows.nth(1), listRows.nth(0), "nest");
    await expect(listRows.nth(0)).toContainText("Work");
    await expect(listRows.nth(1)).toContainText("Clients");
    await expect(listRows.nth(1)).toHaveAttribute("data-depth", "1");
  } else {
    await selectTaskView(page, "Clients");
    await openTaskViewActions(page);
    await page.getByRole("menuitem", { name: "Edit List" }).click();
    const editList = page.getByRole("dialog", { name: "Edit Clients" });
    await editList.getByRole("combobox", { name: "Parent List" }).click();
    await page.getByRole("option", { name: "Work" }).click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
  }

  await selectTaskView(page, "Clients");
  const clientsComposer = page.getByRole("textbox", { name: "Add task to Clients" });
  await clientsComposer.fill("Call Acme");
  await clientsComposer.press("Enter");
  await expect(
    page
      .getByRole("region", { name: "Tasks", exact: true })
      .last()
      .getByText("Call Acme", { exact: true })
  ).toBeVisible();

  await selectTaskView(page, "Work");
  const workResults = page.getByRole("region", { name: "Tasks", exact: true }).last();
  await expect(workResults.getByText("Call Acme", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByRole("combobox", { name: "List scope" }).click();
  await page.getByRole("option", { name: "This List and sublists" }).click();
  await expect(page).toHaveURL(/includeDescendants=1/);
  await expect(workResults.getByText("Call Acme", { exact: true })).toBeVisible();

  await selectTaskView(page, "Clients");
  await openTaskViewActions(page);
  await page.getByRole("menuitem", { name: "Move out" }).click();
  if (!isCompactLayout(page)) {
    const navigation = page.getByRole("navigation", { name: "Task views" });
    await expect(
      navigation.locator('[data-task-library-reorder-item^="list:"]').filter({ hasText: "Clients" })
    ).toHaveAttribute("data-depth", "0");
  }
});

test("reorders complete List cards without moving tasks between planned days", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers List card pointer and keyboard ordering."
  );
  await gotoTasks(page);

  await page.getByRole("button", { name: "Create a List" }).click();
  await page.getByRole("textbox", { name: "List name" }).fill("Card order");
  await page.getByRole("button", { name: "Create List" }).click();
  await selectTaskView(page, "All");

  await page.getByRole("button", { name: "Select", exact: true }).click();
  for (const title of [
    "Shape the day before it shapes you",
    "Review launch notes",
    "Take a screen-free walk"
  ]) {
    await page.getByRole("checkbox", { name: `Select ${title}` }).click();
  }
  await page.getByRole("combobox", { name: "Assign selected tasks" }).click();
  await page.getByRole("option", { name: "Card order" }).click();
  await selectTaskView(page, "Card order");

  const activeCards = page
    .locator('[data-task-library-group="active"]')
    .locator("[data-task-view-sortable]");
  await expect(activeCards).toHaveCount(3);
  const orderedTitles = () =>
    activeCards
      .locator('[data-slot="task-card"] button[aria-label^="View details"]')
      .evaluateAll((elements) =>
        elements.map((element) =>
          element.getAttribute("aria-label")?.replace("View details for ", "")
        )
      );
  const plannedLabels = () =>
    activeCards.evaluateAll((elements) =>
      elements.map((element) =>
        Array.from(element.querySelectorAll<HTMLElement>('button[aria-label^="Planned date for"]'))
          .map((control) => control.getAttribute("aria-label"))
          .join("|")
      )
    );
  const labelsBefore = await plannedLabels();
  // Each label names its own task, so the expected labels follow from the card
  // order alone. Deriving them keeps the assertion independent of the initial
  // List order and of whichever dates the demo tasks carry today.
  const labelsForOrder = (titles: string[]) =>
    titles.map((title) => {
      const label = labelsBefore.find((candidate) =>
        candidate.startsWith(`Planned date for ${title}:`)
      );
      expect(label).toBeTruthy();
      return label;
    });

  await dragTaskViewCard(
    page,
    activeCards.filter({ hasText: "Take a screen-free walk" }),
    activeCards.first()
  );
  const afterFirstDrag = [
    "Take a screen-free walk",
    "Shape the day before it shapes you",
    "Review launch notes"
  ];
  await expect.poll(orderedTitles).toEqual(afterFirstDrag);
  expect(await plannedLabels()).toEqual(labelsForOrder(afterFirstDrag));

  await dragTaskViewCard(
    page,
    activeCards.filter({ hasText: "Review launch notes" }),
    activeCards.filter({ hasText: "Shape the day before it shapes you" })
  );
  const afterSecondDrag = [
    "Take a screen-free walk",
    "Review launch notes",
    "Shape the day before it shapes you"
  ];
  await expect.poll(orderedTitles).toEqual(afterSecondDrag);
  expect(await plannedLabels()).toEqual(labelsForOrder(afterSecondDrag));

  await openTaskFilters(page);
  const search = page.getByRole("searchbox", { name: "Search tasks" });
  await search.fill("Review");
  await search.press("Enter");
  await expect(page.locator("[data-task-view-sortable]")).toHaveCount(0);
});

test("reorders All-view cards on the same planned day without changing dates", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers All-view same-day card ordering."
  );
  await gotoTasks(page);
  await selectTaskView(page, "All");

  const activeCards = page
    .locator('[data-task-library-group="tasks"]')
    .locator("[data-task-view-sortable]");
  const focusCard = activeCards.filter({ hasText: "Shape the day before it shapes you" });
  const reviewCard = activeCards.filter({ hasText: "Review launch notes" });
  await expect(focusCard).toBeVisible();
  await expect(reviewCard).toBeVisible();
  const plannedLabel = (title: string) =>
    activeCards
      .filter({ hasText: title })
      .locator('button[aria-label^="Planned date for"]')
      .first()
      .getAttribute("aria-label");
  const focusDateBefore = await plannedLabel("Shape the day before it shapes you");
  const reviewDateBefore = await plannedLabel("Review launch notes");
  expect(focusDateBefore).toBeTruthy();
  expect(reviewDateBefore).toBeTruthy();

  const visibleTitles = () =>
    activeCards
      .locator('[data-slot="task-card"] button[aria-label^="View details"]')
      .evaluateAll((elements) =>
        elements.map((element) =>
          element.getAttribute("aria-label")?.replace("View details for ", "")
        )
      );

  // A card dropped on a lower neighbor lands after it, so drag the card that is
  // currently second onto the first instead of assuming the All-view order.
  const titlesBefore = await visibleTitles();
  const focusTitle = "Shape the day before it shapes you";
  const reviewTitle = "Review launch notes";
  const dragsReviewUp = titlesBefore.indexOf(reviewTitle) > titlesBefore.indexOf(focusTitle);
  const [movedTitle, anchorTitle] = dragsReviewUp
    ? [reviewTitle, focusTitle]
    : [focusTitle, reviewTitle];
  await dragTaskViewCard(
    page,
    dragsReviewUp ? reviewCard : focusCard,
    dragsReviewUp ? focusCard : reviewCard
  );
  await expect.poll(visibleTitles).toEqual(expect.arrayContaining([reviewTitle, focusTitle]));
  const orderedTitles = await visibleTitles();
  expect(orderedTitles.indexOf(movedTitle)).toBeLessThan(orderedTitles.indexOf(anchorTitle));
  expect(await plannedLabel(focusTitle)).toEqual(focusDateBefore);
  expect(await plannedLabel(reviewTitle)).toEqual(reviewDateBefore);
});

test("keeps List ordering reachable from the 375 px task menu", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-mobile-375",
    "One 375 px reference covers the non-drag ordering alternative."
  );
  await gotoTasks(page);
  await page.getByRole("button", { name: "Create a List" }).click();
  await page.getByRole("textbox", { name: "List name" }).fill("Mobile order");
  await page.getByRole("button", { name: "Create List" }).click();
  const composer = page.getByRole("textbox", { name: "Add task to Mobile order" });
  await composer.fill("First mobile card");
  await composer.press("Enter");
  await expect(
    page.getByRole("button", { name: "View details for First mobile card" })
  ).toBeVisible();
  await expect(composer).toHaveValue("");
  await composer.fill("Second mobile card");
  await composer.press("Enter");
  await expect(
    page.getByRole("button", { name: "View details for Second mobile card" })
  ).toBeVisible();
  await expect(composer).toHaveValue("");

  const mobileCards = page
    .locator('[data-task-library-group="active"]')
    .locator('[data-slot="task-card"] button[aria-label^="View details"]');
  await expect(mobileCards).toHaveCount(2);
  const before = await mobileCards.evaluateAll((elements) =>
    elements.map((element) => element.getAttribute("aria-label")!.replace("View details for ", ""))
  );
  expect(before).toEqual(expect.arrayContaining(["First mobile card", "Second mobile card"]));
  // Mock captures share a sort key; exercise the first visible card independently of UUID ties.
  await page.getByRole("button", { name: `More actions for ${before[0]}` }).click();
  const menu = page.getByRole("menu", { name: `Actions for ${before[0]}` });
  await expect(menu.getByRole("menuitem", { name: "Move up in List" })).toBeDisabled();
  await menu.getByRole("menuitem", { name: "Move down in List" }).click();
  await expect
    .poll(() =>
      mobileCards.evaluateAll((elements) =>
        elements.map((element) =>
          element.getAttribute("aria-label")?.replace("View details for ", "")
        )
      )
    )
    .toEqual([before[1], before[0]]);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
});

test("keeps All-view ordering reachable from the 375 px task menu", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-mobile-375",
    "One 375 px reference covers All-view named Move up/down."
  );
  await gotoTasks(page);
  await selectTaskView(page, "All");
  await page
    .getByRole("button", { name: "More actions for Shape the day before it shapes you" })
    .click();
  const menu = page.getByRole("menu", { name: "Actions for Shape the day before it shapes you" });
  const titles = page
    .locator('[data-task-library-group="tasks"]')
    .locator('[data-slot="task-card"] button[aria-label^="View details"]');
  const visibleTitles = () =>
    titles.evaluateAll((elements) =>
      elements.map((element) =>
        element.getAttribute("aria-label")?.replace("View details for ", "")
      )
    );

  // The All view orders by creation like the server does, so the direction that
  // is available depends on where this task currently sits.
  const before = await visibleTitles();
  const title = "Shape the day before it shapes you";
  const moveName = before.indexOf(title) === before.length - 1 ? "Move up" : "Move down";
  const move = menu.getByRole("menuitem", { name: moveName });
  await expect(move).toBeVisible();
  await expect(move).toBeEnabled();
  await move.click();
  await expect
    .poll(async () => (await visibleTitles()).indexOf(title))
    .not.toBe(before.indexOf(title));
});

test("shares the header Braindump toggle across Tasks and Planner without reserving space", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers the shared Braindump rail state and geometry."
  );
  const reviewedWeek = new Date();
  reviewedWeek.setUTCDate(reviewedWeek.getUTCDate() - ((reviewedWeek.getUTCDay() + 6) % 7));
  await page.context().addCookies([
    {
      name: "uredan_mock_weekly_reviewed",
      value: reviewedWeek.toISOString().slice(0, 10),
      url: APP_URL
    }
  ]);
  await gotoTasks(page);

  const braindump = page.getByRole("complementary", { name: "Braindump" });
  const taskViews = page.getByRole("navigation", { name: "Task views" });
  const taskLibrary = page.locator('[data-slot="task-library"]');
  const taskLibraryNavigation = taskLibrary.locator('[data-slot="task-library-navigation"]');
  const taskLibraryContent = taskLibrary.locator('[data-slot="task-library-content"]');
  const hideToggle = page.getByRole("button", { name: "Hide Braindump" });
  const identityLink = page.getByRole("link", { name: "Uredan" });
  const logo = identityLink.getByRole("img", { name: "Uredan" });
  const toggleIcon = hideToggle.locator("[data-braindump-toggle-icon]");
  await expect(logo).toBeVisible();
  await expect(hideToggle.getByRole("img", { name: "Uredan" })).toHaveCount(0);
  await expect(toggleIcon).toBeVisible();
  await expect(hideToggle).toHaveAttribute("aria-expanded", "true");
  const [identityBox, toggleIconBox] = await Promise.all([
    identityLink.boundingBox(),
    toggleIcon.boundingBox()
  ]);
  expect(identityBox).not.toBeNull();
  expect(toggleIconBox).not.toBeNull();
  expect(identityBox!.width).toBe(32);
  expect(toggleIconBox!.x).toBeGreaterThanOrEqual(identityBox!.x + identityBox!.width);
  await expect(taskLibraryNavigation).toBeVisible();
  await expect(taskLibraryContent).toBeVisible();
  await expect(taskViews).toBeVisible();
  const [braindumpBox, navigationBox, contentBox] = await Promise.all([
    braindump.boundingBox(),
    taskLibraryNavigation.boundingBox(),
    taskLibraryContent.boundingBox()
  ]);
  expect(braindumpBox).not.toBeNull();
  expect(navigationBox).not.toBeNull();
  expect(contentBox).not.toBeNull();
  expect(Math.abs(braindumpBox!.y - navigationBox!.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(navigationBox!.y - contentBox!.y)).toBeLessThanOrEqual(1);
  expect(navigationBox!.x - (braindumpBox!.x + braindumpBox!.width)).toBeCloseTo(12, 0);
  expect(contentBox!.x - (navigationBox!.x + navigationBox!.width)).toBeCloseTo(12, 0);
  await expect(braindump.locator("[data-slot=side-panel-content]")).toHaveCSS(
    "padding-left",
    "12px"
  );
  await expect(taskLibraryNavigation).toHaveCSS("padding-left", "12px");
  await expect(taskLibraryNavigation).toHaveCSS("border-top-width", "1px");
  await expect(taskLibraryContent).toHaveCSS("border-top-width", "1px");

  const taskLibraryBefore = await taskLibrary.boundingBox();
  expect(taskLibraryBefore).not.toBeNull();
  await braindump.getByRole("button", { name: "Collapse Braindump" }).click();

  const showToggle = page.getByRole("button", { name: "Show Braindump" });
  await expect(showToggle).toBeFocused();
  await expect(showToggle).toHaveAttribute("aria-expanded", "false");
  await expect(braindump).toHaveCount(0);
  await expect
    .poll(async () => {
      const taskLibraryAfter = await taskLibrary.boundingBox();
      if (!taskLibraryAfter || !taskLibraryBefore) return null;
      return taskLibraryAfter.width - taskLibraryBefore.width;
    })
    .toBeGreaterThan(300);

  await gotoTasks(page);
  await expect(page.getByRole("button", { name: "Show Braindump" })).toHaveAttribute(
    "aria-expanded",
    "false"
  );
  await expect(page.getByRole("complementary", { name: "Braindump" })).toHaveCount(0);

  await page
    .getByRole("navigation", { name: "Primary navigation" })
    .getByRole("link", {
      name: "Planner"
    })
    .click();
  await expect(page.getByRole("region", { name: "Weekly planner" })).toBeVisible();
  const plannerShowToggle = page.getByRole("button", { name: "Show Braindump" });
  await expect(plannerShowToggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("complementary", { name: "Braindump" })).toHaveCount(0);

  await plannerShowToggle.click();
  await expect(page.getByRole("complementary", { name: "Braindump" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Hide Braindump" })).toBeFocused();
});

test("aligns Tasks Braindump content padding with the task-library navigation", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers Tasks Braindump and local-navigation padding."
  );
  await gotoTasks(page);

  const braindump = page.getByRole("complementary", { name: "Braindump" });
  const taskLibraryNavigation = page.locator('[data-slot="task-library-navigation"]');
  await expect(braindump).toBeVisible();
  await expect(taskLibraryNavigation).toBeVisible();
  await expect(braindump.locator("[data-slot=side-panel-content]")).toHaveCSS(
    "padding-left",
    "12px"
  );
  await expect(taskLibraryNavigation).toHaveCSS("padding-left", "12px");
});

test("navigates URL-addressable task views and searches titles and notes", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoTasks(page);

  await expect(
    page.getByRole("button", { name: "View details for Review launch notes" })
  ).toBeVisible();
  await openTaskFilters(page);
  const search = page.getByRole("searchbox", { name: "Search tasks" });
  await search.fill("launch");
  await search.press("Enter");
  await expect(page).toHaveURL(/\/tasks\/today\?query=launch$/);
  await expect(
    page.getByRole("button", { name: "View details for Review launch notes" })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "View details for Shape the day before it shapes you" })
  ).toHaveCount(0);

  await selectTaskView(page, "All");
  await expect(page).toHaveURL(/\/tasks\/all\?query=launch$/);
});

test("marks Braindump results and aligns the planned-date trigger above the title", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoTasks(page);
  await selectTaskView(page, "All");

  const libraryTask = (title: string) =>
    page.locator("[data-task-library-task]").filter({ hasText: title });
  const braindumpResult = libraryTask("Book the dentist appointment");
  const backlogResult = libraryTask("Outline next week");
  const plannedResult = libraryTask("Review launch notes");

  await expect(braindumpResult.getByRole("img", { name: "In Braindump" })).toBeVisible();
  await expect(backlogResult.getByRole("img", { name: "In Braindump" })).toHaveCount(0);
  await expect(plannedResult.getByRole("img", { name: "In Braindump" })).toHaveCount(0);

  const braindumpIndicator = await braindumpResult
    .getByRole("img", { name: "In Braindump" })
    .boundingBox();
  const braindumpTitle = await braindumpResult
    .locator('[data-slot="task-card-title"]')
    .boundingBox();
  expect(braindumpIndicator!.y + braindumpIndicator!.height).toBeLessThanOrEqual(
    braindumpTitle!.y + 1
  );

  const plannedDate = plannedResult.locator('[data-slot="task-card-planned-date"]');
  const plannedDateLabel = await plannedDate.getAttribute("data-task-card-planned-date");
  expect(plannedDateLabel).toBeTruthy();
  const plannedDateIcon = await plannedDate.locator("svg").boundingBox();
  const plannedDateValue = await plannedDate
    .locator("span", { hasText: plannedDateLabel! })
    .last()
    .boundingBox();
  const iconCenter = plannedDateIcon!.y + plannedDateIcon!.height / 2;
  const valueCenter = plannedDateValue!.y + plannedDateValue!.height / 2;
  expect(Math.abs(iconCenter - valueCenter)).toBeLessThanOrEqual(1);

  if (!isCompactLayout(page)) {
    const railTask = page
      .locator("[data-desktop-braindump-task]")
      .filter({ hasText: "Book the dentist appointment" });
    await expect(railTask.getByRole("img", { name: "In Braindump" })).toHaveCount(0);
    await expect(railTask.locator('[data-slot="task-card-time-row"]')).toHaveCount(0);
  }
});

test("opens Task Library details, saves changes, and restores row focus", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoTasks(page);
  const tasksUrl = page.url();
  const taskUrl = new URL(tasksUrl);
  taskUrl.searchParams.set("task", "demo-review");

  const details = page.getByRole("button", { name: "View details for Review launch notes" });
  if (isCompactLayout(page)) {
    await details.click();
  } else {
    await clickNonInteractiveTaskCardSpace(page, details);
  }
  const inspector = page.locator("[data-task-inspector]");
  await expect(inspector.getByRole("heading", { name: "Task details" })).toBeVisible();
  await expect(page).toHaveURL(taskUrl.href);
  await page.goBack();
  await expect(page).toHaveURL(tasksUrl);
  await expect(inspector).toBeHidden();
  await expect(details).toBeFocused();
  await page.goForward();
  await expect(page).toHaveURL(taskUrl.href);
  await expect(inspector.getByRole("heading", { name: "Task details" })).toBeVisible();
  await expect(inspector.getByRole("button", { name: "Copy for assistant" })).toBeVisible();
  await expect(inspector.getByRole("button", { name: "Open in Codex" })).toBeVisible();
  await expect(
    page.getByRole("dialog", { name: "Task details for Review launch notes" })
  ).toHaveAttribute("aria-modal", "true");
  await expect(inspector.getByText("List", { exact: true }).first()).toBeVisible();
  await expect(inspector.getByText("Organization", { exact: true })).toHaveCount(0);
  const taskList = inspector.getByRole("combobox", { name: "Task List" });
  await taskList.click();
  await expect(page.getByRole("option", { name: "No list" })).toBeVisible();
  await page.keyboard.press("Escape");
  const title = inspector.getByRole("textbox", { name: "Task", exact: true });
  const longTitle =
    "Review the launch plan with every open question, decision, owner, and next step kept visible";
  await expect(title).toHaveAttribute("rows", "2");
  await title.fill(longTitle);
  await expect
    .poll(() =>
      title.evaluate((element) => ({
        wraps: getComputedStyle(element).whiteSpace === "pre-wrap",
        noHorizontalOverflow: element.scrollWidth <= element.clientWidth + 1
      }))
    )
    .toEqual({ wraps: true, noHorizontalOverflow: true });
  await title.blur();
  await expect(title).toHaveValue(longTitle);
  await expect(
    inspector.locator("header").getByText("Task details", { exact: true })
  ).toBeVisible();
  await expect(inspector.locator("header").getByText(longTitle)).toHaveCount(0);

  await inspector.locator("[data-task-inspector-close]").click();
  await expect(inspector).toHaveCount(0);
  await expect(page).toHaveURL(tasksUrl);
  await expect(page.getByRole("button", { name: `View details for ${longTitle}` })).toBeFocused();
});

test("completes and reopens a task without closing Task Library details", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoTasks(page);

  const title = "Review launch notes";
  await page.getByRole("button", { name: `View details for ${title}` }).click();
  const dialog = page.getByRole("dialog", { name: `Task details for ${title}` });
  const inspector = dialog.locator("[data-task-inspector]");

  await inspector.getByRole("button", { name: "Complete task" }).click();
  const reopen = inspector.getByRole("button", { name: "Reopen task" });
  await expect(dialog).toBeVisible();
  await expect(reopen).toBeFocused();
  await expect(inspector.getByRole("button", { name: `Status for ${title}: Done` })).toBeVisible();

  await reopen.click();
  await expect(dialog).toBeVisible();
  await expect(inspector.getByRole("button", { name: "Complete task" })).toBeFocused();
  await expect(inspector.getByRole("button", { name: `Status for ${title}: New` })).toBeVisible();
  await inspector.getByRole("button", { name: isCompactLayout(page) ? "Back" : "Close" }).click();
  await expect(page.getByRole("button", { name: `View details for ${title}` })).toBeVisible();
});

test("keeps library filters URL-addressable across views and clears them together", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoTasks(page);

  const filters = page.getByRole("button", { name: /^Filters/ });
  await expect(filters).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("searchbox", { name: "Search tasks" })).toHaveCount(0);
  await openTaskFilters(page);

  await expect(page.getByRole("combobox", { name: "Filter by priority" })).toContainText(
    "Priority: Any"
  );
  await expect(page.getByRole("combobox", { name: "Filter by placement" })).toContainText(
    "Placement: Any"
  );
  await expect(page.getByRole("combobox", { name: "Filter by due date" })).toContainText(
    "Due: Any"
  );
  await expect(page.getByRole("combobox", { name: "Filter by label" })).toContainText("Label: Any");
  await expect(page.getByRole("combobox", { name: "Sort tasks" })).toContainText("Sort: Default");

  await page.getByRole("combobox", { name: "Filter by priority" }).click();
  const highPriorityOption = page.getByRole("option", { name: "High priority" });
  await expect(highPriorityOption.locator('[data-task-priority="high"]')).toBeVisible();
  await highPriorityOption.click();

  await expect(page).toHaveURL(/\/tasks\/today\?priority=high$/);
  await expect(page.getByRole("combobox", { name: "Filter by priority" })).toContainText(
    "Priority: High"
  );
  await expect(
    page
      .getByRole("combobox", { name: "Filter by priority" })
      .locator('[data-task-priority="high"]')
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "View details for Shape the day before it shapes you" })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "View details for Review launch notes" })
  ).toHaveCount(0);

  await page.reload();
  await expectTasksShellReady(page);
  await expect(page.getByRole("button", { name: /^Filters/ })).toHaveAttribute(
    "aria-expanded",
    "true"
  );
  await expect(page.getByRole("combobox", { name: "Filter by priority" })).toContainText(
    "Priority: High"
  );

  await selectTaskView(page, "All");
  await expect(page).toHaveURL(/\/tasks\/all\?priority=high$/);

  await page.getByRole("combobox", { name: "Sort tasks" }).click();
  await page.getByRole("option", { name: "Due date" }).click();
  await expect(page).toHaveURL(/\/tasks\/all\?priority=high&sort=due_asc$/);

  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(page).toHaveURL(/\/tasks\/all$/);
  await expect(
    page.getByRole("button", { name: "View details for Review launch notes" })
  ).toBeVisible();
});

test("shows completed label and List tasks when completion is Any", async ({ page }, testInfo) => {
  test.skip(
    !["chromium-mobile-375", "chromium-desktop-1280"].includes(testInfo.project.name),
    "One desktop and one narrow viewport cover metadata-view completion filtering."
  );
  await installSoundFeedbackProbe(page);
  await gotoTasks(page);

  await page.getByRole("button", { name: "Create a List" }).click();
  await page.getByRole("textbox", { name: "List name" }).fill("Completion review");
  await page.getByRole("button", { name: "Create List" }).click();
  await selectTaskView(page, "All");
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await selectTask(page, "Review launch notes");
  await page.getByRole("combobox", { name: "Assign selected tasks" }).click();
  await page.getByRole("option", { name: "Completion review" }).click();

  await page.getByRole("button", { name: "Create a label" }).click();
  await page.getByRole("textbox", { name: "Label name" }).fill("Lifecycle review");
  await page.getByRole("button", { name: "Create label", exact: true }).click();
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await selectTask(page, "Review launch notes");
  await page.getByRole("combobox", { name: "Add label to selected tasks" }).click();
  await page.getByRole("option", { name: "Lifecycle review" }).click();
  const completeTask = page.getByRole("button", { name: "Complete: Review launch notes" });
  if (isCompactLayout(page)) {
    await completeTask.evaluate((button) => {
      button.scrollIntoView({ block: "end" });
      window.scrollBy({ top: 120 });
    });
  }
  await completeTask.click();
  await expect.poll(() => soundFeedbackOscillatorCount(page)).toBe(2);

  await selectTaskView(page, "Completion review");
  await openTaskFilters(page);
  await page.getByRole("button", { name: "More filters" }).click();
  const completion = page.getByRole("combobox", { name: "Filter by completion" });
  await expect(completion).toContainText("Completion: Any");
  await expect(page.getByRole("button", { name: "Reopen: Review launch notes" })).toBeVisible();

  await selectTaskView(page, "Lifecycle review");
  await expect(completion).toContainText("Completion: Any");
  await expect(page.getByRole("button", { name: "Reopen: Review launch notes" })).toBeVisible();

  await completion.click();
  await page.getByRole("option", { name: "Active", exact: true }).click();
  await expect(page.getByRole("button", { name: "Reopen: Review launch notes" })).toHaveCount(0);

  await completion.click();
  await page.getByRole("option", { name: "Any completion state" }).click();
  await expect(page.getByRole("button", { name: "Reopen: Review launch notes" })).toBeVisible();

  await completion.click();
  await page.getByRole("option", { name: "Completed", exact: true }).click();
  await expect(page.getByRole("button", { name: "Reopen: Review launch notes" })).toBeVisible();
});

test("groups Today, sorts by title, and keeps Smart View and import maintenance in overflow", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoTasks(page);
  await openTaskFilters(page);

  await expect(page.getByRole("heading", { name: /Planned today/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Import tasks" })).toHaveCount(0);
  await openTaskViewActions(page);
  await expect(page.getByRole("menuitem", { name: "Import tasks" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Hide Today" }).click();
  await expect(page.getByRole("heading", { name: "Upcoming", exact: true })).toBeVisible();
  await openTaskViewActions(page);
  await page.getByRole("menuitem", { name: "Show Today" }).click();
  await selectTaskView(page, "Today");

  await page.getByRole("combobox", { name: "Sort tasks" }).click();
  await page.getByRole("option", { name: "Title A–Z" }).click();
  await expect(page).toHaveURL(/sort=title_asc/);
  const taskTitles = page
    .locator("[data-task-library-results]")
    .locator('[data-slot="task-card"] button[aria-label^="View details"]');
  await expect(taskTitles.nth(0)).toHaveAttribute(
    "aria-label",
    "View details for Review launch notes"
  );
});

test("uses explicit selection to assign tasks and safely removes a nonempty List", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoTasks(page);

  await page.getByRole("button", { name: "Create a List" }).click();
  await page.getByRole("textbox", { name: "List name" }).fill("Work");
  await page.getByRole("button", { name: "Create List" }).click();
  await selectTaskView(page, "All");

  await page.getByRole("button", { name: "Select", exact: true }).click();
  await selectTask(page, "Review launch notes");
  await selectTask(page, "Shape the day before it shapes you");
  await page.getByRole("combobox", { name: "Assign selected tasks" }).click();
  await page.getByRole("option", { name: "Work" }).click();
  await expect(page.getByText("2 selected")).toHaveCount(0);

  await selectTaskView(page, "Work");
  await expect(page).toHaveURL(/\/tasks\/list%3A[0-9a-f-]+$/i);
  await expect(page.getByRole("heading", { name: /Active/ })).toContainText("2");
  await expect(
    page
      .getByRole("button", { name: "View details for Review launch notes" })
      .locator("xpath=ancestor::article")
      .locator('[data-task-list-icon="default"]')
  ).toBeVisible();
  await openTaskViewActions(page);
  await page.getByRole("menuitem", { name: "Delete List" }).click();
  const removal = page.getByRole("alertdialog", { name: "Remove this List?" });
  await expect(removal).toContainText("2 tasks will have no List");
  await removal.getByRole("textbox", { name: "List name" }).fill("Work");
  await removal.getByRole("button", { name: "Remove List" }).click();
  await expect(page.getByRole("heading", { name: "All tasks", exact: true })).toBeVisible();
});

test("duplicates one task from the shared desktop task menu", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "The fine-pointer context-menu reference covers Tasks duplication."
  );
  await gotoTasks(page);

  const title = "Review launch notes";
  const matchingTasks = page.locator("[data-task-library-task]").filter({ hasText: title });
  await expect(matchingTasks).toHaveCount(1);
  await page.getByRole("button", { name: `View details for ${title}` }).click({ button: "right" });
  await page
    .getByRole("menu", { name: `Actions for ${title}` })
    .getByRole("menuitem", { name: "Duplicate task" })
    .click();

  await expect(matchingTasks).toHaveCount(2);
  await expect(page.getByRole("status").filter({ hasText: `Duplicated ${title}.` })).toBeVisible();
});

test("uses the complete task-actions menu from the mobile ellipsis", async ({
  page,
  context
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-mobile-375",
    "One 375 px touch reference covers Tasks menu parity."
  );
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: APP_URL });
  await gotoTasks(page);

  const title = "Review launch notes";
  const trigger = page.getByRole("button", { name: `More actions for ${title}` });
  await expect(trigger).toBeVisible();
  await trigger.click();
  const menu = page.getByRole("menu", { name: `Actions for ${title}` });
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
  await expect(page.getByRole("checkbox", { name: `Select ${title}` })).toHaveCount(0);

  await menu.getByRole("menuitem", { name: "Copy as Markdown" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(`- [ ] ${title}`);

  await trigger.click();
  await menu.getByRole("menuitem", { name: "Priority", exact: true }).click();
  await page
    .getByRole("menu", { name: "Set priority" })
    .getByRole("menuitem", { name: "High priority" })
    .click();
  await expect(
    page.getByRole("button", { name: `Priority for ${title}: High priority` })
  ).toBeVisible();

  await trigger.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
  await page.getByRole("button", { name: `View details for ${title}` }).click();
  await expect(page.getByRole("dialog", { name: `Task details for ${title}` })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
});

test("activates Tasks batch selection from native modifiers and right-click", async ({
  page,
  context
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "Fine-pointer context menus and platform modifier selection need one desktop reference."
  );
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: APP_URL });
  await gotoTasks(page);
  await page.getByRole("button", { name: "Create a List" }).click();
  await page.getByRole("textbox", { name: "List name" }).fill("Work");
  await page.getByRole("button", { name: "Create List" }).click();

  const braindump = page.getByRole("complementary", { name: "Braindump" });
  const firstBraindumpTask = braindump.getByRole("button", {
    name: "View details for Book the dentist appointment"
  });
  const secondBraindumpTask = braindump.getByRole("button", {
    name: "View details for Capture ideas for the quarterly reset"
  });
  const braindumpOrder = () =>
    page
      .locator("[data-desktop-braindump-task]")
      .evaluateAll((elements) =>
        elements.map((element) => element.getAttribute("data-desktop-braindump-task"))
      );
  const orderBeforeListAssignment = await braindumpOrder();
  await page.locator('[data-desktop-braindump-task="demo-book"]').getByRole("article").hover();
  const braindumpList = page.getByRole("combobox", {
    name: "List for Book the dentist appointment: No list"
  });
  await expect(braindumpList).toBeVisible();
  await braindumpList.click();
  await page.getByRole("option", { name: "Work" }).click();
  await expect(
    page.getByRole("combobox", { name: "List for Book the dentist appointment: Work" })
  ).toBeVisible();
  expect(await braindumpOrder()).toEqual(orderBeforeListAssignment);

  await firstBraindumpTask.click({ button: "right" });
  await expect(
    page.getByRole("menu", { name: "Actions for Book the dentist appointment" })
  ).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Open details" })).toBeVisible();
  const singleMenu = page.getByRole("menu", {
    name: "Actions for Book the dentist appointment"
  });
  await expect(singleMenu.getByRole("menuitem", { name: "Copy for assistant" })).toBeVisible();
  await expect(singleMenu.getByRole("menuitem", { name: "Open in Codex" })).toBeVisible();
  for (const property of ["List", "Label", "Priority", "Status", "Plan", "Due date"]) {
    await expect(singleMenu.getByRole("menuitem", { name: property, exact: true })).toBeVisible();
  }
  await singleMenu.getByRole("menuitem", { name: "Status", exact: true }).hover();
  const statusMenu = page.getByRole("menu", { name: "Status", exact: true });
  await expect(statusMenu.getByText("Not started", { exact: true })).toBeVisible();
  await expect(statusMenu.getByText("In progress", { exact: true })).toBeVisible();
  await expect(statusMenu.getByText("Complete", { exact: true })).toBeVisible();
  await expect(statusMenu.locator("[data-task-status-current]")).toHaveCount(0);
  await statusMenu.getByRole("menuitem", { name: "Doing", exact: true }).click();
  await expect(
    page
      .locator('[data-desktop-braindump-task="demo-book"]')
      .getByRole("img", { name: "Status Doing" })
  ).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: "Book the dentist appointment moved to Doing." })
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await firstBraindumpTask.click({ modifiers: ["Meta"] });
  await secondBraindumpTask.click({ modifiers: ["Meta"] });
  await expect(page.getByText("2 selected")).toBeVisible();
  await expect(
    page.locator('[data-desktop-braindump-task="demo-book"]').getByRole("article")
  ).toHaveAttribute("data-selected");
  await expect(
    page.locator('[data-desktop-braindump-task="demo-idea"]').getByRole("article")
  ).toHaveAttribute("data-selected");
  await page.getByRole("combobox", { name: "Assign selected tasks" }).click();
  await page.getByRole("option", { name: "No list" }).click();
  await expect(page.getByText(/selected$/)).toHaveCount(0);

  await selectTaskView(page, "All");

  const first = page.getByRole("button", { name: "View details for Review launch notes" });
  const second = page.getByRole("button", {
    name: "View details for Shape the day before it shapes you"
  });
  await first.click({ modifiers: ["Meta"] });
  await page.getByRole("button", { name: "Select all filtered" }).click();
  const filteredTaskCount = await page.locator("[data-task-library-task]").count();
  await expect(page.getByText(`${filteredTaskCount} selected`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Clear all" })).toBeVisible();
  await page.getByRole("button", { name: "Clear all" }).click();
  await expect(page.getByText("0 selected")).toBeVisible();
  await first.click({ modifiers: ["Meta"] });
  await page.keyboard.press("Meta+A");
  const selectableTasks = page.locator("[data-task-selection-id]");
  const visibleSelectableTaskCount = await selectableTasks.evaluateAll(
    (elements) =>
      new Set(
        elements.flatMap((element) => {
          const taskId = (element as HTMLElement).dataset.taskSelectionId;
          return element.getClientRects().length > 0 && taskId ? [taskId] : [];
        })
      ).size
  );
  await expect(page.getByText(`${visibleSelectableTaskCount} selected`)).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(page.getByText(/selected$/)).toHaveCount(0);
  await first.click({ modifiers: ["Meta"] });
  await second.click({ modifiers: ["Meta"] });

  await expect(page.getByText("2 selected")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Select Review launch notes" })).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: "Select Shape the day before it shapes you" })
  ).toBeChecked();

  await second.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Actions for 2 tasks selected" });
  await expect(menu.getByText("2 tasks selected")).toBeVisible();
  for (const property of ["List", "Label", "Priority", "Status", "Plan", "Due date"]) {
    await expect(menu.getByRole("menuitem", { name: property, exact: true })).toBeVisible();
  }
  await menu.getByRole("menuitem", { name: "Status", exact: true }).hover();
  await page
    .getByRole("menu", { name: "Status", exact: true })
    .getByRole("menuitem", { name: "Doing", exact: true })
    .click();
  await expect(page.getByText("2 selected")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Status for Review launch notes: Doing" })
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Status for Shape the day before it shapes you: Doing"
    })
  ).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: "Moved 2 tasks to Doing." })
  ).toBeVisible();

  await first.click({ modifiers: ["Meta"] });
  await second.click({ modifiers: ["Meta"] });
  await expect(page.getByText("2 selected")).toBeVisible();
  await second.click({ button: "right" });
  const copyMenu = page.getByRole("menu", { name: "Actions for 2 tasks selected" });
  await copyMenu.getByRole("menuitem", { name: "Copy as Markdown" }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("- [ ] Review launch notes");
  expect(copied).toContain("- [ ] Shape the day before it shapes you");
  expect(copied).toContain("    Choose the one outcome that would make today feel complete.");

  await second.click({ button: "right" });
  const propertyMenu = page.getByRole("menu", { name: "Actions for 2 tasks selected" });
  await propertyMenu.getByRole("menuitem", { name: "Priority", exact: true }).hover();
  await page
    .getByRole("menu", { name: "Priority", exact: true })
    .getByRole("menuitem", { name: "High priority" })
    .click();
  await expect(page.getByText("2 selected")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Priority for Review launch notes: High priority" })
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Priority for Shape the day before it shapes you: High priority"
    })
  ).toBeVisible();

  await first.click({ modifiers: ["Meta"] });
  await expect(page.getByText("1 selected")).toBeVisible();
  await first.click({ button: "right" });
  await page
    .getByRole("menu", { name: "Actions for Review launch notes" })
    .getByRole("menuitem", { name: /Mark complete/ })
    .click();
  await expect(page.getByText(/selected$/)).toHaveCount(0);
  await second.click({ modifiers: ["Meta"] });
  await expect(page.getByText("1 selected")).toBeVisible();
  await page.keyboard.press("Escape");

  await second.click();
  await expect(
    page.getByRole("dialog", { name: "Task details for Shape the day before it shapes you" })
  ).toBeVisible();
});

test("runs focused-task shortcuts in the task library", async ({ page, context }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers task-library shortcuts and clipboard access."
  );
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "userAgentData", {
      configurable: true,
      value: { mobile: false, platform: "Windows" }
    });
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: APP_URL });
  await gotoTasks(page);

  const title = "Review launch notes";
  const details = page.getByRole("button", { name: `View details for ${title}` });
  await expect(details).toHaveAttribute("aria-keyshortcuts", ". Shift+F10 E T Control+C Meta+C");
  await details.focus();
  await page.keyboard.press("Shift+F10");
  const menu = page.getByRole("menu", { name: `Actions for ${title}` });
  await expect(menu).toBeVisible();
  const menuItems = menu.getByRole("menuitem");
  for (let index = 0; index < (await menuItems.count()); index += 1) {
    await expect(
      menuItems.nth(index).locator('[data-slot="context-menu-item-icon"] svg')
    ).toHaveCount(1);
  }
  await expect(menu.getByRole("menuitem", { name: /Mark complete/ })).toContainText("E");
  const copyAsMarkdown = menu.getByRole("menuitem", { name: /Copy as Markdown/ });
  await expect(copyAsMarkdown).toContainText("CtrlC");
  await expect(copyAsMarkdown).not.toContainText("⌘");
  await menu.getByRole("menuitem", { name: "Plan", exact: true }).hover();
  const planMenu = page.getByRole("menu", { name: "Plan", exact: true });
  await expect(planMenu.getByRole("menuitem", { name: /Tomorrow/ })).toContainText("T");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(details).toBeFocused();

  await page.keyboard.press("Meta+c");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`- [ ] ${title}`);

  // Completing from the shortcut keeps the row in place with a Reopen control.
  await page.keyboard.press("e");
  await expect(page.getByRole("button", { name: `Reopen: ${title}` })).toBeVisible();
  await expect(page.getByRole("button", { name: `Complete: ${title}` })).toHaveCount(0);

  await selectTaskView(page, "Completed");
  const reopenedDetails = page.getByRole("button", { name: `View details for ${title}` });
  await expect(page.getByRole("button", { name: `Reopen: ${title}` })).toBeVisible();
  await reopenedDetails.focus();
  await page.keyboard.press("e");
  await expect(page.getByRole("button", { name: `View details for ${title}` })).toHaveCount(0);

  await selectTaskView(page, "Today");
  await expect(page.getByRole("button", { name: `Complete: ${title}` })).toBeVisible();
  await page.getByRole("button", { name: `View details for ${title}` }).focus();
  await page.keyboard.press("t");
  await expect(page.getByRole("button", { name: `View details for ${title}` })).toHaveCount(0);
});

test("offers immediate Trash undo and restores focus to the task", async ({ page }, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoTasks(page);

  await expect(page.getByRole("button", { name: "Move Review launch notes to Trash" })).toHaveCount(
    0
  );
  await page.getByRole("button", { name: "View details for Review launch notes" }).click();
  await page
    .getByRole("dialog", { name: "Task details for Review launch notes" })
    .getByRole("button", { name: "Move to Trash" })
    .click();
  const undoNotification = taskNotification(page, "Moved “Review launch notes” to Trash");
  await expect(undoNotification).toBeVisible();
  await expect(undoNotification).toHaveAttribute("data-y-position", "bottom");
  await undoNotification.getByRole("button", { name: "Undo" }).click();

  await expect(
    page.getByRole("button", { name: "View details for Review launch notes" })
  ).toBeFocused();
});

test("auto-dismisses an action notification after five seconds", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop browser reference verifies the elapsed notification timeout."
  );
  await gotoTasks(page);

  await page
    .getByRole("button", { name: "View details for Shape the day before it shapes you" })
    .click();
  await page
    .getByRole("dialog", { name: "Task details for Shape the day before it shapes you" })
    .getByRole("button", { name: "Move to Trash" })
    .click();

  const notification = taskNotification(
    page,
    "Moved “Shape the day before it shapes you” to Trash"
  );
  await expect(notification).toBeVisible();
  await expect(notification).toBeHidden({ timeout: 7_000 });
});

test("keeps Trash completion read-only and requires the exact title for permanent deletion", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoTasks(page);

  await expect(
    page.getByRole("button", { name: "Move Shape the day before it shapes you to Trash" })
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "View details for Shape the day before it shapes you" })
    .click();
  await page
    .getByRole("dialog", { name: "Task details for Shape the day before it shapes you" })
    .getByRole("button", { name: "Move to Trash" })
    .click();
  await selectTaskView(page, "Trash");
  await expect(
    page.getByRole("button", { name: "Complete: Shape the day before it shapes you" })
  ).toBeDisabled();

  await page.getByRole("button", { name: "Delete permanently" }).click();
  const deletion = page.getByRole("alertdialog", { name: "Permanently delete this task?" });
  const confirm = deletion.getByRole("textbox", { name: "Task title" });
  await confirm.fill("wrong title");
  await expect(deletion.getByRole("button", { name: "Delete permanently" })).toBeDisabled();
  await confirm.fill("Shape the day before it shapes you");
  await deletion.getByRole("button", { name: "Delete permanently" }).click();
  await expect(page.getByRole("heading", { name: "Trash is empty" })).toBeVisible();
});

test("captures from Tasks with Q and keeps the safe Braindump default", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoTasks(page);

  await page.keyboard.press("q");
  const quickAdd = page.getByRole("dialog", { name: "Quick Add" });
  await expect(quickAdd).toBeVisible();
  await expect(
    quickAdd.getByText("New tasks start in Braindump with no planned day.")
  ).toBeVisible();
  const quickAddTitle = quickAdd.getByRole("textbox", { name: "Task title" });
  const initialTitleHeight = await quickAddTitle.evaluate(
    (element) => element.getBoundingClientRect().height
  );
  await quickAddTitle.fill(
    "Prepare the detailed handoff notes for the launch review with every remaining decision and owner included"
  );
  await expect
    .poll(() => quickAddTitle.evaluate((element) => element.getBoundingClientRect().height))
    .toBeGreaterThan(initialTitleHeight);
  await expect
    .poll(() => quickAddTitle.evaluate((element) => element.scrollWidth <= element.clientWidth + 1))
    .toBe(true);
  await quickAddTitle.fill("Library capture");
  await quickAdd.getByRole("button", { name: "Add task" }).click();
  await quickAdd.getByRole("button", { name: "Close Quick Add" }).click();

  await selectTaskView(page, "All");
  await expect(
    page
      .locator("[data-task-library-results]")
      .getByRole("button", { name: "View details for Library capture" })
  ).toBeVisible();
});

test("keeps reminder landing inside the app-global Quick Add shell", async ({ page }, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await page.goto(`${APP_URL}/tasks/reminder/00000000-0000-4000-8000-000000000001`);
  await expect(
    page.getByRole("heading", { name: "This task is no longer available" })
  ).toBeVisible();

  if (isCompactLayout(page)) {
    await page.getByRole("button", { name: "Create a task" }).click();
  } else {
    await expect(page.getByRole("button", { name: /New task/ })).toHaveAttribute(
      "data-quick-add-shortcut-ready",
      "true"
    );
    await page.keyboard.press("q");
  }

  const quickAdd = page.getByRole("dialog", { name: "Quick Add" });
  await expect(quickAdd).toBeVisible();
  await expect(
    quickAdd.getByText("New tasks start in Braindump with no planned day.")
  ).toBeVisible();
});

test("creates, renames, archives, undoes, and restores a List", async ({ page }, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await installSoundFeedbackProbe(page);
  await gotoTasks(page);

  await page.getByRole("button", { name: "Create a List" }).click();
  await page.getByRole("textbox", { name: "List name" }).fill("Work");
  await page.getByRole("combobox", { name: "Icon", exact: true }).click();
  await page.getByRole("option", { name: "Calendar" }).click();
  await page.getByRole("combobox", { name: "Icon color" }).click();
  await page.getByRole("option", { name: "Violet" }).click();
  await page.getByRole("button", { name: "Create List" }).click();
  await expect(page.getByRole("heading", { name: "Work", exact: true })).toBeVisible();
  const workListControl = isCompactLayout(page)
    ? page.getByRole("combobox", { name: "Task view" })
    : page.getByRole("button", { name: "Work", exact: true });
  await expect(
    workListControl.locator('[data-task-list-icon="calendar-days"][data-task-list-color="violet"]')
  ).toBeVisible();

  const moreTaskViewActions = page.getByRole("button", { name: "More task view actions" });
  await openTaskViewActions(page);
  await page.getByRole("menuitem", { name: "Labels", exact: true }).click();
  const listLabels = page.getByRole("dialog", { name: "Work labels" });
  await expect(listLabels).toBeVisible();
  await expect(listLabels.getByText("No labels in this List yet.")).toBeVisible();
  await listLabels.getByRole("combobox", { name: "New label color" }).click();
  await page.getByRole("option", { name: "Teal" }).click();
  await listLabels.getByRole("textbox", { name: "Label name" }).fill("Review");
  await listLabels.getByRole("button", { name: "Create label" }).click();
  await expect(listLabels.getByRole("button", { name: "Manage Review" })).toBeVisible();

  await listLabels.getByRole("button", { name: "Manage Review" }).click();
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  await listLabels.getByRole("textbox", { name: "Rename Review" }).fill("Ready");
  await listLabels.getByRole("button", { name: "Save", exact: true }).click();
  await expect(listLabels.getByRole("button", { name: "Manage Ready" })).toBeVisible();

  await listLabels.getByRole("button", { name: "Manage Ready" }).click();
  await page.getByRole("menuitem", { name: "Change color", exact: true }).click();
  await listLabels.getByRole("combobox", { name: "Color for Ready" }).click();
  await page.getByRole("option", { name: "Rose" }).click();
  await listLabels.getByRole("button", { name: "Save", exact: true }).click();

  await listLabels.getByRole("button", { name: "Manage Ready" }).click();
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await expect(listLabels.getByRole("heading", { name: "Archived", exact: true })).toBeVisible();
  await listLabels.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(listLabels.getByRole("button", { name: "Manage Ready" })).toBeVisible();

  await listLabels.getByRole("button", { name: "Manage Ready" }).click();
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  const deleteArchivedListLabel = listLabels.getByRole("button", {
    name: "Delete permanently",
    exact: true
  });
  await deleteArchivedListLabel.click();
  let deleteListLabel = page.getByRole("alertdialog", {
    name: "Permanently delete this List label?"
  });
  await deleteListLabel.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(deleteArchivedListLabel).toBeFocused();
  await deleteArchivedListLabel.click();
  deleteListLabel = page.getByRole("alertdialog", {
    name: "Permanently delete this List label?"
  });
  await deleteListLabel.getByRole("textbox", { name: "Label name" }).fill("Ready");
  await deleteListLabel.getByRole("button", { name: "Delete label permanently" }).click();
  await expect(listLabels.getByText("No labels in this List yet.")).toBeVisible();
  await listLabels.getByRole("button", { name: "Close Work labels" }).click();
  await expect(moreTaskViewActions).toBeFocused();

  await openTaskViewActions(page);
  await page.getByRole("menuitem", { name: "Edit List" }).click();
  const editList = page.getByRole("dialog", { name: "Edit Work" });
  const rename = editList.getByRole("textbox", { name: "List name" });
  await rename.fill("Focus");
  await editList.getByRole("combobox", { name: "Icon", exact: true }).click();
  await page.getByRole("option", { name: "Garden" }).click();
  await editList.getByRole("combobox", { name: "Icon color" }).click();
  await page.getByRole("option", { name: "Rose" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Focus", exact: true })).toBeVisible();
  const focusListControl = isCompactLayout(page)
    ? page.getByRole("combobox", { name: "Task view" })
    : page.getByRole("button", { name: "Focus", exact: true });
  await expect(
    focusListControl.locator('[data-task-list-icon="leaf"][data-task-list-color="rose"]')
  ).toBeVisible();
  const focusListUrl = page.url();

  await openTaskViewActions(page);
  await page.getByRole("menuitem", { name: "Delete List" }).click();
  await expect(page.getByRole("heading", { name: "All tasks", exact: true })).toBeVisible();
  const removeUndo = taskNotification(page, "Removed empty List “Focus”");
  await expect(removeUndo).toContainText("Undo restores the List.");
  await removeUndo.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("heading", { name: "Focus", exact: true })).toBeVisible();
  await expect(page).toHaveURL(focusListUrl);

  await openTaskViewActions(page);
  await page.getByRole("menuitem", { name: "Archive List" }).click();
  await expect(page.getByRole("heading", { name: "All tasks", exact: true })).toBeVisible();
  const archiveListUndo = taskNotification(page, "Archived List “Focus”");
  await expect(archiveListUndo).toContainText("Its tasks remain available in Archived items.");
  await archiveListUndo.getByRole("button", { name: "Undo", exact: true }).click();

  await selectTaskView(page, "Focus");
  await openTaskViewActions(page);
  await page.getByRole("menuitem", { name: "Archive List" }).click();
  await expect(page.getByRole("heading", { name: "All tasks", exact: true })).toBeVisible();
  const soundCountBeforeWarning = await soundFeedbackOscillatorCount(page);
  const focusListId = decodeURIComponent(new URL(focusListUrl).pathname.split("/").at(-1)!).replace(
    /^list:/,
    ""
  );
  await page.evaluate((listId) => {
    window.history.pushState({}, "", `/tasks/all?list=${listId}`);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, focusListId);
  const unavailableListNotification = taskNotification(page, "A filter is unavailable");
  await expect(unavailableListNotification).toContainText(
    "1 List filter remains active, and results were not broadened."
  );
  await expect.poll(() => soundFeedbackOscillatorCount(page)).toBe(soundCountBeforeWarning + 2);
  await selectTaskView(page, "Archived items");
  await expect(page.getByText("Focus", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Open Focus", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Focus", exact: true })).toBeVisible();
  await expect(
    page.getByText("This List is archived. Its tasks are read-only until you restore the List.")
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Select", exact: true })).toHaveCount(0);
  await openTaskViewActions(page);
  await expect(page.getByRole("menuitem", { name: "Edit List" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await selectTaskView(page, "Archived items");
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.getByRole("heading", { name: "No archived items" })).toBeVisible();
});

test("creates and restores a label that belongs only to the task's List", async ({
  page
}, testInfo) => {
  test.skip(
    !["chromium-mobile-375", "chromium-desktop-1280"].includes(testInfo.project.name),
    "One desktop and one narrow viewport cover the List-label journey."
  );
  await gotoTasks(page);

  await page.getByRole("button", { name: "Create a List" }).click();
  await page.getByRole("textbox", { name: "List name" }).fill("Client launch");
  await page.getByRole("button", { name: "Create List" }).click();
  await selectTaskView(page, "All");
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await selectTask(page, "Review launch notes");
  await selectTask(page, "Shape the day before it shapes you");
  await page.getByRole("combobox", { name: "Assign selected tasks" }).click();
  await page.getByRole("option", { name: "Client launch" }).click();
  await selectTaskView(page, "Client launch");

  await openTaskViewActions(page);
  await page.getByRole("menuitem", { name: "Labels", exact: true }).click();
  const listLabels = page.getByRole("dialog", { name: "Client launch labels" });
  await listLabels.getByRole("textbox", { name: "Label name" }).fill("Client follow-up");
  await listLabels.getByRole("button", { name: "Create label" }).click();
  await listLabels.getByRole("button", { name: "Close Client launch labels" }).click();

  await page.getByRole("button", { name: "View details for Review launch notes" }).click();
  const inspector = page.locator("[data-task-inspector]");
  const labelsField = inspector.getByRole("button", {
    name: "Labels for Review launch notes: No labels"
  });
  await labelsField.click();
  await page.getByRole("checkbox", { name: "Apply Client follow-up" }).click();
  await expect(
    inspector.getByRole("button", {
      name: /Labels for Review launch notes:.*Client follow-up/
    })
  ).toBeVisible();

  if (testInfo.project.name === "chromium-desktop-1280") {
    await inspector.locator("[data-task-inspector-close]").click();
    const reviewTask = page.getByRole("button", {
      name: "View details for Review launch notes"
    });
    await reviewTask.click({ button: "right" });
    await page
      .getByRole("menu", { name: "Actions for Review launch notes" })
      .getByRole("menuitem", { name: "Label", exact: true })
      .hover();
    const singleTaskLabel = page
      .getByRole("menu", { name: "Label", exact: true })
      .getByRole("menuitemcheckbox", { name: "Client follow-up" });
    await expect(singleTaskLabel).toBeChecked();
    await singleTaskLabel.click();
    await expect(singleTaskLabel).not.toBeChecked();
    await singleTaskLabel.click();
    await expect(singleTaskLabel).toBeChecked();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");

    await selectTask(page, "Shape the day before it shapes you");
    const task = page.getByRole("button", {
      name: "View details for Shape the day before it shapes you"
    });
    await task.click({ button: "right" });
    await page
      .getByRole("menu", { name: "Actions for 2 tasks selected" })
      .getByRole("menuitem", { name: "Label", exact: true })
      .hover();
    const labelMenu = page.getByRole("menu", { name: "Label", exact: true });
    await expect(labelMenu.getByText("Client launch labels", { exact: true })).toBeVisible();
    const scopedLabel = labelMenu.getByRole("menuitemcheckbox", { name: "Client follow-up" });
    await expect(scopedLabel).toHaveAttribute("aria-checked", "mixed");
    await scopedLabel.click();
    await expect(scopedLabel).toBeChecked();
    await scopedLabel.click();
    await expect(scopedLabel).not.toBeChecked();
    await scopedLabel.click();
    await expect(scopedLabel).toBeChecked();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await reviewTask.click();
  }

  const taskList = inspector.getByRole("combobox", { name: "Task List" });
  await taskList.click();
  await page.getByRole("option", { name: "No list" }).click();
  await expect(
    inspector.getByRole("button", { name: "Labels for Review launch notes: No labels" })
  ).toBeVisible();
  await taskList.click();
  await page.getByRole("option", { name: "Client launch" }).click();
  await expect(
    inspector.getByRole("button", {
      name: /Labels for Review launch notes:.*Client follow-up/
    })
  ).toBeVisible();
});

test("creates a colored label, assigns it from a task card, and preserves its lifecycle", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoTasks(page);

  const taskLibrary = page.locator('[data-slot="task-library"]');
  const initialLibraryTop = await taskLibrary.evaluate(
    (element) => element.getBoundingClientRect().top
  );
  const createLabelButton = page.getByRole("button", { name: "Create a label" });
  await createLabelButton.click();
  await expect(page.getByRole("dialog", { name: "Create a label" })).toBeVisible();
  await expect
    .poll(() => taskLibrary.evaluate((element) => element.getBoundingClientRect().top))
    .toBe(initialLibraryTop);
  await page.keyboard.press("Escape");
  await expect(createLabelButton).toBeFocused();
  await createLabelButton.click();
  const colorPicker = page.getByRole("combobox", { name: "Label color" });
  await expect(
    colorPicker.locator('[data-label-color="stone"][data-label-indicator="tag"]')
  ).toBeVisible();
  await colorPicker.click();
  await page.getByRole("option", { name: "Rose" }).click();
  await expect(
    colorPicker.locator('[data-label-color="rose"][data-label-indicator="tag"]')
  ).toBeVisible();
  await expect(colorPicker).not.toContainText("Rose");
  await page.getByRole("textbox", { name: "Label name" }).fill("Focus label");
  await page.getByRole("button", { name: "Create label", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Focus label", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/tasks\/all\?label=[0-9a-f-]+$/);
  if (!isCompactLayout(page)) {
    await expect(
      page
        .getByRole("navigation", { name: "Task views" })
        .getByRole("button", { name: "Focus label" })
        .locator('[data-label-color="rose"][data-label-indicator="tag"]')
    ).toBeVisible();
  }
  const labelFilter = page.getByRole("combobox", { name: "Filter by label" });
  await expect(
    labelFilter.locator('[data-label-color="rose"][data-label-indicator="tag"]')
  ).toBeVisible();
  await labelFilter.click();
  await expect(
    page
      .getByRole("option", { name: "Focus label" })
      .locator('[data-label-color="rose"][data-label-indicator="tag"]')
  ).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Clear", exact: true }).click();
  const reviewCard = page
    .getByRole("button", { name: "View details for Review launch notes" })
    .locator("xpath=ancestor::article");
  if (!isCompactLayout(page)) await reviewCard.hover();
  const labelsTrigger = reviewCard.getByRole("button", {
    name: "Labels for Review launch notes: No labels"
  });
  const positioned = await labelsTrigger.evaluate((element) => {
    const library = element.closest('[data-slot="task-library"]');
    const stickyControls = Array.from(library?.querySelectorAll("div") ?? []).find(
      (candidate) =>
        getComputedStyle(candidate).position === "sticky" &&
        candidate.getBoundingClientRect().height > 0
    );
    const mobileNavigation = document.querySelector<HTMLElement>(
      'nav[aria-label="Mobile navigation"]'
    );
    if (!stickyControls || !mobileNavigation) return true;

    const controlBox = element.getBoundingClientRect();
    const availableTop = stickyControls.getBoundingClientRect().bottom + 12;
    const availableBottom = mobileNavigation.getBoundingClientRect().top - 12;
    const targetTop = availableTop + (availableBottom - availableTop - controlBox.height) / 2;
    window.scrollBy(0, controlBox.top - targetTop);
    return true;
  });
  expect(positioned).toBe(true);
  if (!isCompactLayout(page)) await reviewCard.hover();
  await labelsTrigger.click();
  const focusLabel = page.getByRole("checkbox", { name: "Apply Focus label" });
  await focusLabel.click();
  const selectedLabelsTrigger = page.getByRole("button", {
    name: "Labels for Review launch notes: Focus label"
  });
  await expect(selectedLabelsTrigger).toBeVisible();
  await expect(
    selectedLabelsTrigger.locator('[data-label-color="rose"][data-label-indicator="tag"]')
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(selectedLabelsTrigger).toBeFocused();

  await selectTaskView(page, "Focus label");

  await openTaskViewActions(page);
  await page.getByRole("menuitem", { name: "Rename label" }).click();
  await page.getByRole("textbox", { name: "Rename label" }).fill("Deep work");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Deep work", exact: true })).toBeVisible();

  await openTaskViewActions(page);
  await page.getByRole("menuitem", { name: "Archive label" }).click();
  await expect(page.getByRole("heading", { name: "All tasks", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/tasks\/all\?label=[0-9a-f-]+$/);
  const archiveLabelUndo = taskNotification(page, "Archived label “Deep work”");
  await expect(archiveLabelUndo).toContainText(
    "Its filter remains active, and results were not broadened."
  );
  await expect(
    page
      .locator('[data-tasks-ready="true"]')
      .getByText("Its filter remains active, and results were not broadened.")
  ).toHaveCount(0);
  await archiveLabelUndo.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Deep work", exact: true })).toBeVisible();
  // Undo closes asynchronously; the next archive reuses this notice.
  await expect(archiveLabelUndo).toHaveCount(0);

  await selectTaskView(page, "Deep work");
  await openTaskViewActions(page);
  await page.getByRole("menuitem", { name: "Archive label" }).click();
  await expect(page.getByRole("heading", { name: "All tasks", exact: true })).toBeVisible();
  await expect(archiveLabelUndo).toContainText(
    "Its filter remains active, and results were not broadened."
  );
  if (isCompactLayout(page)) {
    await expect(page.getByRole("combobox", { name: "Task view" })).toHaveText("All");
  }
  await selectTaskView(page, "Archived items");
  await expect(page.locator("#archived-labels-heading")).toBeVisible();
  await expect(page.getByText("Deep work", { exact: true })).toBeVisible();
  await dismissTaskNotification(taskNotification(page, "Archived label “Deep work”"));
  await dismissTaskNotification(taskNotification(page, "A filter is unavailable"));
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.getByRole("heading", { name: "No archived items" })).toBeVisible();
});

test("saves a structured view and restores it through navigation and browser history", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await gotoTasks(page);
  await openTaskFilters(page);

  await page.getByRole("combobox", { name: "Filter by priority" }).click();
  await page.getByRole("option", { name: "High priority" }).click();
  await page.getByRole("button", { name: "Save view", exact: true }).click();
  const savedViewName = page.getByRole("textbox", { name: "Saved view name" });
  await savedViewName.fill("High focus");
  await savedViewName.press("Enter");
  await expect(page.getByRole("heading", { name: "High focus", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/tasks\/today\?priority=high&saved=[0-9a-f-]+$/);

  await openTaskViewActions(page);
  await page.getByRole("menuitem", { name: "Rename saved view" }).click();
  await page.getByRole("textbox", { name: "Rename saved view" }).fill("Deep focus");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Deep focus", exact: true })).toBeVisible();

  await selectTaskView(page, "All");
  await selectTaskView(page, "Deep focus");
  await expect(page).toHaveURL(/\/tasks\/today\?priority=high&saved=[0-9a-f-]+$/);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "All tasks", exact: true })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("heading", { name: "Deep focus", exact: true })).toBeVisible();

  await openTaskViewActions(page);
  await page.getByRole("menuitem", { name: "Archive saved view" }).click();
  const archiveSavedViewUndo = taskNotification(page, "Archived saved view “Deep focus”");
  await expect(archiveSavedViewUndo).toContainText(
    "Its saved filters remain available in Archived items."
  );
  await archiveSavedViewUndo.getByRole("button", { name: "Undo", exact: true }).click();
  await selectTaskView(page, "Deep focus");
  await openTaskViewActions(page);
  await page.getByRole("menuitem", { name: "Archive saved view" }).click();
  await selectTaskView(page, "Archived items");
  await expect(page.locator("#archived-saved-views-heading")).toBeVisible();
  await expect(page.getByText("Deep focus", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Restore", exact: true }).click();
});

test("keeps mobile navigation ordered and highlights Tasks", async ({ page }, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  test.skip(!isCompactLayout(page), "Mobile navigation is visible only on compact layouts.");
  await gotoTasks(page);

  const navigation = page.getByRole("navigation", { name: "Mobile navigation" });
  await expect(navigation).toHaveClass(/bg-background\/80/);
  await expect(navigation).toHaveClass(/backdrop-blur-xl/);
  await expect(navigation).toHaveClass(/rounded-full/);
  const navigationItems = navigation.locator(":scope > *");
  await expect(navigationItems).toHaveCount(3);
  await expect(navigationItems.nth(0)).toContainText("Braindump");
  await expect(navigationItems.nth(1)).toContainText("Planner");
  await expect(navigationItems.nth(2)).toContainText("Tasks");
  await expect(navigation.getByRole("link", { name: "Planner" })).toBeVisible();
  await expect(navigation.getByRole("link", { name: "Braindump" })).toBeVisible();
  const tasksItem = navigation.getByRole("link", { name: "Tasks" });
  await expect(tasksItem).toHaveAttribute("aria-current", "page");
  await expect(tasksItem).toHaveClass(/bg-accent/);
  await expect(tasksItem).toContainText("Tasks");
  expect((await tasksItem.boundingBox())?.height).toBeGreaterThanOrEqual(48);
  await expect(navigation.getByRole("link", { name: "Account" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Open account menu for/ })).toBeVisible();
});
