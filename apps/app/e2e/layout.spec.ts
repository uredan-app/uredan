import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
  type Request
} from "@playwright/test";

import {
  APP_URL,
  PLANNER_PATH,
  WEB_URL,
  expectNoDocumentOverflow,
  expectNoDocumentVerticalOverflow,
  gotoPlanner,
  gotoWebsite,
  isCompactLayout,
  openPlannerTaskPlanning,
  plannerTaskDayPicker,
  plannerTaskDetails,
  plannerTaskInspector,
  plannerComposer,
  runsQualityReferenceChecks
} from "./helpers";
import { WEEKLY_REVIEW_MOCK_COOKIE_NAME } from "../src/lib/weekly-review";

const MOCK_USER_ID = "uredan-local-user";
const MOCK_USER_EMAIL = "hello@uredan.local";
const OFFLINE_CREATED_TASK_TITLE = "Survives a cold offline reload";

function logoPhaseForTimeZone(timeZone: string, at = new Date()) {
  const hourPart = new Intl.DateTimeFormat("en-US", {
    hour: "2-digit",
    hourCycle: "h23",
    timeZone
  })
    .formatToParts(at)
    .find((part) => part.type === "hour");
  const hour = Number.parseInt(hourPart?.value ?? "0", 10);
  if (hour >= 5 && hour < 9) return "dawn";
  if (hour >= 9 && hour < 17) return "day";
  if (hour >= 17 && hour < 21) return "sunset";
  return "night";
}

async function expectTranslucentSurface(locator: Locator) {
  const surface = await locator.evaluate((element) => {
    const styles = getComputedStyle(element);
    return {
      backgroundColor: styles.backgroundColor,
      backdropFilter: styles.backdropFilter
    };
  });
  const alpha = surface.backgroundColor.match(/(?:,|\/)\s*([\d.]+)\s*\)$/)?.[1];

  expect(
    alpha,
    `Expected a translucent background, received ${surface.backgroundColor}`
  ).toBeDefined();
  expect(Number.parseFloat(alpha!)).toBeLessThan(1);

  return surface;
}

async function expectTranslucentBackdrop(locator: Locator) {
  const surface = await expectTranslucentSurface(locator);
  expect(surface.backdropFilter).toContain("blur(");
}

async function expectAlphaIdentityOverlay(identity: Locator) {
  await expect(identity).toBeVisible();
  const interactiveIdentity = identity.locator(":scope > :not([data-alpha-identity-flag]):visible");
  const explicitAnchor = identity.locator("[data-alpha-identity-anchor]:visible");
  const visualIdentity =
    (await explicitAnchor.count()) > 0 ? explicitAnchor.first() : interactiveIdentity;
  const flag = identity.locator(":scope > [data-alpha-identity-flag]");
  await expect(interactiveIdentity).toBeVisible();
  await expect(visualIdentity).toBeVisible();
  await expect(flag).toBeVisible();
  await expect(flag).toHaveCSS("pointer-events", "none");

  const [wrapperBox, interactiveBox, identityBox, flagBox] = await Promise.all([
    identity.boundingBox(),
    interactiveIdentity.boundingBox(),
    visualIdentity.boundingBox(),
    flag.boundingBox()
  ]);
  expect(wrapperBox).not.toBeNull();
  expect(interactiveBox).not.toBeNull();
  expect(identityBox).not.toBeNull();
  expect(flagBox).not.toBeNull();
  expect(Math.abs(wrapperBox!.width - interactiveBox!.width)).toBeLessThanOrEqual(1);
  expect(flagBox!.x).toBeLessThan(identityBox!.x + identityBox!.width);
  expect(flagBox!.x + flagBox!.width).toBeGreaterThan(identityBox!.x + identityBox!.width);
  expect(flagBox!.y).toBeLessThan(identityBox!.y);
  expect(flagBox!.y + flagBox!.height).toBeGreaterThan(identityBox!.y);
}

test("advertises rich clipboard attachment paste in planner composers", async ({ page }) => {
  await gotoPlanner(page);

  const dayInput = plannerComposer(page, "2026-07-27").getByRole("textbox", {
    name: "Add task to Monday, July 27, 2026"
  });
  await expect(dayInput).toHaveAttribute("contenteditable", "true");
  await expect(dayInput).toHaveJSProperty("isContentEditable", true);

  if (isCompactLayout(page)) {
    await page
      .getByRole("navigation", { name: "Mobile navigation" })
      .getByRole("button", { name: "Braindump" })
      .click();
  }

  const braindumpInput = plannerComposer(page, "braindump").getByRole("textbox", {
    name: "Add task to Braindump"
  });
  await expect(braindumpInput).toHaveAttribute("contenteditable", "true");
  await expect(braindumpInput).toHaveJSProperty("isContentEditable", true);
});

test("planner contains mobile overflow and uses full-page desktop scrolling", async ({
  page
}, testInfo) => {
  await gotoPlanner(page);
  await expect(page.getByRole("complementary", { name: "Alpha notice" })).toContainText(
    "Access is free with no time limit."
  );
  const authenticatedHeader = page.locator("header").first();
  await expectTranslucentBackdrop(authenticatedHeader);
  await expect(authenticatedHeader.locator(":scope > div")).toHaveCSS("height", "48px");

  if (isCompactLayout(page)) {
    await expectNoDocumentVerticalOverflow(page);
    const mobileNavigation = page.getByRole("navigation", { name: "Mobile navigation" });
    await expect(mobileNavigation).toBeVisible();
    await expect(mobileNavigation.getByRole("button", { name: "Braindump" })).not.toHaveText(/\d/);
    await mobileNavigation.getByRole("button", { name: "Braindump" }).click();
    const braindump = page.getByRole("complementary", { name: "Braindump" });
    await expect(braindump).toBeVisible();
    await expect(braindump).toHaveCSS("border-top-width", "0px");
    await expect(braindump).toHaveCSS("border-radius", "0px");
    await expect(braindump).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expectNoDocumentVerticalOverflow(page);

    const planningLists = page.getByRole("navigation", { name: "Choose a planning list" });
    await mobileNavigation.getByRole("button", { name: "Planner" }).click();
    await expect(planningLists).toBeVisible();
    await expectTranslucentBackdrop(planningLists);
    await expectTranslucentBackdrop(mobileNavigation);
    const [planningListsBox, mobileNavigationBox, mobileNavigationItemBoxes] = await Promise.all([
      planningLists.boundingBox(),
      mobileNavigation.boundingBox(),
      mobileNavigation.locator(":scope > *").evaluateAll((items) =>
        items.map((item) => {
          const bounds = item.getBoundingClientRect();
          return { height: bounds.height, width: bounds.width };
        })
      )
    ]);
    expect(planningListsBox?.height).toBeCloseTo(52, 0);
    expect(mobileNavigationBox?.height).toBeCloseTo(56, 0);
    expect(mobileNavigationBox!.width).toBeLessThan(page.viewportSize()!.width - 24);
    expect(mobileNavigationItemBoxes).toHaveLength(3);
    for (const itemBox of mobileNavigationItemBoxes) {
      expect(itemBox.height).toBeGreaterThanOrEqual(48);
      expect(itemBox.width).toBeGreaterThanOrEqual(44);
    }
    await expectNoDocumentVerticalOverflow(page);
  } else {
    const braindump = page.getByRole("complementary", { name: "Braindump" });
    const weeklyPlanner = page.getByRole("region", { name: "Weekly planner" });
    await expect(braindump).toBeVisible();
    await expect(weeklyPlanner).toBeVisible();

    const braindumpBox = await braindump.boundingBox();
    const weeklyPlannerBox = await weeklyPlanner.boundingBox();
    expect(braindumpBox).not.toBeNull();
    expect(weeklyPlannerBox).not.toBeNull();
    expect(braindumpBox!.x).toBeLessThan(weeklyPlannerBox!.x);
    const braindumpSurface = await expectTranslucentSurface(braindump);
    expect(braindumpSurface.backdropFilter).toBe("none");
    const ambientMask = braindump.locator("..");
    await expect(ambientMask).toHaveAttribute("data-planner-ambient-mask", "true");
    const maskSurface = await ambientMask.evaluate((element) => {
      const styles = getComputedStyle(element, "::before");
      return {
        backgroundAttachment: styles.backgroundAttachment,
        backgroundColor: styles.backgroundColor,
        backgroundImage: styles.backgroundImage,
        filter: styles.filter
      };
    });
    const canvasSurface = await page.locator(".uredan-app-canvas").evaluate((element) => {
      const styles = getComputedStyle(element);
      return {
        backgroundColor: styles.backgroundColor,
        backgroundImage: styles.backgroundImage
      };
    });
    expect(maskSurface.backgroundAttachment).toBe("fixed");
    expect(maskSurface.backgroundColor).toBe(canvasSurface.backgroundColor);
    expect(maskSurface.backgroundImage).toBe(canvasSurface.backgroundImage);
    expect(maskSurface.filter).toContain("blur(");

    const plannerScroller = page.locator("[data-planner-scroll-container]");
    const overflow = await plannerScroller.evaluate((element) => {
      return {
        viewportWidth: element.clientWidth,
        contentWidth: element.scrollWidth
      };
    });
    expect(overflow.contentWidth).toBeGreaterThan(overflow.viewportWidth);

    const weeklyScroller = weeklyPlanner.locator(":scope > div");
    await expect(weeklyScroller).toHaveCSS("overflow-x", "visible");
  }
  await expectNoDocumentOverflow(page);

  testInfo.annotations.push({
    type: "viewport",
    description: String(testInfo.project.metadata.viewport)
  });
});

