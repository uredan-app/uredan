import { expect, test, type Locator, type Page } from "@playwright/test";

import {
  APP_URL,
  WEB_URL,
  appNotification,
  expectNoAxeViolations,
  expectNoDocumentOverflow,
  expectReducedTransition,
  gotoPlanner,
  runsInteractionChecks
} from "./helpers";

test.use({ serviceWorkers: "block" });

async function gotoAppearanceSettings(page: Page) {
  await page.goto(`${APP_URL}/settings/appearance`);
  await expect(page.getByRole("heading", { level: 2, name: "Appearance" })).toBeVisible();
}

async function chooseRadio(page: Page, name: RegExp) {
  const radio = page.getByRole("radio", { name });
  await page.locator("label").filter({ has: radio }).click();
  await expect(radio).toBeChecked();
}

async function faviconGradient(page: Page): Promise<string> {
  const favicon = page.locator("link[data-uredan-runtime-favicon]");
  await expect(favicon).toHaveCount(1);
  await expect(favicon).toHaveAttribute("href", /^data:image\/svg\+xml,/);
  const href = await favicon.getAttribute("href");
  const svg = decodeURIComponent(href!.slice(href!.indexOf(",") + 1));
  const appearance = svg.match(/data-uredan-gradient="([^"]+)"/)?.[1];
  if (!appearance) throw new Error("The runtime favicon has no Uredan gradient marker.");
  return appearance;
}

async function selectionPair(page: Page, selector: string) {
  return page.locator(selector).evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      surface: style.getPropertyValue("--uredan-selection-surface").trim(),
      border: style.getPropertyValue("--uredan-selection-border").trim()
    };
  });
}

async function expectAuthenticatedShellLogoGradient(page: Page, appearance: string) {
  const shell = page.locator("[data-authenticated-product-shell]");
  await expect
    .poll(async () => {
      const logos = await shell.locator('svg[aria-label="Uredan"]').count();
      const gradients = await shell
        .locator(`[id^="uredan-${appearance}-"][id$="-gradient"]`)
        .count();
      return logos > 0 && gradients === logos;
    })
    .toBe(true);
}

test("appearance settings remain usable at every supported viewport", async ({ page }) => {
  await gotoAppearanceSettings(page);

  const viewportWidth = page.viewportSize()!.width;
  await expect(page.getByRole("button", { name: /Open account menu for/ })).toBeVisible();
  const authenticatedShell = page.locator("[data-authenticated-product-shell]");
  await expect(authenticatedShell).toBeVisible();
  await expect(authenticatedShell.locator('[data-slot="alpha-flag"]')).toHaveCount(0);
  if (viewportWidth >= 768) {
    await expect(page.getByRole("navigation", { name: "Primary navigation" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Open Braindump" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Mobile navigation" })).toBeHidden();
  } else {
    const mobileNavigation = page.getByRole("navigation", { name: "Mobile navigation" });
    const quickAdd = page.getByRole("button", { name: "Create a task" });
    await expect(mobileNavigation).toBeVisible();
    await expect(quickAdd).toBeVisible();
    const [navigationBox, quickAddBox] = await Promise.all([
      mobileNavigation.boundingBox(),
      quickAdd.boundingBox()
    ]);
    expect(navigationBox).not.toBeNull();
    expect(quickAddBox).not.toBeNull();
    expect(quickAddBox!.y + quickAddBox!.height).toBeLessThanOrEqual(navigationBox!.y - 8);
  }
  if (viewportWidth >= 1024) {
    const sections = page.getByLabel("Settings sections");
    await expect(sections).toBeVisible();
    await expect(sections.getByRole("link", { name: "Appearance" })).toHaveAttribute(
      "aria-current",
      "page"
    );
  } else {
    await expect(page.getByRole("combobox", { name: "Settings section" })).toContainText(
      "Appearance"
    );
  }

  await expect(page.getByRole("radio", { name: /^System/ })).toBeChecked();
  await expect(page.getByRole("radio", { name: /^Neutral/ })).toBeChecked();
  await expect(page.getByRole("radio", { name: /^Ocean/ })).toBeVisible();
  await expect(page.getByRole("radio", { name: /^Violet/ })).toBeVisible();
  await expect(page.getByRole("radio", { name: /^Aurora/ })).toBeVisible();
  await expect(page.getByRole("radio", { name: /^Ember/ })).toBeVisible();
  await expect(page.getByRole("radio", { name: /^Time of day/ })).toBeVisible();
  await expectNoDocumentOverflow(page);
});

