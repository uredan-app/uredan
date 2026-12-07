import { expect, test } from "@playwright/test";

import {
  APP_URL,
  WEB_URL,
  expectNoAxeViolations,
  expectNoDocumentOverflow,
  gotoPlanner
} from "./helpers";

// Exercise the documented script/event boundary without posting feedback or
// depending on UIER availability or a reviewer's third-party session.
const feedbackRuntime = `
  if (document.currentScript.dataset.uierMode === 'feedback') {
    const form = document.createElement('div');
    form.setAttribute('role', 'dialog');
    form.setAttribute('aria-label', 'UIER feedback test');
    form.style.cssText = 'position:fixed;top:60px;right:10px;z-index:9999;background:white;padding:10px';
    form.innerHTML = '<button type="button">Close feedback</button>';
    const open = () => {
      document.body.appendChild(form);
      form.querySelector('button').focus();
    };
    form.querySelector('button').onclick = () => form.remove();
    window.addEventListener('uier:open-feedback', open);
    open();
  }
`;

test.use({ serviceWorkers: "block" });

test.beforeEach(({ page }, testInfo) => {
  test.skip(
    !["chromium-desktop-1280", "chromium-mobile-375"].includes(testInfo.project.name),
    "The desktop keyboard and 375 px touch references cover this script adapter."
  );
  page.setDefaultTimeout(15_000);
});

test("UIER opens and reopens feedback from the profile menu without losing planner context", async ({
  page
}, testInfo) => {
  let feedbackLoads = 0;
  await page.route("https://uier.io/toolbar.js", async (route) => {
    if (await page.locator("#uredan-uier-feedback").count()) feedbackLoads += 1;
    await route.fulfill({ contentType: "application/javascript", body: feedbackRuntime });
  });
  await gotoPlanner(page);
  const url = page.url();
  const trigger = page.getByRole("button", { name: /Open account menu/ });
  const menuItem = page.getByRole("menuitem", { name: "Give feedback", exact: true });
  const openFeedback = async () => {
    if (testInfo.project.name.includes("mobile")) {
      await trigger.tap();
      await menuItem.tap();
    } else {
      await trigger.focus();
      await trigger.press("Enter");
      await expect(page.getByRole("menuitem", { name: "Settings", exact: true })).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(menuItem).toBeFocused();
      await menuItem.press("Enter");
    }
  };

  await trigger.click();
  // Scan the settled menu rather than its opening opacity transition.
  await expect(page.getByRole("menu")).toHaveCSS("opacity", "1");
  await expectNoAxeViolations(page, '[data-slot="dropdown-menu-content"]');
  await expectNoDocumentOverflow(page);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();

  await openFeedback();
  const form = page.getByRole("dialog", { name: "UIER feedback test" });
  await expect(form).toBeVisible();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(form.getByRole("button", { name: "Close feedback" })).toBeFocused();
  await expect(page).toHaveURL(url);
  await expect(page.locator("#uredan-uier-feedback")).toHaveAttribute(
    "data-uier-project",
    "8WJzlra5SC8zR3J_vliGb"
  );
  await form.getByRole("button", { name: "Close feedback" }).click();
  await openFeedback();
  await expect(form).toBeVisible();
  expect(feedbackLoads).toBe(1);
  await form.getByRole("button", { name: "Close feedback" }).click();

  await trigger.click();
  await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(`${APP_URL}/settings/profile`);
  await openFeedback();
  await expect(form).toBeVisible();
  // The mock planner's Settings action loads a new document. Its first
  // feedback request must bootstrap again, while repeated opens above reuse it.
  expect(feedbackLoads).toBe(2);
});

test("UIER retries feedback after a failed script load and deduplicates pending requests", async ({
  page
}) => {
  let feedbackLoads = 0;
  let release: (() => void) | undefined;
  await page.route("https://uier.io/toolbar.js", async (route) => {
    if (!(await page.locator("#uredan-uier-feedback").count())) {
      await route.fulfill({ contentType: "application/javascript", body: "" });
      return;
    }
    feedbackLoads += 1;
    if (feedbackLoads === 1) {
      await route.abort();
      return;
    }
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    await route.fulfill({ contentType: "application/javascript", body: feedbackRuntime });
  });
  await gotoPlanner(page);
  const activate = async () => {
    await page.getByRole("button", { name: /Open account menu/ }).click();
    await page.getByRole("menuitem", { name: "Give feedback", exact: true }).click();
  };
  await activate();
  await expect(page.getByText("Feedback could not be loaded", { exact: true })).toBeVisible();
  await expect(page.locator("#uredan-uier-feedback")).toHaveCount(0);
  await activate();
  await expect.poll(() => feedbackLoads).toBe(2);
  await activate();
  await expect(page.locator("#uredan-uier-feedback")).toHaveCount(1);
  expect(feedbackLoads).toBe(2);
  release?.();
  await expect(page.getByRole("dialog", { name: "UIER feedback test" })).toBeVisible();
});

test("loads the correct UIER project only on each configured origin", async ({ page }) => {
  let toolbarRequests = 0;
  await page.route("https://uier.io/toolbar.js", (route) => {
    toolbarRequests += 1;
    return route.fulfill({ contentType: "application/javascript", body: "" });
  });
  for (const [url, project] of [
    [APP_URL, "8WJzlra5SC8zR3J_vliGb"],
    [WEB_URL, "NeT04bGmMYI3zzkaEG5_L"]
  ] as const) {
    const requestsBeforeNavigation = toolbarRequests;
    const configured = new URL(url);
    if (url === APP_URL) configured.pathname = "/sign-in";
    const response = await page.goto(configured.href, { waitUntil: "domcontentloaded" });
    expect(response?.headers()["content-security-policy"]).toContain("https://uier.io");
    const script = page.locator('script[src="https://uier.io/toolbar.js"]');
    await expect(script).toHaveCount(1);
    await expect(script).toHaveAttribute("data-uier-project", project);
    await expect(script).toHaveAttribute("data-nscript", "afterInteractive");

    await expect.poll(() => toolbarRequests).toBe(requestsBeforeNavigation + 1);
    const alias = new URL(configured);
    // Next.js serves its dev assets to loopback subdomains as well as localhost.
    alias.hostname = "review-alias.localhost";
    const aliasResponse = await page.goto(alias.href, { waitUntil: "domcontentloaded" });
    expect(aliasResponse?.ok()).toBe(true);
    expect(new URL(page.url()).origin).toBe(alias.origin);
    if (url === APP_URL) {
      await expect(page.locator("html")).toHaveAttribute("data-resolved-color-mode", "light");
    } else {
      const colorMode = page.getByRole("combobox", { name: "Color mode" });
      await colorMode.click();
      await expect(colorMode).toHaveAttribute("aria-expanded", "true");
    }
    await expect(script).toHaveCount(0);
    expect(toolbarRequests).toBe(requestsBeforeNavigation + 1);
  }
});