test("dismisses alpha notices per origin without an app logo flag", async ({ page }, testInfo) => {
  test.skip(
    ![
      "chromium-mobile-375",
      "chromium-desktop-1280",
      "webkit-mobile-375",
      "webkit-desktop-1280"
    ].includes(testInfo.project.name),
    "One mobile and desktop reference per engine covers persistence, focus, and responsive layout."
  );

  await gotoPlanner(page);
  const appIdentity = page.locator("[data-alpha-notice-focus-target]:visible");
  await expect(appIdentity.getByRole("img", { name: "Uredan" })).toBeVisible();
  await expect(appIdentity.locator('[data-slot="alpha-flag"]')).toHaveCount(0);

  const appNotice = page.getByRole("complementary", { name: "Alpha notice" });
  const appDismiss = appNotice.getByRole("button", { name: "Dismiss alpha notice" });
  await appDismiss.focus();
  await page.keyboard.press("Enter");
  await expect(appNotice).toHaveCount(0);
  await expect(appIdentity).toBeFocused();
  await expect(page.locator("html")).toHaveAttribute("data-alpha-notice-dismissed", "true");

  await page.reload();
  await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Alpha notice" })).toHaveCount(0);
  await expect(appIdentity.locator('[data-slot="alpha-flag"]')).toHaveCount(0);

  if (isCompactLayout(page)) {
    await expectNoDocumentVerticalOverflow(page);
  } else {
    const plannerBottomGap = await page
      .locator("[data-planner-scroll-container]:visible")
      .evaluate((element) => window.innerHeight - element.getBoundingClientRect().bottom);
    expect(plannerBottomGap).toBeGreaterThanOrEqual(-1);
    expect(plannerBottomGap).toBeLessThanOrEqual(20);
  }

  await page.goto(`${APP_URL}/tasks/today`);
  await expect(page.locator('[data-tasks-ready="true"]:visible')).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Alpha notice" })).toHaveCount(0);
  await expect(page.getByRole("banner").getByRole("img", { name: "Uredan" })).toBeVisible();
  await expect(page.locator('[data-tasks-shell] [data-slot="alpha-flag"]')).toHaveCount(0);

  await page.goto(`${APP_URL}/settings/profile`);
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Alpha notice" })).toHaveCount(0);
  await expect(
    page.locator('[data-authenticated-product-shell] [data-slot="alpha-flag"]')
  ).toHaveCount(0);

  await page.goto(`${APP_URL}/sign-in?returnTo=%2Fplanner`);
  await expect(page.getByRole("heading", { name: "Make space for now." })).toBeVisible();
  await expect(page.getByRole("link", { name: "Uredan home" })).toBeVisible();
  await expect(page.locator('[data-slot="alpha-flag"]')).toHaveCount(0);

  await gotoWebsite(page);
  const websiteNotice = page.getByRole("complementary", { name: "Alpha notice" });
  const websiteIdentity = page.locator(".brand-identity");
  await expect(websiteNotice).toBeVisible();
  await expect(websiteIdentity.locator('[data-slot="alpha-flag"]')).toBeVisible();
  await expectAlphaIdentityOverlay(websiteIdentity.locator('[data-slot="alpha-identity"]'));

  const websiteDismiss = websiteNotice.getByRole("button", { name: "Dismiss alpha notice" });
  await websiteDismiss.focus();
  await page.keyboard.press("Enter");
  await expect(websiteNotice).toHaveCount(0);
  await expect(page.locator("#alpha-notice-focus-target")).toBeFocused();

  await page.reload();
  await expect(page.getByRole("complementary", { name: "Alpha notice" })).toHaveCount(0);
  await expect(websiteIdentity.locator('[data-slot="alpha-flag"]')).toBeVisible();
  await expectNoDocumentOverflow(page);
});

test("centers desktop week navigation and keeps planner controls compact", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers stable header alignment and component density."
  );
  await gotoPlanner(page);

  const weekControl = page.getByRole("button", { name: "Return to Today", exact: true });
  const weekControlBox = await weekControl.boundingBox();
  const viewport = page.viewportSize();
  expect(weekControlBox).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(weekControlBox!.x + weekControlBox!.width / 2).toBeCloseTo(viewport!.width / 2, 0);
  expect(weekControlBox!.width).toBeCloseTo(32, 0);
  expect(weekControlBox!.height).toBeCloseTo(32, 0);
  await expect(weekControl.locator("svg")).toHaveCount(1);
  await expect(weekControl).toHaveText("");

  const primaryNavigation = page.getByRole("navigation", { name: "Primary navigation" });
  const header = page.getByRole("banner");
  const identityLink = header.getByRole("link", { name: "Uredan" });
  await expect(identityLink.getByRole("img", { name: "Uredan" })).toBeVisible();
  expect((await header.innerText()).toLowerCase()).not.toContain("uredan");
  const plannerLink = primaryNavigation.getByRole("link", { name: "Planner" });
  const tasksLink = primaryNavigation.getByRole("link", { name: "Tasks" });
  await expect(plannerLink.locator("svg")).toHaveCount(1);
  await expect(tasksLink.locator("svg")).toHaveCount(1);
  const braindumpToggle = header.getByRole("button", { name: "Hide Braindump" });
  const toggleIcon = braindumpToggle.locator("[data-braindump-toggle-icon]");
  const [
    identityBox,
    toggleBox,
    plannerLinkBox,
    tasksLinkBox,
    navigationBox,
    toggleIconBox,
    toggleGlyphBox
  ] = await Promise.all([
    identityLink.boundingBox(),
    braindumpToggle.boundingBox(),
    plannerLink.boundingBox(),
    tasksLink.boundingBox(),
    primaryNavigation.boundingBox(),
    toggleIcon.boundingBox(),
    toggleIcon.locator("svg").boundingBox()
  ]);
  expect(identityBox).not.toBeNull();
  expect(toggleBox).not.toBeNull();
  expect(plannerLinkBox).not.toBeNull();
  expect(tasksLinkBox).not.toBeNull();
  expect(navigationBox).not.toBeNull();
  expect(toggleIconBox).not.toBeNull();
  expect(toggleGlyphBox).not.toBeNull();
  expect(toggleBox!.x).toBeGreaterThanOrEqual(identityBox!.x + identityBox!.width);
  for (const box of [toggleBox, plannerLinkBox, tasksLinkBox]) {
    expect(box!.height).toBeCloseTo(32, 0);
  }
  expect(plannerLinkBox!.x - (toggleBox!.x + toggleBox!.width)).toBeCloseTo(4, 0);
  expect(tasksLinkBox!.x - (plannerLinkBox!.x + plannerLinkBox!.width)).toBeCloseTo(4, 0);
  expect(toggleIconBox!.width).toBe(32);
  expect(toggleIconBox!.height).toBe(32);
  expect(toggleGlyphBox!.width).toBe(16);
  expect(toggleGlyphBox!.height).toBe(16);
  await expect(toggleIcon).toHaveCSS("border-top-width", "0px");
  await expect(braindumpToggle.locator("[data-braindump-toggle-count]")).toHaveCount(0);
  const navigationColors = await Promise.all(
    [braindumpToggle, plannerLink, tasksLink].map((control) =>
      control.evaluate((element) => getComputedStyle(element).color)
    )
  );
  expect(new Set(navigationColors).size).toBe(1);

  const braindumpPanel = page.getByRole("complementary", { name: "Braindump" });
  await expect(braindumpPanel.getByRole("tab", { name: "Braindump" })).toBeVisible();
  await expect(braindumpPanel.getByRole("heading", { name: "Braindump" })).toHaveCount(0);
  await expect(braindumpPanel).not.toContainText("plan them when ready");
  const composer = braindumpPanel.locator('[data-task-composer="braindump"]');
  const composerInput = composer.getByRole("textbox", { name: "Add task to Braindump" });
  await expect(composer.locator('[data-slot="task-composer-actions"]')).toHaveCount(0);
  await expect(composerInput).toHaveCSS("border-top-width", "0px");
  await expect(composerInput).toHaveCSS("height", "44px");
  await expect(composerInput).toHaveCSS("line-height", "20px");
  await expect(composerInput).toHaveCSS("padding-top", "12px");
  await expect(composerInput).toHaveCSS("padding-bottom", "12px");
  const composerHeight = await composer.evaluate(
    (element) => element.getBoundingClientRect().height
  );
  expect(composerHeight).toBeLessThan(80);

  const dayComposer = plannerComposer(page, "2026-07-27");
  await expect(dayComposer.getByRole("textbox")).toHaveAttribute("placeholder", "Add a task");
  await expect(dayComposer.getByRole("textbox")).toHaveCSS("height", "44px");
  await expect(dayComposer.getByRole("textbox")).toHaveCSS("padding-top", "12px");
  await expect(dayComposer.getByRole("textbox")).toHaveCSS("padding-bottom", "12px");

  const taskCard = page
    .getByRole("complementary", { name: "Braindump" })
    .getByRole("article")
    .first();
  await expect(taskCard).toHaveCSS("padding-top", "0px");
  const braindumpTaskList = page
    .getByRole("complementary", { name: "Braindump" })
    .locator('[data-slot="task-list"]')
    .first();
  const dayTaskList = page
    .locator('[data-task-group="2026-07-27"] [data-slot="task-list"]')
    .first();
  await expect(braindumpTaskList).toHaveCSS("row-gap", "4px");
  await expect(dayTaskList).toHaveCSS("row-gap", "4px");
});