test("settings navigation opens one canonical section page at a time", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");

  await page.goto(`${APP_URL}/settings`);
  await expect(page).toHaveURL(/\/settings\/profile$/);
  const settingsLayout = page.locator("[data-settings-layout]");
  // A streamed redirect can briefly retain the incoming server layout while
  // the destination hydrates. Assert one settled layout before strict reads.
  await expect(settingsLayout).toHaveCount(1);
  await expect(settingsLayout).toHaveAttribute("data-settings-section", "profile");
  await expect(settingsLayout).toHaveAttribute("data-settings-ready", "true");
  const settingsLayoutHandle = await settingsLayout.elementHandle();
  expect(settingsLayoutHandle).not.toBeNull();
  const authenticatedShell = page.locator("[data-authenticated-product-shell]");
  const authenticatedShellHandle = await authenticatedShell.elementHandle();
  expect(authenticatedShellHandle).not.toBeNull();
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Profile" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Planning" })).toHaveCount(0);

  if (page.viewportSize()!.width >= 1024) {
    const sections = page.getByRole("complementary", { name: "Settings sections" });
    await expect(sections.locator('[data-slot="sidebar-group-label"]')).toHaveCount(0);
    await expect(sections.getByRole("link", { name: "Planning" })).toHaveAttribute(
      "href",
      "/settings/planning"
    );
    await sections.getByRole("link", { name: "Planning" }).click();
  } else {
    await page.getByRole("combobox", { name: "Settings section" }).click();
    await page.getByRole("option", { name: "Planning" }).click();
  }

  await expect(page).toHaveURL(/\/settings\/planning$/);
  await expect(settingsLayout).toHaveAttribute("data-settings-section", "planning");
  expect(
    await authenticatedShellHandle!.evaluate(
      (element) =>
        element.isConnected &&
        element === document.querySelector("[data-authenticated-product-shell]")
    )
  ).toBe(true);
  expect(
    await settingsLayoutHandle!.evaluate(
      (element) =>
        element.isConnected && element === document.querySelector("[data-settings-layout]")
    )
  ).toBe(true);
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 2, name: "Planning" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Profile" })).toHaveCount(0);
  await expect(page.locator("[data-quick-add-trigger]:visible")).toHaveCount(1);
  await expect(page.getByRole("button", { name: /Open account menu for/ })).toHaveCount(1);

  await page.goBack();
  await expect(page).toHaveURL(/\/settings\/profile$/);
  await expect(page.getByRole("heading", { level: 2, name: "Profile" })).toBeVisible();

  await page.goto(`${APP_URL}/settings/account`);
  await expect(page.getByRole("heading", { level: 2, name: "Account" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Appearance" })).toHaveCount(0);
});

// The website appearance controls are Base UI selects, so they carry a rendered
// label rather than a native value.
const APPEARANCE_LABELS = {
  system: "System",
  light: "Light",
  dark: "Dark",
  neutral: "Neutral",
  ocean: "Ocean",
  violet: "Violet",
  aurora: "Aurora",
  ember: "Ember",
  time: "Time of day"
} as const;

async function chooseAppearance(
  page: Page,
  control: Locator,
  value: keyof typeof APPEARANCE_LABELS
): Promise<void> {
  await control.click();
  await page.getByRole("option", { name: APPEARANCE_LABELS[value], exact: true }).click();
  await expect(control).toContainText(APPEARANCE_LABELS[value]);
}

test("website appearance follows the device and persists every curated theme", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One Chromium reference covers website appearance persistence and ambient paint."
  );

  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(WEB_URL);
  await expect(
    page.getByRole("heading", { level: 1, name: "Make today fit. Keep everything else close." })
  ).toBeVisible();

  const root = page.locator("html");
  const canvas = page.locator("body");
  const colorMode = page.getByRole("combobox", { name: "Color mode" });
  const visualTheme = page.getByRole("combobox", { name: "Theme", exact: true });

  await expect(colorMode).toContainText(APPEARANCE_LABELS.system);
  await expect(visualTheme).toContainText(APPEARANCE_LABELS.neutral);
  await expect(root).toHaveAttribute("data-color-mode", "system");
  await expect(root).toHaveAttribute("data-resolved-color-mode", "dark");
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#1c1917");

  await colorMode.focus();
  await chooseAppearance(page, colorMode, "light");
  await expect(colorMode).toBeFocused();
  await expect(root).toHaveAttribute("data-resolved-color-mode", "light");
  await expect(page.getByRole("status").filter({ hasText: "Light mode selected." })).toBeVisible();
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#ffffff");

  const themedBackgrounds = new Set<string>();
  const themedSelections = new Set<string>();
  for (const theme of ["ocean", "violet", "aurora", "ember"] as const) {
    await chooseAppearance(page, visualTheme, theme);
    await expect(root).toHaveAttribute("data-visual-theme", theme);
    const background = await canvas.evaluate(
      (element) => getComputedStyle(element).backgroundImage
    );
    expect(background).not.toBe("none");
    themedBackgrounds.add(background);
    const selection = await selectionPair(page, "html");
    themedSelections.add(`${selection.surface}:${selection.border}`);
    await expect(page.locator(`header [id^="uredan-${theme}-"][id$="-gradient"]`)).toHaveCount(1);
    expect(await faviconGradient(page)).toBe(theme);
  }
  expect(themedBackgrounds.size).toBe(4);
  expect(themedSelections.size).toBe(4);

  await chooseAppearance(page, colorMode, "dark");
  await chooseAppearance(page, visualTheme, "aurora");
  await page.reload();
  await expect(colorMode).toContainText(APPEARANCE_LABELS.dark);
  await expect(visualTheme).toContainText(APPEARANCE_LABELS.aurora);
  await expect(root).toHaveAttribute("data-resolved-color-mode", "dark");
  await expect(root).toHaveAttribute("data-visual-theme", "aurora");
  expect(await selectionPair(page, "html")).toEqual({
    surface: "#115e59",
    border: "#5eead4"
  });

  await chooseAppearance(page, visualTheme, "time");
  await expect(root).toHaveAttribute("data-logo-phase", /^(dawn|day|sunset|night)$/);
  const timeBackground = await canvas.evaluate(
    (element) => getComputedStyle(element).backgroundImage
  );
  expect(timeBackground).not.toBe("none");
  await expectNoDocumentOverflow(page);
  await expectNoAxeViolations(page);
  for (const control of [colorMode, visualTheme]) {
    await control.click();
    await expect(page.getByRole("option").first()).toBeVisible();
    await expectNoAxeViolations(page);
    await page.keyboard.press("Escape");
    await expect(control).toBeFocused();
  }
});

