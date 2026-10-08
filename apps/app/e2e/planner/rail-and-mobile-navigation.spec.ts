import { expect, test, type Page } from "@playwright/test";

import { WEEKLY_REVIEW_MOCK_COOKIE_NAME } from "../../src/lib/weekly-review";
import {
  APP_URL,
  appNotification,
  expectNoAxeViolations,
  expectNoDocumentOverflow,
  expectNoDocumentVerticalOverflow,
  gotoPlanner,
  isCompactLayout,
  openPlannerTaskPlanning,
  plannerActionStatus,
  plannerCompletedDisclosure,
  plannerComposer,
  plannerTask,
  plannerTaskDayPicker,
  plannerTaskDayOption,
  plannerTaskDetails,
  plannerTaskInspector,
  runsInteractionChecks
} from "../helpers";
import { emptyDesktopPlannerPoint, swipe } from "./helpers";

test.use({ serviceWorkers: "block" });

async function openSettledMobileViews(page: Page) {
  await page.getByRole("button", { name: "Open Planner views" }).click();
  const drawer = page.getByRole("dialog", { name: "Views" });
  await expect(drawer).toBeVisible();
  await expect.poll(() => drawer.getAttribute("data-starting-style")).toBeNull();
  await drawer.evaluate(async (element) => {
    await Promise.all(
      element
        .getAnimations({ subtree: true })
        .map((animation) => animation.finished.catch(() => undefined))
    );
  });
  return drawer;
}