test("keeps the unified desktop Braindump source header compact", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers stable capture-row alignment."
  );
  await gotoPlanner(page);

  const braindumpPanel = page.getByRole("complementary", { name: "Braindump" });
  const braindumpSourceHeader = braindumpPanel.locator('[data-slot="side-panel-top-navigation"]');
  const braindumpComposer = plannerComposer(page, "braindump");
  const backlogComposer = plannerComposer(page, "backlog:2026-07-27");
  await expect(braindumpComposer.getByRole("textbox")).toHaveAttribute(
    "placeholder",
    "Add a thought"
  );
  await expect(backlogComposer.getByRole("textbox")).toHaveAttribute("placeholder", "Add a task");
  await expect(braindumpPanel.locator('[data-slot="side-panel-header"]')).toHaveCount(0);
  await expect(braindumpSourceHeader.getByRole("tab", { name: "Braindump" })).toBeVisible();
  await expect(
    braindumpSourceHeader.getByRole("button", { name: "Collapse Braindump" })
  ).toBeVisible();

  const [braindumpHeaderBox, braindumpComposerBox, backlogComposerBox] = await Promise.all([
    braindumpSourceHeader.boundingBox(),
    braindumpComposer.boundingBox(),
    backlogComposer.boundingBox()
  ]);
  expect(braindumpHeaderBox).not.toBeNull();
  expect(braindumpComposerBox).not.toBeNull();
  expect(backlogComposerBox).not.toBeNull();
  expect(braindumpHeaderBox!.height).toBe(44);
  expect(Math.abs(braindumpComposerBox!.y - backlogComposerBox!.y)).toBeLessThanOrEqual(1);
  await expect(braindumpSourceHeader).toHaveCSS("border-bottom-width", "0px");
  await expect(braindumpPanel.locator("[data-slot=side-panel-content]")).toHaveCSS(
    "padding-left",
    "10px"
  );
  await expect(braindumpPanel.getByRole("region", { name: "Completed Braindump tasks" })).toHaveCSS(
    "border-top-width",
    "0px"
  );
});

test("task date and details surfaces stay within every supported viewport", async ({
  page
}, testInfo) => {
  await gotoPlanner(page);

  await openPlannerTaskPlanning(
    page,
    "demo-focus",
    "Shape the day before it shapes you",
    "2026-07-27"
  );
  if (!isCompactLayout(page)) {
    await page
      .locator("[data-planner-scroll-container]")
      .evaluate((element) => element.scrollTo({ left: 480 }));
  }
  const dayPicker = plannerTaskDayPicker(page);
  await expect(dayPicker).toBeVisible();
  const pickerBox = await dayPicker.boundingBox();
  const viewport = page.viewportSize();
  expect(pickerBox).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(pickerBox!.x).toBeGreaterThanOrEqual(-1);
  expect(pickerBox!.y).toBeGreaterThanOrEqual(-1);
  expect(pickerBox!.x + pickerBox!.width).toBeLessThanOrEqual(viewport!.width + 1);
  expect(pickerBox!.y + pickerBox!.height).toBeLessThanOrEqual(viewport!.height + 1);
  await expectNoDocumentOverflow(page);

  await page.keyboard.press("Escape");
  if (isCompactLayout(page)) await page.keyboard.press("Escape");
  const inspector = plannerTaskInspector(page);
  if (!(await inspector.isVisible())) {
    await plannerTaskDetails(
      page,
      "demo-focus",
      "Shape the day before it shapes you",
      "2026-07-27"
    ).click();
  }
  await expect(inspector).toBeVisible();
  const inspectorBox = await inspector.boundingBox();
  expect(inspectorBox).not.toBeNull();
  expect(inspectorBox!.x).toBeGreaterThanOrEqual(-1);
  expect(inspectorBox!.y).toBeGreaterThanOrEqual(-1);
  expect(inspectorBox!.x + inspectorBox!.width).toBeLessThanOrEqual(viewport!.width + 1);
  expect(inspectorBox!.y + inspectorBox!.height).toBeLessThanOrEqual(viewport!.height + 1);
  const deleteBox = await inspector.getByRole("button", { name: "Move to Trash" }).boundingBox();
  expect(deleteBox).not.toBeNull();
  expect(deleteBox!.y + deleteBox!.height).toBeLessThanOrEqual(viewport!.height + 1);
  await expectNoDocumentOverflow(page);

  if (isCompactLayout(page)) {
    await expect(page.getByRole("navigation", { name: "Mobile navigation" })).toBeHidden();
    await expect(plannerTaskInspector(page).getByRole("button", { name: "Back" })).toBeVisible();
  }

  testInfo.annotations.push({
    type: "viewport",
    description: String(testInfo.project.metadata.viewport)
  });
});

test("website contains page-level overflow at every supported viewport", async ({
  page
}, testInfo) => {
  await gotoWebsite(page);
  await expect(
    page.getByRole("complementary", { name: "Alpha notice", exact: true })
  ).toContainText("Uredan is in alpha.");
  await expect(page.locator('nav[aria-label="Primary navigation"]')).toBeAttached();
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#ffffff");
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
    "content",
    /viewport-fit=cover/
  );
  await expectNoDocumentOverflow(page);

  testInfo.annotations.push({
    type: "viewport",
    description: String(testInfo.project.metadata.viewport)
  });
});