test("dark mode preserves the active mobile day summary contrast", async ({
  context,
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-mobile-375",
    "One mobile Chromium reference covers the compact day selector."
  );

  await context.addCookies([{ name: "uredan_color_mode", value: "dark", url: APP_URL }]);
  await gotoPlanner(page);

  const currentDay = page
    .getByRole("navigation", { name: "Choose a planning list" })
    .locator('button[aria-current="date"]');
  await expect(currentDay).toHaveCSS("background-color", "rgb(250, 250, 249)");
  const contrastRatio = await currentDay.locator('[aria-hidden="true"]').evaluate((summary) => {
    const button = summary.closest("button");
    if (!button) throw new Error("The active-day summary lost its button.");

    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Canvas color sampling is unavailable.");

    const background = getComputedStyle(button).backgroundColor;
    const foreground = getComputedStyle(summary).color;
    const sample = (color: string, backdrop?: string) => {
      context.clearRect(0, 0, 1, 1);
      if (backdrop) {
        context.fillStyle = backdrop;
        context.fillRect(0, 0, 1, 1);
      }
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    };
    const luminance = ([red, green, blue]: number[]) => {
      const [r, g, b] = [red, green, blue].map((channel) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };

    const backgroundLuminance = luminance(sample(background));
    const foregroundLuminance = luminance(sample(foreground, background));
    return (
      (Math.max(backgroundLuminance, foregroundLuminance) + 0.05) /
      (Math.min(backgroundLuminance, foregroundLuminance) + 0.05)
    );
  });
  expect(contrastRatio).toBeGreaterThanOrEqual(4.5);
});

test("reveals only the active desktop scroller and keeps touch native", async ({
  context,
  page
}, testInfo) => {
  test.skip(
    !["chromium-mobile-375", "chromium-desktop-1280"].includes(testInfo.project.name),
    "Chromium mobile and desktop references cover pointer-specific scrollbar styling."
  );

  await context.addCookies([{ name: "uredan_color_mode", value: "light", url: APP_URL }]);
  await gotoPlanner(page);
  const plannerScroller = page.locator("[data-planner-scroll-container]");
  const dayScrollers = page.locator('[data-slot="day-column-content"]');
  const firstDayScroller = page.locator(
    '[data-task-group="2026-07-27"] [data-slot="day-column-content"]'
  );
  const secondDayScroller = page.locator(
    '[data-task-group="2026-07-28"] [data-slot="day-column-content"]'
  );

  const scrollbarPaint = (locator: typeof plannerScroller) =>
    locator.evaluate((element) => {
      const style = getComputedStyle(element);
      const thumb = getComputedStyle(element, "::-webkit-scrollbar-thumb");
      const track = getComputedStyle(element, "::-webkit-scrollbar-track");
      return {
        color: style.getPropertyValue("scrollbar-color"),
        width: style.getPropertyValue("scrollbar-width"),
        thumb: thumb.backgroundColor,
        track: track.backgroundColor,
        transitionDuration: thumb.transitionDuration
      };
    });
  const hoverScrollerBackground = async (locator: typeof plannerScroller) => {
    const bounds = await locator.boundingBox();
    expect(bounds).not.toBeNull();
    await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height - 6, {
      steps: 3
    });
  };

  if (testInfo.project.name === "chromium-mobile-375") {
    expect(await scrollbarPaint(plannerScroller)).toMatchObject({
      color: "auto",
      width: "auto"
    });
    return;
  }

  await expect(page.locator("html")).toHaveAttribute("data-resolved-color-mode", "light");
  expect(await dayScrollers.count()).toBeGreaterThan(1);
  await expect(firstDayScroller).toHaveClass(/md:scroll-fade/);
  await expect
    .poll(() => firstDayScroller.evaluate((element) => getComputedStyle(element).maskImage))
    .not.toBe("none");
  await expect(firstDayScroller).not.toHaveAttribute("data-scrollbar-hovered");
  await expect(secondDayScroller).not.toHaveAttribute("data-scrollbar-hovered");
  await expect
    .poll(async () => (await scrollbarPaint(firstDayScroller)).thumb)
    .toBe("rgba(0, 0, 0, 0)");
  expect(await scrollbarPaint(firstDayScroller)).toEqual({
    color: "rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)",
    width: "thin",
    thumb: "rgba(0, 0, 0, 0)",
    track: "rgba(0, 0, 0, 0)",
    transitionDuration: "0.18s"
  });

  await hoverScrollerBackground(firstDayScroller);
  expect(
    await page
      .locator("[data-scrollbar-hovered]")
      .evaluateAll((elements) => elements.map((element) => element.getAttribute("data-slot")))
  ).toEqual(["day-column-content"]);
  await expect(firstDayScroller).toHaveAttribute("data-scrollbar-hovered", "true");
  await expect(secondDayScroller).not.toHaveAttribute("data-scrollbar-hovered");
  await expect(plannerScroller).not.toHaveAttribute("data-scrollbar-hovered");
  await expect
    .poll(async () => (await scrollbarPaint(firstDayScroller)).thumb)
    .not.toBe("rgba(0, 0, 0, 0)");
  await expect
    .poll(async () => (await scrollbarPaint(secondDayScroller)).thumb)
    .toBe("rgba(0, 0, 0, 0)");
  await expect
    .poll(async () => (await scrollbarPaint(plannerScroller)).thumb)
    .toBe("rgba(0, 0, 0, 0)");

  await hoverScrollerBackground(secondDayScroller);
  await expect(firstDayScroller).not.toHaveAttribute("data-scrollbar-hovered");
  await expect(secondDayScroller).toHaveAttribute("data-scrollbar-hovered", "true");
  await expect
    .poll(async () => (await scrollbarPaint(secondDayScroller)).color)
    .toBe("rgb(168, 162, 158) rgba(0, 0, 0, 0)");

  await page.mouse.move(0, 0);
  await expect(secondDayScroller).not.toHaveAttribute("data-scrollbar-hovered");
  await plannerScroller.evaluate((element) =>
    element.dispatchEvent(new Event("scroll", { bubbles: false }))
  );
  await expect(plannerScroller).toHaveAttribute("data-scrollbars-active", "true");
  await expect
    .poll(async () => (await scrollbarPaint(plannerScroller)).thumb)
    .toBe("rgb(168, 162, 158)");
  await expect(plannerScroller).not.toHaveAttribute("data-scrollbars-active");
  await expect
    .poll(async () => (await scrollbarPaint(plannerScroller)).thumb)
    .toBe("rgba(0, 0, 0, 0)");

  await context.addCookies([{ name: "uredan_color_mode", value: "dark", url: APP_URL }]);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-resolved-color-mode", "dark");
  await hoverScrollerBackground(firstDayScroller);
  await expect(firstDayScroller).toHaveAttribute("data-scrollbar-hovered", "true");
  await expect
    .poll(async () => (await scrollbarPaint(firstDayScroller)).thumb)
    .not.toBe("rgba(0, 0, 0, 0)");
  expect(await scrollbarPaint(firstDayScroller)).toMatchObject({
    color: "rgb(120, 113, 108) rgba(0, 0, 0, 0)",
    width: "thin",
    track: "rgba(0, 0, 0, 0)",
    transitionDuration: "0.18s"
  });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect
    .poll(async () => (await scrollbarPaint(firstDayScroller)).transitionDuration)
    .toBe("0s");
});

