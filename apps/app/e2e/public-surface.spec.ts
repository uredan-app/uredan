import { expect, test } from "@playwright/test";

import {
  APP_URL,
  WEB_METADATA_URL,
  WEB_URL,
  expectNoAxeViolations,
  expectNoDocumentOverflow,
  runsQualityReferenceChecks
} from "./helpers";

const webUrl = new URL(process.env.UREDAN_PUBLIC_WEB_URL ?? WEB_URL).origin;
const appUrl = new URL(process.env.UREDAN_PUBLIC_APP_URL ?? APP_URL).origin;
const metadataUrl = process.env.UREDAN_PUBLIC_WEB_URL ? webUrl : WEB_METADATA_URL;
const representativePaths = ["/", "/ai", "/compare", "/support", "/terms", "/privacy"];

test("every sitemap page has working internal links and canonical metadata", async ({
  page,
  request
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One browser walks the complete route graph; responsive checks run separately."
  );
  test.setTimeout(180_000);

  const sitemap = await request.get(`${webUrl}/sitemap.xml`);
  expect(sitemap.status()).toBe(200);
  const canonicalUrls = [...(await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(
    ([, url]) => url!
  );
  expect(canonicalUrls.length).toBeGreaterThanOrEqual(representativePaths.length);
  expect(new Set(canonicalUrls).size).toBe(canonicalUrls.length);

  const links = new Set<string>();
  const fragments = new Map<string, Set<string>>();
  for (const canonical of canonicalUrls) {
    const url = new URL(canonical);
    expect(url.origin).toBe(new URL(metadataUrl).origin);
    const target = `${webUrl}${url.pathname}`;
    const response = await page.goto(target, { waitUntil: "domcontentloaded" });
    expect(response?.status(), target).toBe(200);
    expect((await response!.body()).byteLength, `${target} HTML budget`).toBeLessThan(512 * 1024);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.locator("main#main-content")).toHaveCount(1);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", canonical);
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute("content", canonical);
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      "content",
      new RegExp(`^${new URL(metadataUrl).origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/`)
    );
    const title = await page.title();
    expect(title.length).toBeGreaterThan(0);
    expect(title.length, `${target} title budget`).toBeLessThanOrEqual(100);
    const description = await page.locator('meta[name="description"]').getAttribute("content");
    expect(description?.length).toBeGreaterThan(0);
    expect(description!.length, `${target} description budget`).toBeLessThanOrEqual(320);

    for (const href of await page
      .locator("a[href]")
      .evaluateAll((elements) => elements.map((element) => (element as HTMLAnchorElement).href))) {
      const destination = new URL(href);
      if (destination.origin !== webUrl) {
        if (destination.origin !== appUrl && ["http:", "https:"].includes(destination.protocol)) {
          expect(destination.hostname).not.toMatch(/(?:^|\.)(?:localhost|vercel\.app)$/);
        }
        continue;
      }
      links.add(destination.pathname);
      if (destination.hash) {
        const hashes = fragments.get(destination.pathname) ?? new Set<string>();
        hashes.add(decodeURIComponent(destination.hash.slice(1)));
        fragments.set(destination.pathname, hashes);
      }
    }
  }

  for (const pathname of links) {
    expect((await request.get(`${webUrl}${pathname}`)).status(), pathname).toBe(200);
  }
  for (const [pathname, ids] of fragments) {
    await page.goto(`${webUrl}${pathname}`, { waitUntil: "domcontentloaded" });
    for (const id of ids) {
      expect(await page.evaluate((value) => Boolean(document.getElementById(value)), id), id).toBe(
        true
      );
    }
  }
});

test("public documents preserve security, crawl and image contracts", async ({
  request
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "HTTP contracts are viewport neutral."
  );
  const home = await request.get(webUrl);
  expect(home.status()).toBe(200);
  const headers = home.headers();
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers["content-security-policy"]).toContain("base-uri 'self'");
  expect(headers["content-security-policy"]).toContain("form-action 'self'");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  if (webUrl.startsWith("https:")) {
    expect(headers["strict-transport-security"]).toMatch(/max-age=[1-9]\d*/);
    expect(headers["content-security-policy"]).toContain("upgrade-insecure-requests");
  }

  const robots = await request.get(`${webUrl}/robots.txt`);
  expect(robots.status()).toBe(200);
  expect(await robots.text()).toContain(`Sitemap: ${metadataUrl}/sitemap.xml`);
  expect(await robots.text()).toContain("Allow: /");

  for (const path of ["/opengraph-image", "/icon"]) {
    const image = await request.get(`${webUrl}${path}`);
    expect(image.status(), path).toBe(200);
    expect(image.headers()["content-type"]).toBe("image/png");
    expect((await image.body()).byteLength).toBeLessThan(1024 * 1024);
  }
  for (const pathname of [
    "/pricing",
    "/refunds",
    "/subscription-cancellation",
    "/compare/not-a-planner"
  ]) {
    expect((await request.get(`${webUrl}${pathname}`)).status(), pathname).toBe(404);
  }
});

test("public pages remain usable by keyboard and on narrow screens in both appearances", async ({
  page
}, testInfo) => {
  test.skip(
    !runsQualityReferenceChecks(testInfo),
    "Checks desktop and 375 px in both browser engines."
  );
  test.setTimeout(180_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const visitedPaths = new Set<string>();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    for (const pathname of representativePaths) {
      const response = await page.goto(`${webUrl}${pathname}`, { waitUntil: "domcontentloaded" });
      if (visitedPaths.has(pathname)) {
        // WebKit exposes a valid 304 when revalidating an already rendered document.
        expect([200, 304]).toContain(response?.status());
      } else {
        expect(response?.status()).toBe(200);
      }
      visitedPaths.add(pathname);
      // Safari's default link-navigation setting uses Option+Tab for links.
      await page.keyboard.press(testInfo.project.name.startsWith("webkit-") ? "Alt+Tab" : "Tab");
      await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.locator("main#main-content")).toBeFocused();
      await expectNoDocumentOverflow(page);
      await expectNoAxeViolations(page);
      const legal = page.getByRole("navigation", { name: "Help and legal links" });
      for (const label of ["Support", "Terms", "Privacy"]) {
        await expect(legal.getByRole("link", { name: label, exact: true })).toBeVisible();
      }
    }
  }
});

test("website calls to action enter the app and sign-in returns to public legal pages", async ({
  page
}, testInfo) => {
  test.skip(
    !runsQualityReferenceChecks(testInfo),
    "Checks native links in both browser engines and layouts."
  );
  await page.goto(webUrl, { waitUntil: "domcontentloaded" });
  const callsToAction = page
    .locator("a[href]")
    .filter({ hasText: /Start free|Sign in|Open Uredan/ });
  expect(await callsToAction.count()).toBeGreaterThan(0);
  for (const link of await callsToAction.all()) {
    expect(new URL((await link.getAttribute("href"))!, webUrl).origin).toBe(appUrl);
  }
  await page.getByRole("link", { name: "Start free", exact: true }).first().click();
  await expect(page).toHaveURL(
    new RegExp(`^${appUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:/|$)`)
  );

  // Read the sign-in document without initiating OAuth or creating an account.
  await page.goto(`${appUrl}/sign-in`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("link", { name: "terms", exact: true })).toHaveAttribute(
    "href",
    `${webUrl}/terms`
  );
  await expect(page.getByRole("link", { name: "privacy policy", exact: true })).toHaveAttribute(
    "href",
    `${webUrl}/privacy`
  );
  await page.getByRole("link", { name: "privacy policy", exact: true }).click();
  await expect(page).toHaveURL(`${webUrl}/privacy`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});