test("keeps public numbered sequences clear of broken connector treatments", async ({
  page
}, testInfo) => {
  test.skip(
    !["chromium-mobile-375", "chromium-desktop-1280", "webkit-desktop-1280"].includes(
      testInfo.project.name
    ),
    "One mobile reference and both desktop engines cover the numbered public patterns."
  );

  await gotoWebsite(page);
  const howItWorks = page.locator("#how-it-works");
  const landingSteps = howItWorks.locator(".steps > li");
  const landingNumbers = landingSteps.locator(":scope > .step-number");
  await expect(landingSteps).toHaveCount(3);
  await expect(landingNumbers).toHaveCount(3);

  const [sectionBackground, stepTreatments, stepGeometry] = await Promise.all([
    howItWorks.evaluate((element) => getComputedStyle(element).backgroundColor),
    landingSteps.evaluateAll((items) =>
      items.map((item) => {
        const styles = getComputedStyle(item);
        const generatedAccent = getComputedStyle(item, "::after");
        const number = item.querySelector<HTMLElement>(".step-number");
        return {
          borderColor: styles.borderTopColor,
          borderWidth: styles.borderTopWidth,
          generatedAccentWidth: generatedAccent.borderTopWidth,
          numberBackground: number ? getComputedStyle(number).backgroundColor : null
        };
      })
    ),
    landingSteps.evaluateAll((items) =>
      items.map((item) => {
        const stepBox = item.getBoundingClientRect();
        const numberBox = item.querySelector(".step-number")?.getBoundingClientRect();
        return {
          stepTop: stepBox.top,
          stepX: stepBox.x,
          stepY: stepBox.y,
          numberCenterY: numberBox ? numberBox.top + numberBox.height / 2 : null
        };
      })
    )
  ]);

  expect(new Set(stepTreatments.map((step) => step.borderColor)).size).toBe(1);
  for (const [index, step] of stepTreatments.entries()) {
    expect(step.borderWidth, `Step ${index + 1} should own one quiet connector`).toBe("1px");
    expect(step.generatedAccentWidth, `Step ${index + 1} should not paint a second connector`).toBe(
      "0px"
    );
    expect(step.numberBackground, `Step ${index + 1} badge should match its section`).toBe(
      sectionBackground
    );
    expect(
      Math.abs(stepGeometry[index]!.numberCenterY! - stepGeometry[index]!.stepTop),
      `Step ${index + 1} badge should stay centered on its painted border`
    ).toBeLessThanOrEqual(1);
  }

  if (testInfo.project.name === "chromium-mobile-375") {
    expect(new Set(stepGeometry.map((step) => Math.round(step.stepX))).size).toBe(1);
    expect(stepGeometry.map((step) => step.stepY)).toEqual(
      [...stepGeometry.map((step) => step.stepY)].sort((left, right) => left - right)
    );
  } else {
    expect(stepGeometry.map((step) => step.stepX)).toEqual(
      [...stepGeometry.map((step) => step.stepX)].sort((left, right) => left - right)
    );
  }
  await expectNoDocumentOverflow(page);

  await page.goto(`${WEB_URL}/ai`);
  const aiStepCards = page.locator(".ai-steps > li");
  await expect(aiStepCards).toHaveCount(3);
  expect(
    await aiStepCards.evaluateAll((cards) =>
      cards.every((card) => {
        const cardBox = card.getBoundingClientRect();
        const numberBox = card.querySelector(":scope > span")?.getBoundingClientRect();
        return (
          numberBox !== undefined &&
          numberBox.left >= cardBox.left &&
          numberBox.right <= cardBox.right &&
          numberBox.top >= cardBox.top &&
          numberBox.bottom <= cardBox.bottom
        );
      })
    )
  ).toBe(true);
  await expectNoDocumentOverflow(page);

  await page.goto(`${WEB_URL}/compare/task-management-apps`);
  const comparisonRows = page.locator(".competitor-list-item");
  await expect(comparisonRows.first()).toBeVisible();
  if (testInfo.project.name === "chromium-mobile-375") {
    await expect(page.locator(".competitor-list-item__number").first()).toBeHidden();
  } else {
    expect(
      await comparisonRows.evaluateAll((rows) =>
        rows.every((row) => {
          const rowBox = row.getBoundingClientRect();
          const numberBox = row
            .querySelector(".competitor-list-item__number")
            ?.getBoundingClientRect();
          return numberBox !== undefined && numberBox.bottom < rowBox.bottom;
        })
      )
    ).toBe(true);
  }
  await expectNoDocumentOverflow(page);
});

test("website planner preview follows the app compact-layout breakpoint", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-tablet-768",
    "One browser is enough to lock the shared CSS breakpoint."
  );

  await gotoWebsite(page);
  const mobileNavigation = page.locator(".planner-mobile-nav");
  const braindump = page.locator(".braindump-preview");

  await expect(mobileNavigation).toBeHidden();
  await expect(braindump).toBeVisible();

  await page.setViewportSize({ width: 767, height: 1024 });
  await expect(mobileNavigation).toBeVisible();
  await expect(braindump).toBeHidden();
  await expect(page.locator(".planner-mobile-strip")).toBeVisible();
  await expectNoDocumentOverflow(page);
});

test("mobile planner opts into and clears the device safe area", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-mobile-375",
    "Chromium exposes a deterministic safe-area override for the mobile reference."
  );

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", {
    insets: { top: 24, right: 18, bottom: 34, left: 18 }
  });
  await gotoPlanner(page);

  await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute(
    "content",
    "#fafaf9"
  );
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
    "content",
    /viewport-fit=cover/
  );
  await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute(
    "content",
    "black-translucent"
  );

  const header = page.locator("header").first();
  await expect(header).toHaveCSS("padding-top", "24px");
  const headerContent = header.locator(":scope > div");
  await expect(headerContent).toHaveCSS("height", "48px");
  await expect(headerContent).toHaveCSS("padding-left", "18px");
  await expect(headerContent).toHaveCSS("padding-right", "18px");

  const navigation = page.getByRole("navigation", { name: "Mobile navigation" });
  const planningNavigation = page.getByRole("navigation", { name: "Choose a planning list" });
  await expect(navigation).toBeVisible();
  await expect(navigation).toHaveCSS("position", "fixed");
  await expectTranslucentBackdrop(navigation);
  await expectTranslucentBackdrop(planningNavigation);
  await expect(planningNavigation).toHaveCSS("position", "sticky");
  await expect(planningNavigation).toHaveCSS("top", "72px");
  const notice = page.getByRole("complementary", { name: "Alpha notice" });
  if (await notice.isVisible()) {
    await notice.getByRole("button", { name: "Dismiss alpha notice" }).click();
    await expect(notice).toHaveCount(0);
  }
  const [headerBox, planningBox] = await Promise.all([
    header.boundingBox(),
    planningNavigation.boundingBox()
  ]);
  expect(headerBox).not.toBeNull();
  expect(planningBox).not.toBeNull();
  expect(planningBox!.height).toBeCloseTo(52, 0);
  expect(Math.abs(planningBox!.y - (headerBox!.y + headerBox!.height))).toBeLessThanOrEqual(1);
  const metrics = await navigation.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      bottom: style.bottom,
      paddingBottom: Number.parseFloat(style.paddingBottom),
      paddingLeft: Number.parseFloat(style.paddingLeft),
      paddingRight: Number.parseFloat(style.paddingRight),
      height: Number.parseFloat(style.height)
    };
  });
  expect(metrics).toEqual({
    bottom: "34px",
    paddingBottom: 4,
    paddingLeft: 4,
    paddingRight: 4,
    height: 56
  });

  const box = await navigation.boundingBox();
  expect(box?.y).toBeGreaterThanOrEqual(0);
  expect(box?.x).toBeCloseTo(18, 0);
  expect(box?.width).toBeCloseTo(339, 0);
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeCloseTo(
    (page.viewportSize()?.height ?? 0) - 34,
    0
  );
});