test("sign-in elevation stays neutral in light and dark modes", async ({ page }, testInfo) => {
  test.skip(
    !["chromium-mobile-375", "chromium-desktop-1280"].includes(testInfo.project.name),
    "Mobile and desktop Chromium references cover the sign-in paint correction."
  );

  const canvas = page.locator("main[data-uredan-theme-scope]");
  const panel = canvas.locator(":scope > section");

  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(`${APP_URL}/sign-in?returnTo=%2Fplanner`);
  await expect(page.getByRole("heading", { level: 1, name: "Make space for now." })).toBeVisible();
  // The streamed content can be visible before React removes its hidden staging tree.
  await expect(canvas).toHaveCount(1);
  await expect(canvas).toHaveCSS("background-color", "rgb(28, 25, 23)");
  await expect(panel).toHaveCSS("background-color", "rgb(41, 37, 36)");
  expect(await panel.evaluate((element) => getComputedStyle(element).boxShadow)).toContain(
    "rgba(0, 0, 0, 0.38)"
  );
  await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute(
    "content",
    "#1c1917"
  );
  await expectNoDocumentOverflow(page);
  await expectNoAxeViolations(page);

  await page.emulateMedia({ colorScheme: "light" });
  await expect(canvas).toHaveCSS("background-color", "rgb(250, 250, 249)");
  await expect(panel).toHaveCSS("background-color", "rgb(255, 255, 255)");
  expect(await panel.evaluate((element) => getComputedStyle(element).boxShadow)).toContain(
    "rgba(28, 25, 23, 0.1)"
  );
  await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute(
    "content",
    "#fafaf9"
  );
});

