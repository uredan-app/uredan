import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";

import { WEEKLY_REVIEW_MOCK_COOKIE_NAME } from "../src/lib/weekly-review";

const APP_PORT = process.env.UREDAN_E2E_APP_PORT ?? "3000";
const WEB_PORT = process.env.UREDAN_E2E_WEB_PORT ?? "3001";

export const APP_URL = `http://localhost:${APP_PORT}`;
export const WEB_URL = `http://localhost:${WEB_PORT}`;
export const WEB_METADATA_URL = process.env.UREDAN_E2E_WEB_METADATA_URL ?? "http://localhost:3001";
export const PLANNER_PATH = "/planner?start=2026-07-27";

const interactionProjects = new Set([
  "chromium-mobile-375",
  "webkit-mobile-375",
  "chromium-desktop-1280",
  "webkit-desktop-1280"
]);

const qualityReferenceProjects = new Set([
  "chromium-mobile-375",
  "webkit-mobile-375",
  "chromium-desktop-1280",
  "webkit-desktop-1280"
]);

export function runsInteractionChecks(testInfo: TestInfo): boolean {
  return interactionProjects.has(testInfo.project.name);
}

export function runsQualityReferenceChecks(testInfo: TestInfo): boolean {
  return qualityReferenceProjects.has(testInfo.project.name);
}

export function isCompactLayout(page: Page): boolean {
  return (page.viewportSize()?.width ?? 0) < 768;
}

export async function installSoundFeedbackProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    type ProbeWindow = Window &
      typeof globalThis & {
        __uredanTaskCompletionOscillatorCount: number;
        webkitAudioContext?: typeof AudioContext;
      };
    const audioWindow = window as ProbeWindow;
    audioWindow.__uredanTaskCompletionOscillatorCount = 0;
    const Context = audioWindow.AudioContext ?? audioWindow.webkitAudioContext;
    if (!Context) return;
    const createOscillator = Context.prototype.createOscillator;
    Object.defineProperty(Context.prototype, "createOscillator", {
      configurable: true,
      value(this: AudioContext) {
        audioWindow.__uredanTaskCompletionOscillatorCount += 1;
        return createOscillator.call(this);
      }
    });
  });
}

export async function soundFeedbackOscillatorCount(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (window as Window & { __uredanTaskCompletionOscillatorCount?: number })
        .__uredanTaskCompletionOscillatorCount ?? 0
  );
}

export function plannerTask(page: Page, taskId: string, group?: string): Locator {
  const scope = group ? page.locator(`[data-task-group="${group}"]`) : page;
  return scope.locator(`[data-task-id="${taskId}"]:not([aria-hidden="true"])`);
}

export function plannerCompletedDisclosure(page: Page, group: string, count: number): Locator {
  return page.locator(`[data-task-group="${group}"]`).getByRole("button", {
    name: `Completed, ${count}`
  });
}

export async function expandPlannerCompletedSection(
  page: Page,
  group: string,
  count: number
): Promise<Locator> {
  const disclosure = plannerCompletedDisclosure(page, group, count);
  if ((await disclosure.getAttribute("aria-expanded")) !== "true") {
    await disclosure.click();
  }
  await expect(disclosure).toHaveAttribute("aria-expanded", "true");
  return disclosure;
}

/**
 * A task card keeps an unset property control collapsed until the card is
 * hovered, so it is absent from the accessibility tree and unreachable by role.
 * Revealing the card first lets a test address those controls directly instead
 * of depending on where an earlier step happened to leave the pointer.
 */
export async function revealPlannerTaskControls(task: Locator): Promise<Locator> {
  await task.hover();
  const actionRow = task.locator('[data-slot="task-card-action-row"]').first();
  await expect(actionRow).toBeVisible();
  return actionRow;
}