test("mobile website extends its canvas while keeping content in the safe area", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-mobile-375",
    "Chromium exposes a deterministic safe-area override for the mobile reference."
  );

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", {
    insets: { top: 24, right: 18, bottom: 34, left: 18 }
  });
  await gotoWebsite(page);

  const header = page.locator("header").first();
  await expect(header).toHaveCSS("padding-top", "24px");

  const shell = header.locator(".site-shell");
  const shellBox = await shell.boundingBox();
  expect(shellBox?.x).toBeGreaterThanOrEqual(18);
  expect((shellBox?.x ?? 0) + (shellBox?.width ?? 0)).toBeLessThanOrEqual(
    (page.viewportSize()?.width ?? 0) - 18 + 1
  );

  await expect(page.locator("footer")).toHaveCSS("padding-bottom", "34px");
  await expectNoDocumentOverflow(page);
});

test("app publishes the runtime brand favicon to browser tabs", async ({ page }, testInfo) => {
  test.skip(
    !testInfo.project.name.endsWith("mobile-375"),
    "The root metadata contract needs one mobile reference per browser engine."
  );

  await gotoPlanner(page);

  await expect(
    page.locator('link[rel="icon"]:not([data-uredan-runtime-favicon])').first()
  ).toBeAttached();
  const favicon = page.locator("link[data-uredan-runtime-favicon]");
  await expect(favicon).toHaveCount(1);
  await expect(favicon).toHaveAttribute("type", "image/svg+xml");
  await expect(favicon).toHaveAttribute("sizes", "any");

  const href = await favicon.getAttribute("href");
  expect(href).toBeTruthy();
  expect(href).toMatch(/^data:image\/svg\+xml,/);
  const svg = decodeURIComponent(href!.slice(href!.indexOf(",") + 1));
  expect(svg).toMatch(/data-uredan-gradient="(?:dawn|day|sunset|night)"/);
  expect(svg).toContain('fill="url(#g)"');
});

test("app exposes an installable manifest and a private offline planner shell", async ({
  context,
  page,
  request
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-mobile-375",
    "The PWA contract needs one production Chromium reference."
  );

  await gotoPlanner(page);
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    "href",
    "/manifest.webmanifest"
  );
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
    "href",
    "/icons/apple-touch-icon.png"
  );

  const manifestResponse = await request.get(`${APP_URL}/manifest.webmanifest`);
  expect(manifestResponse.ok()).toBe(true);
  expect(manifestResponse.headers()["content-type"]).toContain("application/manifest+json");
  const manifest = await manifestResponse.json();
  expect(manifest).toMatchObject({
    id: "/",
    start_url: "/planner",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    prefer_related_applications: false
  });
  expect(manifest.icons).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ sizes: "192x192", purpose: "any" }),
      expect.objectContaining({ sizes: "512x512", purpose: "any" }),
      expect.objectContaining({ sizes: "192x192", purpose: "maskable" }),
      expect.objectContaining({ sizes: "512x512", purpose: "maskable" })
    ])
  );

  for (const icon of manifest.icons as Array<{ src: string }>) {
    const iconResponse = await request.get(`${APP_URL}${icon.src}`);
    expect(iconResponse.ok()).toBe(true);
    expect(iconResponse.headers()["content-type"]).toContain("image/png");
  }

  const workerResponse = await request.get(`${APP_URL}/sw.js`);
  expect(workerResponse.ok()).toBe(true);
  expect(workerResponse.headers()["cache-control"]).toBe("no-cache, no-store, must-revalidate");
  expect(workerResponse.headers()["service-worker-allowed"]).toBe("/");
  const build = workerResponse.headers()["x-uredan-build"];
  expect(build).toMatch(/^[A-Za-z0-9._-]{1,80}$/);
  expect(await workerResponse.text()).toContain("uredan-offline");

  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const registration = await navigator.serviceWorker.getRegistration("/");
          return registration?.active?.state ?? "missing";
        }),
      { timeout: 15_000 }
    )
    .toBe("activated");
  expect(
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration("/");
      return new URL(registration?.active?.scriptURL ?? "").search;
    })
  ).toBe(`?build=${build}`);
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
    .toBe(true);

  await expect
    .poll(() =>
      page.evaluate(async () => {
        const cacheNames = await caches.keys();
        const entries = await Promise.all(
          cacheNames.map(async (cacheName) => {
            const cache = await caches.open(cacheName);
            return cache.keys();
          })
        );
        return entries.flat().map((entry) => new URL(entry.url).pathname);
      })
    )
    .toEqual(expect.arrayContaining(["/offline", "/offline/planner", "/offline/tasks"]));
  expect(await page.evaluate(() => caches.keys())).toEqual([`uredan-offline-v4-${build}`]);

  const syncRequests: string[] = [];
  const recordSyncRequest = (browserRequest: Request) => {
    if (new URL(browserRequest.url()).pathname === "/api/sync") {
      syncRequests.push(browserRequest.url());
    }
  };
  page.on("request", recordSyncRequest);

  // Detach the online layout before replacing its mirrors so a late server
  // preference effect cannot rewrite this offline-only fixture.
  await page.goto("about:blank");
  const appearanceChangedAt = new Date();
  const cachedUtcPhase = logoPhaseForTimeZone("UTC", appearanceChangedAt);
  const mirrorTimeZone =
    [
      "Pacific/Pago_Pago",
      "America/Los_Angeles",
      "America/New_York",
      "Europe/Zagreb",
      "Asia/Kolkata",
      "Asia/Tokyo",
      "Pacific/Auckland"
    ].find((timeZone) => logoPhaseForTimeZone(timeZone, appearanceChangedAt) !== cachedUtcPhase) ??
    "Pacific/Honolulu";
  await context.clearCookies({ name: /^uredan_(color_mode|visual_theme|timezone)$/ });
  await context.addCookies([
    { name: "nunc_color_mode", value: "dark", url: APP_URL },
    { name: "nunc_visual_theme", value: "time", url: APP_URL },
    { name: "nunc_timezone", value: mirrorTimeZone, url: APP_URL }
  ]);

  await context.setOffline(true);
  try {
    await page.goto(`${APP_URL}${PLANNER_PATH}`);
    await page
      .getByRole("navigation", { name: "Choose a planning list" })
      .getByRole("button", { name: "Monday, July 27, 2026" })
      .click();
    await expect(
      page.getByRole("button", {
        name: "View details for Shape the day before it shapes you",
        exact: true
      })
    ).toBeVisible();
    await expect(
      page.getByText("Offline · Your saved tasks are available on this device.")
    ).toBeVisible();
    const mirrorPhase = logoPhaseForTimeZone(mirrorTimeZone);
    const offlineRoot = page.locator("html");
    await expect(offlineRoot).toHaveAttribute("data-color-mode", "dark");
    await expect(offlineRoot).toHaveAttribute("data-resolved-color-mode", "dark");
    await expect(offlineRoot).toHaveAttribute("data-visual-theme", "time");
    await expect(offlineRoot).toHaveAttribute("data-logo-phase", mirrorPhase);
    await expect(offlineRoot).toHaveCSS("color-scheme", "dark");
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(28, 25, 23)");
    const offlinePlannerCanvas = page.locator("[data-uredan-theme-scope]").first();
    await expect(offlinePlannerCanvas).toHaveAttribute("data-color-mode", "dark");
    await expect(offlinePlannerCanvas).toHaveAttribute("data-visual-theme", "time");
    await expect(offlinePlannerCanvas).toHaveAttribute("data-logo-phase", mirrorPhase);
    expect(
      await offlinePlannerCanvas.evaluate((element) => getComputedStyle(element).backgroundImage)
    ).not.toBe("none");

    const migratedCookies = await context.cookies(APP_URL);
    const cookieValues = Object.fromEntries(
      migratedCookies.map(({ name, value }) => [name, decodeURIComponent(value)])
    );
    expect(cookieValues).toMatchObject({
      uredan_color_mode: "dark",
      uredan_visual_theme: "time",
      uredan_timezone: mirrorTimeZone
    });
    expect(cookieValues).not.toHaveProperty("nunc_color_mode");
    expect(cookieValues).not.toHaveProperty("nunc_visual_theme");
    expect(cookieValues).not.toHaveProperty("nunc_timezone");

    const capture = plannerComposer(page, "2026-07-27").getByRole("textbox", {
      name: "Add task to Monday"
    });
    await capture.fill(OFFLINE_CREATED_TASK_TITLE);
    await capture.press("Enter");
    await expect(
      page.getByRole("button", {
        name: `View details for ${OFFLINE_CREATED_TASK_TITLE}`,
        exact: true
      })
    ).toBeVisible();
    await expect(
      page.getByRole("status").filter({
        hasText: `Created ${OFFLINE_CREATED_TASK_TITLE} in Monday, July 27, 2026.`
      })
    ).toContainText(`Created ${OFFLINE_CREATED_TASK_TITLE}`);

    await page.reload();
    await page
      .getByRole("navigation", { name: "Choose a planning list" })
      .getByRole("button", { name: "Monday, July 27, 2026" })
      .click();
    await expect(
      page.getByRole("button", {
        name: `View details for ${OFFLINE_CREATED_TASK_TITLE}`,
        exact: true
      })
    ).toBeVisible();

    const cacheAudit = await page.evaluate(
      async ({ forbiddenValues }) => {
        const cacheNames = await caches.keys();
        const entries = [];
        for (const cacheName of cacheNames) {
          const cache = await caches.open(cacheName);
          for (const cachedRequest of await cache.keys()) {
            const cachedResponse = await cache.match(cachedRequest);
            const body = cachedResponse ? await cachedResponse.clone().text() : "";
            entries.push({
              cacheName,
              url: cachedRequest.url,
              leakedValues: forbiddenValues.filter((value) => body.includes(value))
            });
          }
        }
        return entries;
      },
      {
        forbiddenValues: [
          MOCK_USER_ID,
          MOCK_USER_EMAIL,
          "Shape the day before it shapes you",
          OFFLINE_CREATED_TASK_TITLE
        ]
      }
    );
    expect(cacheAudit.length).toBeGreaterThan(0);
    for (const entry of cacheAudit) {
      const url = new URL(entry.url);
      expect(url.origin, `${entry.cacheName} cached a cross-origin response`).toBe(APP_URL);
      expect(
        url.pathname === "/offline" ||
          url.pathname === "/offline/planner" ||
          url.pathname === "/offline/tasks" ||
          url.pathname.startsWith("/_next/static/"),
        `${entry.cacheName} unexpectedly cached ${url.pathname}`
      ).toBe(true);
      expect(entry.leakedValues, `${entry.cacheName} leaked private planner data`).toEqual([]);
    }
    expect(syncRequests, "The cold offline shell must not attempt task sync").toEqual([]);

    await page.goto(`${APP_URL}/settings`);
    await expect(page.getByRole("heading", { name: "You’re offline." })).toBeVisible();
    await expect(page.getByText("This page needs a connection.")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-offline-color-mode", "dark");
    await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(28, 25, 23)");
    await expect(page.locator("main")).toHaveCSS("background-color", "rgb(28, 25, 23)");
  } finally {
    page.off("request", recordSyncRequest);
    await context.setOffline(false);
  }
});