test("system is the default and explicit modes override the device preference", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One Chromium reference covers device preference changes and persistence."
  );

  await page.emulateMedia({ colorScheme: "dark" });
  await gotoAppearanceSettings(page);
  const root = page.locator("html");

  await expect(root).toHaveAttribute("data-color-mode", "system");
  await expect(root).toHaveAttribute("data-resolved-color-mode", "dark");
  await expect(root).toHaveClass(/dark/);
  await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute(
    "content",
    "#1c1917"
  );

  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveAttribute("data-resolved-color-mode", "light");
  await expect(root).not.toHaveClass(/dark/);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveAttribute("data-resolved-color-mode", "dark");

  const lightMode = page.getByRole("radio", { name: /^Light/ });
  await chooseRadio(page, /^Light/);
  await expect(page.getByRole("status").filter({ hasText: "Light mode selected." })).toBeVisible();
  await expect(lightMode).toBeFocused();
  await expect(root).toHaveAttribute("data-color-mode", "light");
  await expect(root).toHaveAttribute("data-resolved-color-mode", "light");
  await expect(root).not.toHaveClass(/dark/);

  await page.reload();
  await expect(page.getByRole("radio", { name: /^Light/ })).toBeChecked();
  await expect(root).toHaveAttribute("data-resolved-color-mode", "light");

  await page.emulateMedia({ colorScheme: "light" });
  await page.getByRole("radio", { name: /^Light/ }).focus();
  await page.keyboard.press("ArrowRight");
  const darkMode = page.getByRole("radio", { name: /^Dark/ });
  await expect(darkMode).toBeChecked();
  await expect(darkMode).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "Dark mode selected." })).toBeVisible();
  await expect(root).toHaveAttribute("data-resolved-color-mode", "dark");
});