export function plannerTaskDetails(
  page: Page,
  taskId: string,
  title: string,
  group?: string
): Locator {
  return plannerTask(page, taskId, group).getByRole("button", {
    name: `View details for ${title}`,
    exact: true
  });
}

export function plannerTaskDate(
  page: Page,
  taskId: string,
  title: string,
  group?: string
): Locator {
  return isCompactLayout(page)
    ? plannerTask(page, taskId, group).getByRole("button", {
        name: `More actions for ${title}`,
        exact: true
      })
    : plannerTaskInspector(page).getByRole("button", { name: /^Change task date/ });
}

export async function openPlannerTaskPlanning(
  page: Page,
  taskId: string,
  title: string,
  group?: string
): Promise<void> {
  if (!isCompactLayout(page)) {
    await plannerTaskDetails(page, taskId, title, group).click();
    await expect(plannerTaskInspector(page)).toBeVisible();
    await plannerTaskDate(page, taskId, title, group).click();
    return;
  }
  await plannerTaskDate(page, taskId, title, group).click();
  await page
    .getByRole("menu", { name: `Actions for ${title}` })
    .getByRole("menuitem", { name: "Plan", exact: true })
    .click();
}

export function plannerComposer(page: Page, destinationId: string): Locator {
  return page.locator(`[data-slot="task-composer"]:has([data-task-composer="${destinationId}"])`);
}

export function plannerTaskDayPicker(page: Page): Locator {
  return isCompactLayout(page)
    ? page.getByRole("menu", { name: "Set planned date" })
    : page.getByRole("dialog", { name: /^(Move task|Plan task)$/ });
}

export function plannerTaskDayOption(page: Page, name: string | RegExp): Locator {
  return plannerTaskDayPicker(page).getByRole(isCompactLayout(page) ? "menuitem" : "button", {
    name
  });
}

/**
 * A mobile Planner day button. Its accessible name is the full date, then the day's visible
 * label, such as "Monday, July 27, 2026: Today Jul 27 1h 10m".
 */
export function mobileDayButton(scope: Page | Locator, date: string): Locator {
  const escaped = date.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return scope.getByRole("button", { name: new RegExp(`^${escaped}: `) });
}

export function plannerTaskInspector(page: Page): Locator {
  return page.locator("[data-task-inspector]");
}

export function plannerDragStatus(page: Page): Locator {
  return page.locator('p[role="status"][aria-live="assertive"]');
}

export function plannerActionStatus(page: Page): Locator {
  return page.locator("[data-planner-action-announcement]");
}

export function appNotification(page: Page, text?: string | RegExp): Locator {
  const notifications = page.locator("[data-sonner-toast]");
  return text ? notifications.filter({ hasText: text }) : notifications;
}

export async function gotoPlanner(
  page: Page,
  options: { failMutations?: boolean; readOnly?: boolean } = {}
): Promise<void> {
  const search = new URLSearchParams({ start: "2026-07-27" });
  if (options.readOnly) search.set("readOnly", "1");
  if (options.failMutations) search.set("failMutations", "1");
  await page.context().addCookies([
    {
      name: WEEKLY_REVIEW_MOCK_COOKIE_NAME,
      value: "2026-07-27",
      url: APP_URL
    }
  ]);
  await page.goto(`${APP_URL}/planner?${search}`);
  await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();
  await expect(
    plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you")
  ).toBeVisible();
}

export async function gotoWebsite(page: Page): Promise<void> {
  const response = await page.goto(WEB_URL, { waitUntil: "domcontentloaded" });
  expect(response?.ok(), `Website readiness request failed with ${response?.status()}.`).toBe(true);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Make today fit. Keep everything else close."
    })
  ).toBeVisible();
}

export async function openBraindumpOnCompactLayout(page: Page): Promise<void> {
  if (isCompactLayout(page)) {
    await page
      .getByRole("navigation", { name: "Mobile navigation" })
      .getByRole("button", { name: "Braindump" })
      .click();
  }
  await expect(page.getByRole("complementary", { name: "Braindump" })).toBeVisible();
}