async function registeredWorkerBuild(page: Page): Promise<string | null> {
  return await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration("/");
    const scriptUrl = registration?.active?.scriptURL;
    return scriptUrl ? new URL(scriptUrl).searchParams.get("build") : null;
  });
}

async function controllingWorkerBuild(page: Page): Promise<string | null> {
  return await page.evaluate(() => {
    const scriptUrl = navigator.serviceWorker.controller?.scriptURL;
    return scriptUrl ? new URL(scriptUrl).searchParams.get("build") : null;
  });
}

async function offlineCacheNames(page: Page): Promise<string[]> {
  return await page.evaluate(() => caches.keys());
}

async function installOfflineShell(page: Page): Promise<string> {
  await gotoPlanner(page);
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const registration = await navigator.serviceWorker.getRegistration("/");
          return registration?.active?.state ?? "missing";
        }),
      { timeout: 15_000 }
    )
    .toBe("activated");
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
    .toBe(true);
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const entries = await Promise.all(
          (await caches.keys()).map(async (name) => (await caches.open(name)).keys())
        );
        return entries.flat().map((entry) => new URL(entry.url).pathname);
      })
    )
    .toEqual(expect.arrayContaining(["/offline", "/offline/planner", "/offline/tasks"]));
  const build = await registeredWorkerBuild(page);
  expect(build).toMatch(/^[A-Za-z0-9._-]{1,80}$/);
  return build!;
}

/** Makes the page report itself as hidden, as a backgrounded tab would. */
async function hidePage(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "hidden"
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

async function selectMondayOnMobile(page: Page) {
  await page
    .getByRole("navigation", { name: "Choose a planning list" })
    .getByRole("button", { name: "Monday, July 27, 2026" })
    .click();
}

test("opens saved Tasks and reminder links from a cold offline start", async ({
  context,
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-mobile-375",
    "The PWA contract needs one production Chromium reference."
  );

  await installOfflineShell(page);
  await page.goto("about:blank");
  await context.setOffline(true);
  try {
    await page.goto(`${APP_URL}/tasks/all`);
    await expect(page.locator("html")).toHaveAttribute("data-uredan-offline-shell", "true");
    await expect(page.locator('[data-tasks-ready="true"]')).toBeVisible();
    await expect(page.getByRole("heading", { name: "All tasks", exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: "View details for Shape the day before it shapes you",
        exact: true
      })
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "You’re offline." })).toHaveCount(0);

    // A reminder notification opens /tasks/reminder/<id>; offline it lands in Tasks.
    await page.goto(`${APP_URL}/tasks/reminder/00000000-0000-4000-8000-000000000001`);
    await expect(page.locator('[data-tasks-ready="true"]')).toBeVisible();
    await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "You’re offline." })).toHaveCount(0);
  } finally {
    await context.setOffline(false);
  }
});

test("installs each new build's worker, prunes old shells, and reloads an idle tab", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-mobile-375",
    "The PWA contract needs one production Chromium reference."
  );
  const localTitle = "Survives a worker update";

  const build = await installOfflineShell(page);
  expect(await offlineCacheNames(page)).toEqual([`uredan-offline-v4-${build}`]);

  await selectMondayOnMobile(page);
  const capture = plannerComposer(page, "2026-07-27").getByRole("textbox", {
    name: "Add task to Monday"
  });
  await capture.fill(localTitle);
  await capture.press("Enter");
  await expect(
    page.getByRole("button", { name: `View details for ${localTitle}`, exact: true })
  ).toBeVisible();
  await page.evaluate(() => {
    (window as Window & { __beforeWorkerUpdate?: boolean }).__beforeWorkerUpdate = true;
  });

  // Another tab loading a newer deploy registers that build's worker.
  const registerBuild = (next: string) =>
    page.evaluate(async (buildId) => {
      await navigator.serviceWorker.register(`/sw.js?build=${buildId}`, {
        scope: "/",
        updateViaCache: "none"
      });
    }, next);
  await registerBuild("e2e-next-1");
  await expect.poll(() => controllingWorkerBuild(page), { timeout: 15_000 }).toBe("e2e-next-1");
  await expect
    .poll(() => offlineCacheNames(page))
    .toEqual([`uredan-offline-v4-${build}`, "uredan-offline-v4-e2e-next-1"]);

  await registerBuild("e2e-next-2");
  await expect.poll(() => controllingWorkerBuild(page), { timeout: 15_000 }).toBe("e2e-next-2");
  await expect
    .poll(() => offlineCacheNames(page))
    .toEqual(["uredan-offline-v4-e2e-next-1", "uredan-offline-v4-e2e-next-2"]);

  // The tab's code is now older than the active worker, but it never reloads
  // while the user is typing, even when hidden.
  await capture.fill("Unsent draft");
  await hidePage(page);
  await page.waitForTimeout(6_000);
  expect(
    await page.evaluate(
      () => (window as Window & { __beforeWorkerUpdate?: boolean }).__beforeWorkerUpdate
    )
  ).toBe(true);

  const reloaded = page.waitForEvent("load", { timeout: 20_000 });
  await capture.fill("");
  await capture.blur();
  await reloaded;

  // The reloaded page re-registers its own build, keeping one previous shell.
  await expect.poll(() => controllingWorkerBuild(page), { timeout: 15_000 }).toBe(build);
  await expect
    .poll(() => offlineCacheNames(page))
    .toEqual(["uredan-offline-v4-e2e-next-2", `uredan-offline-v4-${build}`]);
  await selectMondayOnMobile(page);
  await expect(
    page.getByRole("button", { name: `View details for ${localTitle}`, exact: true })
  ).toBeVisible();
});