test("ambient themes persist, pair with dark mode, and time follows the local phase", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One Chromium reference covers the complete theme persistence contract."
  );

  await gotoAppearanceSettings(page);
  const canvas = page.locator("[data-uredan-theme-scope]").first();
  const neutralBackground = await canvas.evaluate(
    (element) => getComputedStyle(element).backgroundImage
  );

  const themedBackgrounds = new Set<string>();
  const themedSelections = new Set<string>();
  for (const theme of ["Ocean", "Violet", "Aurora", "Ember"] as const) {
    await chooseRadio(page, new RegExp(`^${theme}`));
    await expect(page.getByRole("status").filter({ hasText: `${theme} selected.` })).toBeVisible();
    const background = await canvas.evaluate(
      (element) => getComputedStyle(element).backgroundImage
    );
    expect(background).not.toBe("none");
    expect(background).not.toBe(neutralBackground);
    themedBackgrounds.add(background);
    const selection = await selectionPair(page, "html");
    themedSelections.add(`${selection.surface}:${selection.border}`);
  }
  expect(themedBackgrounds.size).toBe(4);
  expect(themedSelections.size).toBe(4);

  await chooseRadio(page, /^Aurora/);
  await expect(canvas).toHaveAttribute("data-visual-theme", "aurora");
  const auroraBackground = await canvas.evaluate(
    (element) => getComputedStyle(element).backgroundImage
  );
  expect(auroraBackground).not.toBe("none");
  expect(auroraBackground).not.toBe(neutralBackground);

  const inheritedCanvas = page.locator("#inherited-theme-canvas");
  await page.evaluate(() => {
    const element = document.createElement("div");
    element.id = "inherited-theme-canvas";
    element.dataset.uredanThemeScope = "";
    document.body.append(element);
  });
  expect(
    await inheritedCanvas.evaluate((element) => getComputedStyle(element).backgroundImage)
  ).toBe(auroraBackground);
  await inheritedCanvas.evaluate((element) => element.remove());

  await chooseRadio(page, /^Dark/);
  await expect(page.getByRole("status").filter({ hasText: "Dark mode selected." })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-resolved-color-mode", "dark");
  await expect(canvas).toHaveAttribute("data-visual-theme", "aurora");
  const darkAuroraBackground = await canvas.evaluate(
    (element) => getComputedStyle(element).backgroundImage
  );
  expect(darkAuroraBackground).not.toBe("none");
  expect(darkAuroraBackground).not.toBe(auroraBackground);

  await page.reload();
  await expect(page.getByRole("radio", { name: /^Aurora/ })).toBeChecked();
  await expect(page.getByRole("radio", { name: /^Dark/ })).toBeChecked();

  await gotoPlanner(page);
  await expectAuthenticatedShellLogoGradient(page, "aurora");
  expect(await faviconGradient(page)).toBe("aurora");
  expect(await selectionPair(page, "html")).toEqual({
    surface: "#115e59",
    border: "#5eead4"
  });

  await gotoAppearanceSettings(page);

  await chooseRadio(page, /^Time of day/);
  await expect(canvas).toHaveAttribute("data-visual-theme", "time");
  await expect(canvas).toHaveAttribute("data-logo-phase", /^(dawn|day|sunset|night)$/);

  await gotoPlanner(page);
  await expect(page.locator("[data-uredan-theme-scope]").first()).toHaveAttribute(
    "data-visual-theme",
    "time"
  );
  await expect(page.locator("html")).toHaveAttribute("data-resolved-color-mode", "dark");
  await expectNoAxeViolations(page);
});