test("configures, filters, dismisses, and restores desktop Planner quick links", async ({
  page
}, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("desktop-1280"),
    "The configurable quick-links rail is desktop-only."
  );
  await page.route("**/api/calendar/events/v3?**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        projectionEpoch: "1:00000000-0000-4000-8000-000000000401",
        events: [
          {
            id: "00000000-0000-4000-8000-000000000402",
            provider: "google",
            title: "Future planning call",
            visibility: "details",
            availability: "busy",
            plannerDisposition: "visible",
            interval: {
              kind: "timed",
              startsAt: "2026-07-28T10:00:00.000Z",
              endsAt: "2026-07-28T11:00:00.000Z",
              sourceTimezone: "UTC"
            },
            source: {
              calendarLabel: "Work",
              calendarColor: "#0B8043",
              accountLabel: "work@example.com",
              availableViaAccounts: 1,
              externalUrl: null
            },
            stale: false,
            lastConfirmedAt: "2026-07-27T09:55:00.000Z"
          }
        ]
      })
    });
  });
  await gotoPlanner(page);

  const sidebar = page.getByRole("complementary", { name: "Planner quick links" });
  await expect(sidebar).toBeVisible();
  const allTasks = sidebar.getByRole("button", { name: "All tasks" });
  await expect(allTasks).toHaveAttribute("aria-current", "true");
  await expect(sidebar.getByText("Quick links", { exact: true })).toHaveCount(0);
  await expect(allTasks.getByText("All tasks", { exact: true })).toHaveCount(0);
  await expect
    .poll(async () => (await sidebar.boundingBox())?.width ?? 0)
    .toBeGreaterThanOrEqual(47);
  await expect.poll(async () => (await sidebar.boundingBox())?.width ?? 0).toBeLessThanOrEqual(49);
  await expect.poll(async () => (await sidebar.boundingBox())?.x ?? 99).toBeLessThanOrEqual(1);
  await expect
    .poll(async () => (await allTasks.boundingBox())?.width ?? 0)
    .toBeGreaterThanOrEqual(31);
  await expect.poll(async () => (await allTasks.boundingBox())?.width ?? 0).toBeLessThanOrEqual(33);

  for (const label of ["All tasks", "Today", "Important", "Braindump"]) {
    await sidebar.getByRole("button", { name: label }).hover();
    await expect(page.locator('[data-slot="tooltip-content"][data-open]')).toHaveText(label);
  }
  await sidebar.getByRole("button", { name: "Today" }).focus();
  await expect(page.locator('[data-slot="tooltip-content"][data-open]')).toHaveText("Today");
  await page.getByRole("button", { name: "Return to Today" }).focus();
  await page.mouse.move(640, 80);

  const plannerMain = page.locator("[data-planner-main]");
  const plannerScroller = page.locator("[data-planner-scroll-container]");
  const plannerLayout = page.locator("[data-planner-layout]");
  const braindumpPanel = page.locator("[data-planner-left-rail]");
  const weeklyPlanner = page.getByRole("region", { name: "Weekly planner" });
  await expect(plannerMain).toHaveCSS("padding-top", "0px");
  await expect(plannerMain).toHaveCSS("padding-right", "0px");
  await expect(plannerMain).toHaveCSS("padding-bottom", "0px");
  await expect(plannerMain).toHaveCSS("padding-left", "0px");
  await expect(plannerScroller).toHaveCSS("padding-bottom", "0px");

  const [mainBox, sidebarBox, scrollerBox, layoutBox, braindumpBox, weeklyPlannerBox] =
    await Promise.all([
      plannerMain.boundingBox(),
      sidebar.boundingBox(),
      plannerScroller.boundingBox(),
      plannerLayout.boundingBox(),
      braindumpPanel.boundingBox(),
      weeklyPlanner.boundingBox()
    ]);
  const viewport = page.viewportSize();
  expect(mainBox).not.toBeNull();
  expect(sidebarBox).not.toBeNull();
  expect(scrollerBox).not.toBeNull();
  expect(layoutBox).not.toBeNull();
  expect(braindumpBox).not.toBeNull();
  expect(weeklyPlannerBox).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(Math.abs(mainBox!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(mainBox!.x + mainBox!.width - viewport!.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(mainBox!.y + mainBox!.height - viewport!.height)).toBeLessThanOrEqual(1);
  expect(Math.abs(sidebarBox!.y - mainBox!.y)).toBeLessThanOrEqual(1);
  expect(
    Math.abs(sidebarBox!.y + sidebarBox!.height - (mainBox!.y + mainBox!.height))
  ).toBeLessThanOrEqual(1);
  expect(Math.abs(scrollerBox!.x - (sidebarBox!.x + sidebarBox!.width))).toBeLessThanOrEqual(1);
  expect(Math.abs(scrollerBox!.y - mainBox!.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(scrollerBox!.x + scrollerBox!.width - viewport!.width)).toBeLessThanOrEqual(1);
  expect(
    Math.abs(scrollerBox!.y + scrollerBox!.height - (mainBox!.y + mainBox!.height))
  ).toBeLessThanOrEqual(1);
  expect(Math.abs(braindumpBox!.x - scrollerBox!.x - 12)).toBeLessThanOrEqual(1);
  expect(Math.abs(braindumpBox!.y - scrollerBox!.y - 12)).toBeLessThanOrEqual(1);
  expect(
    Math.abs(scrollerBox!.y + scrollerBox!.height - braindumpBox!.y - braindumpBox!.height - 12)
  ).toBeLessThanOrEqual(1);
  expect(
    Math.abs(weeklyPlannerBox!.x - braindumpBox!.x - braindumpBox!.width - 12)
  ).toBeLessThanOrEqual(1);
  expect(Math.abs(weeklyPlannerBox!.y - scrollerBox!.y - 12)).toBeLessThanOrEqual(1);
  expect(Math.abs(layoutBox!.y - scrollerBox!.y)).toBeLessThanOrEqual(1);
  await expectNoDocumentVerticalOverflow(page);

  const addQuickLink = sidebar.getByRole("button", {
    name: "Add or remove Planner quick links"
  });
  await expect(addQuickLink).toHaveCSS("opacity", "0");
  await sidebar.hover();
  await expect(addQuickLink).toHaveCSS("opacity", "1");
  await addQuickLink.hover();
  await expect(page.locator('[data-slot="tooltip-content"][data-open]')).toHaveText(
    "Add or remove quick links"
  );
  await page.mouse.move(640, 80);
  await expect(addQuickLink).toHaveCSS("opacity", "0");
  await addQuickLink.focus();
  await expect(addQuickLink).toHaveCSS("opacity", "1");
  await addQuickLink.press("Enter");

  const configuration = page.getByRole("dialog", { name: "Configure quick links" });
  await expect(configuration).toBeVisible();
  await expect(configuration.getByRole("region", { name: "Smart views" })).toBeVisible();
  await expect(configuration.getByRole("region", { name: "Priorities" })).toBeVisible();
  await expect(configuration.getByRole("region", { name: "Lists" })).toBeVisible();
  await expect(configuration.getByRole("region", { name: "Sources" })).toBeVisible();
  await configuration
    .getByRole("region", { name: "Lists" })
    .getByRole("button", { name: "Planning" })
    .click();
  await page.keyboard.press("Escape");
  await expect(addQuickLink).toBeFocused();

  const planning = sidebar.getByRole("button", { name: "Planning" });
  await planning.hover();
  await expect(page.locator('[data-slot="tooltip-content"][data-open]')).toHaveText("Planning");
  await planning.click();
  await expect(planning).toHaveAttribute("aria-current", "true");
  await expect(plannerTask(page, "demo-focus", "2026-07-27")).toBeVisible();
  await expect(plannerTask(page, "demo-review", "2026-07-27")).toBeVisible();
  await expect(plannerTask(page, "demo-book")).toHaveCount(0);
  await expect(plannerTask(page, "demo-idea")).toHaveCount(0);
  // Card moves stay available under a sidebar filter (#603).
  await expect(
    plannerTask(page, "demo-focus", "2026-07-27").getByRole("button", {
      name: /Move Shape the day before it shapes you/
    })
  ).toBeEnabled();

  await planning.click({ button: "right" });
  const options = page.getByRole("menu");
  await expect(options.getByText("Planner", { exact: true })).toBeVisible();
  const displayEmptyDays = options.getByRole("menuitemcheckbox", {
    name: "Display empty days"
  });
  await expect(displayEmptyDays).toHaveAttribute("aria-checked", "true");
  await displayEmptyDays.click();
  await expect(page.locator('[data-planner-virtual-item="2026-07-29"]')).toHaveCount(0);
  await expect(page.locator('[data-planner-virtual-item="2026-07-27"]')).toBeVisible();
  await expect(page.getByText("Future planning call", { exact: true })).toBeVisible();

  await options.getByRole("menuitemcheckbox", { name: "Add divider above" }).click();
  await expect(
    sidebar.locator('[data-planner-quick-link-item="list:demo-planning"]')
  ).toHaveAttribute("data-planner-quick-link-item", "list:demo-planning");
  await expect(
    sidebar
      .locator('[data-planner-quick-link-item="list:demo-planning"]')
      .locator('[data-planner-quick-link-divider="true"]')
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(options).toBeHidden();

  const planningItem = sidebar.locator('[data-planner-quick-link-item="list:demo-planning"]');
  const allTasksItem = sidebar.locator('[data-planner-quick-link-item="smart:all"]');
  const planningBox = await planning.boundingBox();
  if (!planningBox) throw new Error("Quick-link drag source is not visible.");
  await page.mouse.move(
    planningBox.x + planningBox.width / 2,
    planningBox.y + planningBox.height / 2
  );
  await page.mouse.down();
  await page.mouse.move(planningBox.x + planningBox.width / 2, planningBox.y - 8, { steps: 4 });
  await expect(planning).toHaveAttribute("aria-grabbed", "true");
  const allTasksBox = await allTasks.boundingBox();
  if (!allTasksBox) throw new Error("Quick-link drag destination is not visible.");
  await page.mouse.move(
    allTasksBox.x + allTasksBox.width / 2,
    allTasksBox.y + allTasksBox.height / 2,
    {
      steps: 12
    }
  );
  await expect(sidebar.getByRole("status")).toHaveText("Planning over position 1 of 5.");
  await page.mouse.up();
  await expect
    .poll(async () =>
      sidebar
        .locator("[data-planner-quick-link-item]")
        .evaluateAll((items) =>
          items.map((item) => item.getAttribute("data-planner-quick-link-item"))
        )
    )
    .toEqual([
      "list:demo-planning",
      "smart:all",
      "smart:today",
      "smart:important",
      "source:braindump"
    ]);
  await expect(planningItem).toBeVisible();
  await expect(allTasksItem).toBeVisible();

  const today = sidebar.getByRole("button", { name: "Today" });
  await today.click();
  await expect(today).toHaveAttribute("aria-current", "true");
  await today.click({ button: "right" });
  const todayOptions = page.getByRole("menu");
  await todayOptions.getByRole("menuitemcheckbox", { name: "Display empty days" }).click();
  await page.keyboard.press("Escape");
  await expect(todayOptions).toBeHidden();
  await expect(page.locator('[data-planner-virtual-item="2026-07-27"]')).toBeVisible();
  await expect(page.locator("[data-planner-virtual-item]")).toHaveCount(1);
  await expect(page.locator('[data-planner-virtual-item^="backlog:"]')).toHaveCount(0);
  await expect(page.getByText("Future planning call", { exact: true })).toHaveCount(0);
  await today.click();
  await expect(allTasks).toHaveAttribute("aria-current", "true");

  await sidebar.getByRole("button", { name: "Important" }).click();
  await expect(plannerTask(page, "demo-focus", "2026-07-27")).toBeVisible();
  await expect(plannerTask(page, "demo-review", "2026-07-27")).toHaveCount(0);
  await expect(
    plannerTask(page, "demo-focus", "2026-07-27").locator("[data-task-card-insertion]").first()
  ).toHaveAttribute("data-task-card-insertion-enabled", "true");
  await expect(
    plannerTask(page, "demo-focus", "2026-07-27").locator("[data-task-keyboard-move-control]")
  ).toBeEnabled();

  await allTasks.click();
  await expect(plannerTask(page, "demo-review", "2026-07-27")).toBeVisible();
  await expect(plannerTask(page, "demo-book")).toBeVisible();

  await page.getByRole("button", { name: "Hide Braindump" }).click();
  await expect(page.getByRole("complementary", { name: "Braindump" })).toHaveCount(0);
  await expect(plannerLayout).toHaveCSS("padding-left", "0px");
  await expect(plannerLayout).toHaveCSS("padding-right", "0px");
  const [collapsedScrollerBox, collapsedWeeklyPlannerBox] = await Promise.all([
    plannerScroller.boundingBox(),
    weeklyPlanner.boundingBox()
  ]);
  expect(collapsedScrollerBox).not.toBeNull();
  expect(collapsedWeeklyPlannerBox).not.toBeNull();
  expect(Math.abs(collapsedWeeklyPlannerBox!.x - collapsedScrollerBox!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(collapsedWeeklyPlannerBox!.y - collapsedScrollerBox!.y - 12)).toBeLessThanOrEqual(
    1
  );
  await sidebar.getByRole("button", { name: "Braindump" }).click();
  const braindump = page.getByRole("complementary", { name: "Braindump" });
  await expect(braindump).toBeVisible();
  await expect(braindump.getByRole("tab", { name: "Braindump" })).toBeFocused();

  const widthBeforeDismissal = (await plannerScroller.boundingBox())!.width;
  const dismissQuickLinks = sidebar.getByRole("button", { name: "Dismiss quick links" });
  await dismissQuickLinks.hover();
  await expect(page.locator('[data-slot="tooltip-content"][data-open]')).toHaveText(
    "Dismiss quick links"
  );
  await dismissQuickLinks.click();
  await expect(sidebar).toHaveCount(0);
  await expect
    .poll(async () => (await plannerScroller.boundingBox())!.width)
    .toBeGreaterThan(widthBeforeDismissal + 36);

  await page.goto(`${APP_URL}/settings/appearance`);
  const visibility = page.getByRole("checkbox", {
    name: /Desktop quick-links rail/
  });
  await expect(visibility).not.toBeChecked();
  await visibility.check();
  await page.goto(`${APP_URL}/planner?start=2026-07-27`);
  await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Planner quick links" })).toBeVisible();
  await expect(
    page
      .getByRole("complementary", { name: "Planner quick links" })
      .getByRole("button", { name: "Planning" })
  ).toBeVisible();
  await expect(
    page
      .getByRole("complementary", { name: "Planner quick links" })
      .locator("[data-planner-quick-link-item]")
      .first()
  ).toHaveAttribute("data-planner-quick-link-item", "list:demo-planning");
  await expect(
    page
      .getByRole("complementary", { name: "Planner quick links" })
      .locator('[data-planner-quick-link-item="list:demo-planning"]')
      .locator('[data-planner-quick-link-divider="true"]')
  ).toBeVisible();
  await expectNoAxeViolations(page);
  await expectNoDocumentOverflow(page);
});

async function plannerGroupInset(page: Page, group: string): Promise<number> {
  return page.evaluate((targetGroup) => {
    const column = document.querySelector<HTMLElement>(
      `[data-planner-alignment-group="${targetGroup}"], [data-task-group="${targetGroup}"]`
    );
    const rail = document.querySelector<HTMLElement>("[data-planner-left-rail]");
    const scroller = document.querySelector<HTMLElement>("[data-planner-scroll-container]");
    // Missing geometry during a cached-route transition must fail and retry
    // the inset expectation rather than abort the poll.
    if (!column || !scroller) return Number.NaN;

    const visibleRailEdge =
      rail?.getBoundingClientRect().right ?? scroller.getBoundingClientRect().left;
    return column.getBoundingClientRect().left - visibleRailEdge;
  }, group);
}

async function expectPlannerRailSettled(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.locator("[data-planner-scroll-container]").evaluate(async (element) => {
        const geometry = () => {
          const bounds = element.getBoundingClientRect();
          return [element.scrollLeft, element.scrollWidth, bounds.left, bounds.width].join(":");
        };
        const before = geometry();
        // Navigation releases alignment/recycling after three frames.
        for (let frame = 0; frame < 3; frame += 1) {
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
        return before === geometry();
      })
    )
    .toBe(true);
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

test("enters the recycled desktop rail at its leading visible day without repagination", async ({
  page
}, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("desktop-1280"),
    "Desktop browser references own the horizontal rail focus boundary."
  );
  await gotoPlanner(page);
  await page.getByRole("button", { name: "Collapse Braindump" }).click();
  await expect(page.getByRole("button", { name: "Show Braindump" })).toBeVisible();
  await expectPlannerRailSettled(page);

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
  // The quick-links sidebar sits between the notice and the rail, so tab until
  // focus first enters the rail rather than assuming it is one stop away.
  for (let step = 0; step < 12; step += 1) {
    await page.keyboard.press("Tab");
    const enteredRail = await page.evaluate(() =>
      Boolean(document.activeElement?.closest("[data-planner-scroll-container]"))
    );
    if (enteredRail) break;
  }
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

  // Leaving the rail passes back through the quick-links sidebar.
  for (let step = 0; step < 12; step += 1) {
    await page.keyboard.press("Shift+Tab");
    const atNotice = await page.evaluate(
      () => document.activeElement?.getAttribute("aria-label") === "Dismiss alpha notice"
    );
    if (atNotice) break;
  }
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
    await expectPlannerRailSettled(page);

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
    // With Braindump collapsed, Backlog is the first rail column and sits flush
    // with the scroller after Quick Links. The 12px inset applies after the
    // pinned Braindump rail or when a later column such as Today is the target.
    await expect.poll(currentInset).toBeGreaterThanOrEqual(-1);
    await expect.poll(currentInset).toBeLessThanOrEqual(2);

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

test("opens a late-week current visit at Today when the Backlog has no incomplete work", async ({
  page,
  context
}, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("desktop-1280"),
    "Desktop browser references own current-week rail alignment."
  );
  const today = "2026-08-02";
  await context.addCookies([
    {
      name: WEEKLY_REVIEW_MOCK_COOKIE_NAME,
      value: "2026-07-27",
      url: APP_URL
    }
  ]);
  await page.goto(`${APP_URL}/planner?start=${today}`);
  await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();

  await expect.poll(() => plannerGroupInset(page, "backlog:2026-07-27")).toBeGreaterThanOrEqual(10);
  await expect.poll(() => plannerGroupInset(page, "backlog:2026-07-27")).toBeLessThanOrEqual(14);

  const backlogTask = plannerTask(page, "demo-week", "backlog:2026-07-27");
  await page.getByRole("button", { name: "Show Backlog for week of July 27, 2026" }).click();
  await backlogTask.getByRole("button", { name: "Complete: Outline next week" }).click();
  // A completed Backlog task moves into that week's collapsed Completed group.
  await expect(plannerCompletedDisclosure(page, "backlog:2026-07-27", 1)).toHaveAttribute(
    "aria-expanded",
    "false"
  );
  await expect(backlogTask).toHaveCount(0);

  await page.goto(`${APP_URL}/planner?start=${today}`);
  await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();
  await expect.poll(() => plannerGroupInset(page, today)).toBeGreaterThanOrEqual(10);
  await expect.poll(() => plannerGroupInset(page, today)).toBeLessThanOrEqual(14);
  await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
  await expect.poll(() => plannerGroupInset(page, "2026-07-27")).toBeLessThan(-200);

  const assertTodayAligned = async () => {
    await expect.poll(() => plannerGroupInset(page, today)).toBeGreaterThanOrEqual(10);
    await expect.poll(() => plannerGroupInset(page, today)).toBeLessThanOrEqual(14);
  };

  await page.getByRole("button", { name: "Hide Braindump" }).click();
  await assertTodayAligned();
  await page.getByRole("button", { name: "Show Braindump" }).click();
  await assertTodayAligned();

  const sidebar = page.getByRole("complementary", { name: "Planner quick links" });
  await sidebar.hover();
  const dismissQuickLinks = sidebar.getByRole("button", { name: "Dismiss quick links" });
  await dismissQuickLinks.hover();
  await dismissQuickLinks.click();
  await expect(sidebar).toHaveCount(0);
  await assertTodayAligned();
});

test("returns to Today first when the current Backlog has only completed tasks", async ({
  page
}) => {
  test.skip(isCompactLayout(page), "Desktop Today recovery owns the continuous rail alignment.");
  await gotoPlanner(page);

  const backlogTask = plannerTask(page, "demo-week", "backlog:2026-07-27");
  await backlogTask.getByRole("button", { name: "Complete: Outline next week" }).click();
  await expect(plannerCompletedDisclosure(page, "backlog:2026-07-27", 1)).toHaveAttribute(
    "aria-expanded",
    "false"
  );
  await expect(backlogTask).toHaveCount(0);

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

  await expect(
    page.getByRole("button", { name: "Plan Monday, July 27, 2026", exact: true })
  ).toBeFocused();
  await page.getByRole("button", { name: "Return to Today", exact: true }).click();
  await expect.poll(() => plannerGroupInset(page, "backlog:2026-07-27")).toBeGreaterThanOrEqual(10);
  await expect.poll(() => plannerGroupInset(page, "backlog:2026-07-27")).toBeLessThanOrEqual(14);
  await page.getByRole("button", { name: "Go to next week" }).click();
  const followingWeekVirtualItem = page.locator('[data-planner-virtual-item="backlog:2026-08-03"]');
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
  await expect.poll(() => plannerGroupInset(page, "backlog:2026-07-27")).toBeGreaterThanOrEqual(-1);
  await expect.poll(() => plannerGroupInset(page, "backlog:2026-07-27")).toBeLessThanOrEqual(2);
  await expect
    .poll(
      async () =>
        (await plannerGroupInset(page, "2026-07-27")) -
        (await plannerGroupInset(page, "backlog:2026-07-27"))
    )
    .toBeGreaterThan(70);
  await expect(
    page.getByRole("button", { name: "Show Backlog for week of July 27, 2026" })
  ).toHaveAttribute("aria-expanded", "false");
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

  // Panning back can cross the recycling boundary, which rewrites scrollLeft, so
  // the return pan is measured by the leading visible day instead.
  const leadingDate = () =>
    scroller.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      return (
        Array.from(element.querySelectorAll<HTMLElement>("[data-task-group]")).find((group) => {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(group.dataset.taskGroup ?? "")) return false;
          const groupBounds = group.getBoundingClientRect();
          return groupBounds.left >= bounds.left - 1 && groupBounds.left < bounds.right - 1;
        })?.dataset.taskGroup ?? null
      );
    });
  const leadingAfterPan = await leadingDate();
  expect(leadingAfterPan).not.toBeNull();
  const returnStart = await emptyDesktopPlannerPoint(page);
  await page.mouse.move(returnStart.x, returnStart.y);
  await page.mouse.down();
  await page.mouse.move(returnStart.x + 12, returnStart.y, { steps: 2 });
  await expect(scroller).toHaveAttribute("data-planner-panning", "true");
  await page.mouse.move(returnStart.x + 240, returnStart.y, { steps: 8 });
  await expect.poll(leadingDate).not.toBe(leadingAfterPan);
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
    await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();
    // A reload restores the visible week, so anchor on Today before advancing.
    const returnToToday = page.getByRole("button", { name: "Return to Today" });
    if (await returnToToday.isVisible()) await returnToToday.click();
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
  if (!isCompactLayout(page)) {
    // The continuous rail keeps an unopened Backlog collapsed into its group.
    await expect(
      page.getByRole("group", { name: "Backlog for week of August 3, 2026" })
    ).toBeVisible();
  }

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

test("provides one-day mobile navigation below the desktop breakpoint", async ({
  page
}, testInfo) => {
  test.skip(!isCompactLayout(page), "Compact-layout behavior is below 768 CSS pixels.");
  await gotoPlanner(page);
  await expect(page.getByRole("complementary", { name: "Planner quick links" })).toHaveCount(0);

  const viewsTrigger = page.getByRole("button", { name: "Open Planner views" });
  await expect(viewsTrigger).toBeVisible();
  await expect(viewsTrigger).toHaveCSS("border-top-width", "0px");
  const nextRange = page.getByRole("button", { name: "Go to next week" });
  const [nextRangeBox, viewsTriggerBox] = await Promise.all([
    nextRange.boundingBox(),
    viewsTrigger.boundingBox()
  ]);
  expect(nextRangeBox).not.toBeNull();
  expect(viewsTriggerBox).not.toBeNull();
  expect(viewsTriggerBox!.x - (nextRangeBox!.x + nextRangeBox!.width)).toBeLessThanOrEqual(24);

  const mobileTask = plannerTask(page, "demo-focus", "2026-07-27");
  await expect(mobileTask.getByText("Complete", { exact: true })).toHaveCount(0);
  await expect(mobileTask.getByText("Planning", { exact: true })).toBeHidden();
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

  await openSettledMobileViews(page);
  const viewsDrawer = page.getByRole("dialog", { name: "Views" });
  await expect(viewsDrawer).toBeVisible();
  await expect(page.locator('[data-slot="drawer-swipe-handle"]')).toBeVisible();
  await expectNoAxeViolations(page, "#planner-mobile-quick-links");
  await expect(viewsDrawer.getByRole("button", { name: "Important" })).toBeVisible();
  await viewsDrawer.getByRole("button", { name: "Important" }).click();
  await expect(viewsDrawer).toBeHidden();
  await expect(viewsTrigger).toBeFocused();
  await expect(page.locator("[data-planner-mobile-active-view]")).toContainText("Important");
  await expect(plannerTask(page, "demo-focus", "2026-07-27")).toBeVisible();
  await expect(plannerTask(page, "demo-review", "2026-07-27")).toHaveCount(0);
  await expect(
    plannerTask(page, "demo-focus", "2026-07-27").locator("[data-task-card-insertion]").first()
  ).toHaveAttribute("data-task-card-insertion-enabled", "true");
  await expect(
    plannerComposer(page, "2026-07-27").getByRole("button", {
      name: "Priority: High priority"
    })
  ).toBeVisible();

  await page
    .getByRole("navigation", { name: "Choose a planning list" })
    .getByRole("button", { name: "Tuesday, July 28, 2026" })
    .click();
  await expect(plannerTask(page, "demo-book", "2026-07-28")).toHaveCount(0);
  await openSettledMobileViews(page);
  await page.getByRole("dialog", { name: "Views" }).getByRole("button", { name: "Today" }).click();
  await expect(viewsDrawer).toHaveCount(0);
  await expect(viewsTrigger).toBeFocused();
  await expect(page.locator('[data-task-group="2026-07-27"]')).toBeVisible();
  await expect(page.locator('[data-task-group="2026-07-28"]')).toBeHidden();

  await openSettledMobileViews(page);
  await page.getByRole("dialog", { name: "Views" }).getByRole("button", { name: "Manage" }).click();
  const manageDrawer = page.getByRole("dialog", { name: "Manage quick links" });
  await expect(manageDrawer.getByRole("button", { name: "Move Today" })).toBeVisible();
  await expect(manageDrawer.locator("ol")).toHaveAttribute("data-base-ui-swipe-ignore", "true");
  await manageDrawer.getByRole("button", { name: "Show options for Today" }).click();
  await expect(
    manageDrawer.getByRole("checkbox", { name: /Display empty days on desktop/ })
  ).toBeVisible();
  await expect(manageDrawer.getByText("Mobile always shows one selected day.")).toBeVisible();
  await expect(manageDrawer.getByRole("button", { name: "Add quick link" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(manageDrawer).toBeHidden();
  await expect(viewsTrigger).toBeFocused();

  await braindumpItem.click();
  await expect(page.getByRole("complementary", { name: "Braindump" })).toBeVisible();
  await expect(braindumpItem).toHaveAttribute("aria-current", "page");
  await expect(braindumpItem).toHaveClass(/bg-accent/);
  await expect(viewsTrigger).toBeVisible();
  await expect(page.locator("[data-planner-mobile-active-view]")).toContainText("Today");

  await openSettledMobileViews(page);
  await page
    .getByRole("dialog", { name: "Views" })
    .getByRole("button", { name: "Planning" })
    .click();
  const braindumpComposer = plannerComposer(page, "braindump");
  await expect(
    braindumpComposer.getByRole("combobox", { name: "List for new task: Planning" })
  ).toBeVisible();
  await braindumpComposer
    .getByRole("textbox", { name: "Add task to Braindump" })
    .fill("Filtered mobile capture");
  await braindumpComposer.getByRole("button", { name: "Add task to Braindump" }).click();
  const filteredCapture = page
    .locator("[data-task-id]")
    .filter({ hasText: "Filtered mobile capture" });
  await expect(filteredCapture).toBeVisible();
  await expect(
    filteredCapture.getByRole("combobox", {
      name: "List for Filtered mobile capture: Planning"
    })
  ).toBeVisible();

  await openSettledMobileViews(page);
  const swipeDrawer = page.getByRole("dialog", { name: "Views" });
  const swipeHandle = page.locator('[data-slot="drawer-swipe-handle"]');
  await expect(swipeHandle).toBeVisible();
  await expect(swipeDrawer).toHaveAttribute("data-swipe-direction", "down");
  await page.keyboard.press("Escape");
  await expect(swipeDrawer).toBeHidden();
  await expect(viewsTrigger).toBeFocused();

  await plannerItem.click();
  await expect(page.getByRole("region", { name: "Weekly planner" })).toBeVisible();
  await expect(plannerItem).toHaveAttribute("aria-current", "page");
  await expect(plannerItem).toHaveClass(/bg-accent/);

  testInfo.annotations.push({
    type: "viewport",
    description: `${page.viewportSize()?.width}x${page.viewportSize()?.height}`
  });
});