test("opens the saved planner when a navigation stalls and returns once it recovers", async ({
  context,
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-mobile-375",
    "The PWA contract needs one production Chromium reference."
  );

  await installOfflineShell(page);
  await page.goto("about:blank");
  let releaseNavigation: () => void = () => undefined;
  const navigationReleased = new Promise<void>((resolve) => {
    releaseNavigation = resolve;
  });
  // The connection reports online, but planner documents do not answer.
  await context.route(
    (url) => url.pathname === "/planner" && !url.searchParams.has("_rsc"),
    async (route) => {
      await navigationReleased;
      await route.continue().catch(() => undefined);
    }
  );
  try {
    const startedAt = Date.now();
    await page.goto(`${APP_URL}${PLANNER_PATH}`, { waitUntil: "commit", timeout: 15_000 });
    await expect(page.locator("html")).toHaveAttribute("data-uredan-offline-shell", "true");
    expect(Date.now() - startedAt).toBeLessThan(10_000);
    await selectMondayOnMobile(page);
    await expect(
      page.getByRole("button", {
        name: "View details for Shape the day before it shapes you",
        exact: true
      })
    ).toBeVisible();

    // The late response reaches the worker, which tells the shell; the shell
    // returns to the live page once idle, without timing out a second time.
    await hidePage(page);
    const reloaded = page.waitForEvent("load", { timeout: 20_000 });
    releaseNavigation();
    await reloaded;
    await expect(page.locator("html")).not.toHaveAttribute("data-uredan-offline-shell", "true");
    await selectMondayOnMobile(page);
    await expect(
      page.getByRole("button", {
        name: "View details for Shape the day before it shapes you",
        exact: true
      })
    ).toBeVisible();
  } finally {
    releaseNavigation();
    await context.unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("sends a revoked session to sign-in instead of the saved planner after a stall", async ({
  context,
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-mobile-375",
    "The PWA contract needs one production Chromium reference."
  );

  await installOfflineShell(page);
  await page.goto("about:blank");
  let releaseNavigation: () => void = () => undefined;
  const navigationReleased = new Promise<void>((resolve) => {
    releaseNavigation = resolve;
  });
  const sessionChecks: string[] = [];
  await context.route(
    (url) => url.pathname === "/planner" && !url.searchParams.has("_rsc"),
    async (route) => {
      await navigationReleased;
      await route.continue().catch(() => undefined);
    }
  );
  // The server answers the session check: this browser's session was revoked.
  await context.route(
    (url) => url.pathname === "/offline/session",
    async (route) => {
      sessionChecks.push(route.request().url());
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ ownerId: null })
      });
    }
  );
  await context.route(
    (url) => url.pathname === "/sign-in",
    (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<h1>Sign in</h1>" })
  );
  try {
    await page.goto(`${APP_URL}${PLANNER_PATH}`, { waitUntil: "commit", timeout: 15_000 });
    await page.waitForURL(`${APP_URL}/sign-in`, { timeout: 15_000 });
    expect(sessionChecks).toHaveLength(1);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "View details for Shape the day before it shapes you" })
    ).toHaveCount(0);
  } finally {
    releaseNavigation();
    await context.unrouteAll({ behavior: "ignoreErrors" });
  }
});

type LiveSyncFixture = {
  /** Titles the fixture server has accepted, in upload order. */
  accepted: string[];
};

/**
 * Serves the mock planner with its live replica adapter enabled and answers its
 * session and sync requests, as the synchronized planner of a signed-in owner.
 * Context routes also see the service worker's navigation fetches in Chromium.
 */
async function serveLivePlannerSync(context: BrowserContext): Promise<LiveSyncFixture> {
  const fixture: LiveSyncFixture = { accepted: [] };
  await context.route(
    (url) => url.pathname === "/planner" && !url.searchParams.has("_rsc"),
    async (route) => {
      const response = await route.fetch();
      const body = (await response.text())
        .replaceAll('\\"mode\\":\\"mock\\"', '\\"mode\\":\\"live\\"')
        .replaceAll('\\"syncScopeToken\\":null', `\\"syncScopeToken\\":\\"${"a".repeat(64)}\\"`);
      await route.fulfill({ response, body });
    }
  );
  await context.route("**/api/sync/session", (route) =>
    route.fulfill({ json: { ownerId: MOCK_USER_ID } })
  );
  let revision = 0;
  await context.route("**/api/sync", async (route) => {
    const request = route.request().postDataJSON() as {
      mutations: Array<{ mutationId: string; kind: string; task?: { title: string } }>;
    };
    const results = request.mutations.map((item) => {
      revision += 1;
      if (item.kind === "create" && item.task) fixture.accepted.push(item.task.title);
      return { mutationId: item.mutationId, status: "applied", revision: String(revision) };
    });
    await route.fulfill({
      json: {
        schemaVersion: 1,
        results,
        changes: [],
        cursor: String(revision),
        continuation: null,
        hasMore: false,
        serverNow: new Date().toISOString(),
        entitlement: { state: "active", canWrite: true, writeEndsAt: null }
      }
    });
  });
  return fixture;
}

/** Every planner replica's recorded sync error on this origin. */
async function storedSyncErrors(page: Page): Promise<unknown[]> {
  return await page.evaluate(async () => {
    const errors: unknown[] = [];
    for (const { name } of await indexedDB.databases()) {
      if (!name) continue;
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        if (!database.objectStoreNames.contains("meta")) continue;
        const records = await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
          const request = database.transaction("meta").objectStore("meta").getAll();
          request.onsuccess = () => resolve(request.result as Array<Record<string, unknown>>);
          request.onerror = () => reject(request.error);
        });
        for (const record of records) if (record.lastError) errors.push(record.lastError);
      } finally {
        database.close();
      }
    }
    return errors;
  });
}