test("a failed save rolls the preview back to the last authoritative theme", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One Chromium reference covers the deterministic failure path."
  );

  await gotoAppearanceSettings(page);
  let rejectPreference: () => void = () => {};
  const failureGate = new Promise<void>((resolve) => {
    rejectPreference = resolve;
  });
  await page.route("**/api/preferences", async (route) => {
    if (route.request().method() === "PATCH") {
      await failureGate;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "Preference service unavailable." })
      });
      return;
    }
    await route.continue();
  });

  await chooseRadio(page, /^Ocean/);
  const attemptedTheme = page.getByRole("radio", { name: /^Ocean/ });
  rejectPreference();
  await expect(
    page.getByRole("alert").filter({ hasText: "Preference service unavailable." })
  ).toContainText("Preference service unavailable. Your previous appearance has been restored.");
  await expect(attemptedTheme).toBeFocused();
  await expect(page.getByRole("radio", { name: /^Neutral/ })).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-visual-theme", "neutral");
});

test("reports a failed checkout as a notification without shifting settings", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One Chromium reference covers the deterministic billing failure path."
  );
  let rejectCheckout: () => void = () => {};
  const checkoutGate = new Promise<void>((resolve) => {
    rejectCheckout = resolve;
  });
  await page.route("**/api/billing/checkout", async (route) => {
    await checkoutGate;
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: "Billing service unavailable. Try again." })
    });
  });
  await page.goto(`${APP_URL}/settings/subscription`);
  await expect(page.getByRole("heading", { level: 2, name: "Subscription" })).toBeVisible();

  const weeklyPlan = page.getByRole("article").filter({
    has: page.getByRole("heading", { name: "Weekly", exact: true })
  });
  const choosePlan = weeklyPlan.getByRole("button", { name: "Choose plan" });
  await choosePlan.focus();
  await choosePlan.click();
  await expect(weeklyPlan.getByRole("button", { name: "Opening checkout…" })).toBeDisabled();
  rejectCheckout();

  const notification = appNotification(page, /Checkout could not be opened/);
  await expect(notification).toBeVisible();
  await expect(notification).toContainText("Billing service unavailable. Try again.");
  await expect(choosePlan).toBeEnabled();
  await expect(choosePlan).toBeFocused();
});