export async function expectNoDocumentOverflow(page: Page): Promise<void> {
  await page.evaluate(async () => document.fonts.ready);
  const measurements = await page.evaluate(() => {
    const root = document.documentElement;
    const body = document.body;
    return {
      viewportWidth: root.clientWidth,
      documentWidth: Math.max(root.scrollWidth, body.scrollWidth)
    };
  });

  expect(
    measurements.documentWidth,
    `Document width ${measurements.documentWidth}px exceeded the ${measurements.viewportWidth}px layout viewport.`
  ).toBeLessThanOrEqual(measurements.viewportWidth + 1);
}

export async function expectNoDocumentVerticalOverflow(page: Page): Promise<void> {
  await page.evaluate(async () => document.fonts.ready);
  const measurements = await page.evaluate(() => {
    const root = document.documentElement;
    const body = document.body;
    return {
      viewportHeight: root.clientHeight,
      documentHeight: Math.max(root.scrollHeight, body.scrollHeight)
    };
  });

  expect(
    measurements.documentHeight,
    `Document height ${measurements.documentHeight}px exceeded the ${measurements.viewportHeight}px layout viewport.`
  ).toBeLessThanOrEqual(measurements.viewportHeight + 1);
}

export async function expectReducedTransition(locator: Locator): Promise<void> {
  const motion = await locator.evaluate((element) => {
    const style = getComputedStyle(element);
    const animationNames = style.animationName.split(",").map((value) => value.trim());
    const animationDurations = style.animationDuration
      .split(",")
      .map((value) => Number.parseFloat(value));
    const transitionProperties = style.transitionProperty.split(",").map((value) => value.trim());
    const transitionDurations = style.transitionDuration
      .split(",")
      .map((value) => Number.parseFloat(value));

    return {
      animationNames,
      animationDurations,
      transitionProperties,
      transitionDurations,
      hasActiveAnimation:
        animationNames.some((name) => name !== "none") &&
        animationDurations.some((duration) => duration > 0),
      hasActiveTransition:
        transitionProperties.some((property) => property !== "none") &&
        transitionDurations.some((duration) => duration > 0)
    };
  });

  expect(motion, JSON.stringify(motion, null, 2)).toMatchObject({
    hasActiveAnimation: false,
    hasActiveTransition: false
  });
}

export async function expectNoAxeViolations(page: Page, include?: string): Promise<void> {
  // A partially faded Select can still be in the accessibility tree. Scan its
  // settled open state or wait for its closing state to detach, preserving all
  // rules instead of treating transient opacity as a contrast failure.
  await expect(page.locator('[data-slot="select-content"][data-ending-style]')).toHaveCount(0);
  await expect(page.locator('[data-slot="select-content"][data-starting-style]')).toHaveCount(0);
  for (const popup of await page.locator('[data-slot="select-content"]').all()) {
    await expect(popup).toHaveCSS("opacity", "1");
  }
  await page.evaluate(async () => {
    const animations = Array.from(
      document.querySelectorAll('[data-slot="select-content"]')
    ).flatMap((element) => element.getAnimations({ subtree: true }));
    await Promise.all(animations.map((animation) => animation.finished.catch(() => undefined)));
  });
  // Base UI's Safari focus sentinels are intentionally keyboard-only implementation
  // details. WebKit exposes their role while the other engines omit them, so keep
  // axe focused on the user-operable surface rather than those focus-loop guards.
  let scan = new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .exclude("[data-base-ui-focus-guard]");
  if (include) scan = scan.include(include);

  const { violations } = await scan.analyze();
  const summary = violations.map(({ id, impact, help, nodes }) => ({
    id,
    impact,
    help,
    targets: nodes.map(({ target }) => target)
  }));

  expect(summary, JSON.stringify(summary, null, 2)).toEqual([]);
}