test("keeps a Tasks shell served after a stalled navigation offline and silent", async ({
  context,
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "The live replica shell needs one production Chromium reference."
  );

  const sync = await serveLivePlannerSync(context);
  await context.addCookies([
    { name: WEEKLY_REVIEW_MOCK_COOKIE_NAME, value: "2026-07-27", url: APP_URL }
  ]);
  await page.goto(`${APP_URL}${PLANNER_PATH}`);
  await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();
  await expect(page.getByRole("button", { name: "Sync details", exact: true })).toBeVisible();
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const registration = await navigator.serviceWorker.getRegistration("/");
          return registration?.active?.state ?? "missing";
        }),
      { timeout: 15_000 }
    )
    .toBe("activated");
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const entries = await Promise.all(
          (await caches.keys()).map(async (name) => (await caches.open(name)).keys())
        );
        return entries.flat().map((entry) => new URL(entry.url).pathname);
      })
    )
    .toContain("/offline/tasks");

  let releaseNavigation: () => void = () => undefined;
  const navigationReleased = new Promise<void>((resolve) => {
    releaseNavigation = resolve;
  });
  // The connection reports online, but Tasks documents do not answer.
  await context.route(
    (url) => url.pathname.startsWith("/tasks") && !url.searchParams.has("_rsc"),
    async (route) => {
      await navigationReleased;
      await route.continue().catch(() => undefined);
    }
  );
  const shell = await context.newPage();
  const shellApiRequests: string[] = [];
  shell.on("request", (request: Request) => {
    // Only Uredan's own API; third-party scripts such as the feedback toolbar are not Uredan data.
    const url = new URL(request.url());
    if (url.origin === new URL(APP_URL).origin && url.pathname.startsWith("/api/")) {
      shellApiRequests.push(`${request.method()} ${url.pathname}`);
    }
  });
  // A sync from the shell would fail and record its error for every tab.
  await shell.route("**/api/sync", (route) =>
    route.fulfill({ status: 401, json: { error: "Unauthorized" } })
  );
  try {
    await shell.goto(`${APP_URL}/tasks/today`, { waitUntil: "commit", timeout: 15_000 });
    await expect(shell.locator("html")).toHaveAttribute("data-uredan-offline-shell", "true");
    await expect(shell.locator('[data-tasks-ready="true"]')).toBeVisible();
    await expect(shell.getByRole("heading", { name: "Today", exact: true })).toBeVisible();

    const composer = shell.getByRole("textbox", { name: "Add task to Today", exact: true });
    await composer.fill("Captured in the slow-network shell");
    await composer.press("Enter");
    await expect(
      shell.getByRole("button", {
        name: "View details for Captured in the slow-network shell",
        exact: true
      })
    ).toBeVisible();

    // List writes need the server, so the shell shows them as offline.
    const createList = shell.getByRole("button", { name: "Create a List" }).first();
    await expect(createList).toBeDisabled();
    await expect(createList).toHaveAttribute("title", "Connect to the internet to change Lists.");

    // Select all and the Completed Braindump read the replica, pending capture included.
    await shell.getByRole("button", { name: "Select", exact: true }).click();
    await shell.getByRole("button", { name: "Select all filtered" }).click();
    await expect(shell.getByRole("button", { name: "Clear all" })).toBeVisible();
    const completedBraindump = shell
      .getByRole("region", { name: "Completed Braindump tasks" })
      .getByRole("button", { name: /^Completed/ });
    await completedBraindump.click();
    await expect(completedBraindump).toHaveText(/^Completed, \d+$/);
    await expect(shell.getByText("Completed thoughts could not be loaded.")).toHaveCount(0);

    // Focus and visibility changes drain a normal page; the shell stays local.
    await shell.evaluate(() => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    // The live tab uploads the shell's capture with its own verified session.
    await expect.poll(() => sync.accepted).toContain("Captured in the slow-network shell");
    expect(shellApiRequests).toEqual([]);
    await expect(shell.locator('[data-sonner-toast][data-type="error"]')).toHaveCount(0);
    await expect(page.locator('[data-sonner-toast][data-type="error"]')).toHaveCount(0);
    expect(await storedSyncErrors(page)).toEqual([]);
  } finally {
    releaseNavigation();
    await context.unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("keeps long titles, dense days, and empty days usable within the planner layout", async ({
  page
}, testInfo) => {
  test.skip(
    !runsQualityReferenceChecks(testInfo),
    "Runs once per browser engine across mobile and desktop references."
  );

  const longTitle =
    "Prepare an intentionally long launch-readiness review title that must stay inside its task card at every supported width";
  const titles = Array.from({ length: 18 }, (_, index) =>
    index === 0 ? longTitle : `Dense planning task ${index + 1}`
  );

  await gotoPlanner(page);
  const dayTasks = page.locator('[data-task-group="2026-07-27"] [data-task-id]');
  const initialTaskCount = await dayTasks.count();
  const capture = plannerComposer(page, "2026-07-27").getByRole("textbox", {
    name: "Add task to Monday"
  });
  for (const title of titles) {
    await capture.fill(title);
    await capture.press("Enter");
    await expect(capture).toHaveValue("");
  }

  await expect(dayTasks.filter({ hasText: longTitle })).toBeVisible();
  await expect(dayTasks).toHaveCount(initialTaskCount + titles.length);
  await expectNoDocumentOverflow(page);

  if (!isCompactLayout(page)) {
    const plannerScrollerMetrics = await page
      .locator("[data-planner-scroll-container]")
      .evaluate((element) => ({
        bottomGap: window.innerHeight - element.getBoundingClientRect().bottom,
        clientHeight: element.clientHeight,
        scrollHeight: element.scrollHeight
      }));
    expect(plannerScrollerMetrics.bottomGap).toBeGreaterThanOrEqual(-1);
    expect(plannerScrollerMetrics.bottomGap).toBeLessThanOrEqual(20);
    expect(plannerScrollerMetrics.clientHeight).toBeGreaterThan(0);
    expect(plannerScrollerMetrics.scrollHeight).toBeLessThanOrEqual(
      plannerScrollerMetrics.clientHeight + 1
    );

    const denseDayScroller = page.locator(
      '[data-task-group="2026-07-27"] [data-slot="day-column-content"]'
    );
    const visibleRange = await page
      .locator("[data-planner-scroll-container] [data-task-group]")
      .evaluateAll((elements) =>
        elements.map((element) => element.getAttribute("data-task-group"))
      );
    const denseDayMetrics = await denseDayScroller.evaluate((element) => ({
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight
    }));
    expect(denseDayMetrics.scrollHeight).toBeGreaterThan(denseDayMetrics.clientHeight);
    await denseDayScroller.evaluate((element) => {
      element.scrollTop = element.scrollHeight - element.clientHeight;
    });
    await expect
      .poll(() =>
        page
          .locator("[data-planner-scroll-container] [data-task-group]")
          .evaluateAll((elements) =>
            elements.map((element) => element.getAttribute("data-task-group"))
          )
      )
      .toEqual(visibleRange);
    await expect(page.getByRole("button", { name: "Return to Today", exact: true })).toBeVisible();
  }

  if (isCompactLayout(page)) {
    const header = page.locator("header").first();
    const planningNavigation = page.getByRole("navigation", { name: "Choose a planning list" });
    const mobileDocumentMetrics = await page.evaluate(() => ({
      viewportHeight: document.documentElement.clientHeight,
      documentHeight: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)
    }));
    expect(mobileDocumentMetrics.documentHeight).toBeGreaterThan(
      mobileDocumentMetrics.viewportHeight
    );
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const [headerBox, planningBox] = await Promise.all([
      header.boundingBox(),
      planningNavigation.boundingBox()
    ]);
    expect(headerBox).not.toBeNull();
    expect(planningBox).not.toBeNull();
    expect(Math.abs(planningBox!.y - (headerBox!.y + headerBox!.height))).toBeLessThanOrEqual(1);
    const finalTaskBox = await dayTasks.last().boundingBox();
    expect(finalTaskBox).not.toBeNull();
    expect(finalTaskBox!.y + finalTaskBox!.height).toBeLessThanOrEqual(
      (page.viewportSize()?.height ?? 0) + 1
    );

    await page.getByRole("button", { name: "Thursday, July 30, 2026" }).click();
  }
  const emptyDay = page.locator('[data-task-group="2026-07-30"]');
  await expect(emptyDay.getByRole("textbox", { name: "Add task to Thursday" })).toBeVisible();
  await expect(emptyDay.getByText("A clear day")).toHaveCount(0);
  await expect(emptyDay.locator('[data-slot="empty-state"]')).toHaveCount(0);
  await expectNoDocumentOverflow(page);
});

test("keeps the pinned Braindump rail clear of the quick links sidebar", async ({
  page
}, testInfo) => {
  test.skip(
    !["chromium-desktop-1280", "webkit-desktop-1280"].includes(testInfo.project.name),
    "One desktop reference per engine covers the pinned Braindump gutter."
  );

  await gotoPlanner(page);
  const quickLinks = page.locator("[data-planner-quick-links-sidebar]");
  const plannerScroller = page.locator("[data-planner-scroll-container]");
  // The rail owns the sticky position; the panel inside it animates in, so it is not the anchor.
  const braindumpRail = page.locator("[data-planner-left-rail]");
  await expect(quickLinks).toBeVisible();
  await expect(braindumpRail.locator('[data-panel-kind="braindump"]')).toBeVisible();

  const gutter = async () => {
    const [sidebarBox, railBox] = await Promise.all([
      quickLinks.boundingBox(),
      braindumpRail.boundingBox()
    ]);
    expect(sidebarBox).not.toBeNull();
    expect(railBox).not.toBeNull();
    return Math.round(railBox!.x - (sidebarBox!.x + sidebarBox!.width));
  };

  const restingGutter = await gutter();
  expect(restingGutter).toBeGreaterThanOrEqual(8);

  await plannerScroller.evaluate((element) => {
    element.scrollLeft = element.scrollWidth - element.clientWidth;
  });
  await expect
    .poll(() => plannerScroller.evaluate((element) => element.scrollLeft))
    .toBeGreaterThan(0);
  await expect.poll(gutter).toBe(restingGutter);
});