test("a completed save reconciles the planner after navigating away", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One Chromium reference covers the delayed navigation race."
  );

  let releasePreference: () => void = () => {};
  const preferenceGate = new Promise<void>((resolve) => {
    releasePreference = resolve;
  });
  await page.route("**/api/preferences", async (route) => {
    if (route.request().method() === "PATCH") {
      await preferenceGate;
    }
    await route.continue();
  });

  await gotoAppearanceSettings(page);
  await chooseRadio(page, /^Ocean/);
  await expect(page.locator("html")).toHaveAttribute("data-visual-theme", "ocean");
  await page
    .getByRole("navigation", { name: "Primary navigation" })
    .getByRole("link", { name: "Planner" })
    .click();
  await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();

  const plannerCanvas = page.locator("[data-uredan-theme-scope]").first();
  await expect(plannerCanvas).toHaveAttribute("data-visual-theme", "neutral");
  releasePreference();
  await expect(plannerCanvas).toHaveAttribute("data-visual-theme", "ocean");
});

test("appearance changes stop transitioning when reduced motion is requested", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One Chromium reference covers the reduced-motion contract."
  );

  await page.emulateMedia({ reducedMotion: "reduce" });
  await gotoAppearanceSettings(page);
  const canvas = page.locator("[data-uredan-theme-scope]").first();
  await chooseRadio(page, /^Violet/);
  await expect(canvas).toHaveAttribute("data-visual-theme", "violet");
  await expectReducedTransition(canvas);
  // Sign out moved to the Account section when Settings split into section routes.
  await page.goto(`${APP_URL}/settings/account`);
  await expectReducedTransition(page.getByRole("button", { name: "Sign out" }));
  await expectReducedTransition(page.getByRole("button", { name: "New task", exact: false }));

  await gotoPlanner(page);
  await expectReducedTransition(
    page.getByRole("navigation", { name: "Primary navigation", exact: true }).getByRole("link", {
      name: "Planner",
      exact: true
    })
  );
  await expectReducedTransition(
    page.getByRole("button", {
      name: "Complete: Shape the day before it shapes you"
    })
  );
});

test("time theme and planner identity advance together and survive a client rerender", async ({
  context,
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One Chromium reference covers the phase-boundary scheduler."
  );

  await context.addCookies([
    { name: "uredan_color_mode", value: "light", url: APP_URL },
    { name: "uredan_visual_theme", value: "time", url: APP_URL },
    { name: "uredan_timezone", value: "UTC", url: APP_URL }
  ]);
  await page.clock.install({ time: new Date("2026-07-28T16:59:50.000Z") });
  await gotoPlanner(page);

  const root = page.locator("html");
  const canvas = page.locator("[data-uredan-theme-scope]").first();
  await expect(root).toHaveAttribute("data-logo-phase", "day");
  await expect(canvas).toHaveAttribute("data-logo-phase", "day");
  await expectAuthenticatedShellLogoGradient(page, "day");

  await page.clock.fastForward(11_000);
  await expect(root).toHaveAttribute("data-logo-phase", "sunset");
  await expect(canvas).toHaveAttribute("data-logo-phase", "sunset");
  await expectAuthenticatedShellLogoGradient(page, "sunset");

  await page.getByRole("button", { name: "Go to next week" }).click();
  await expect(canvas).toHaveAttribute("data-logo-phase", "sunset");
  await expectAuthenticatedShellLogoGradient(page, "sunset");
});
