import { expect, test } from "@playwright/test";

import {
  WEB_METADATA_URL,
  WEB_URL,
  expectNoAxeViolations,
  expectNoDocumentOverflow,
  runsQualityReferenceChecks
} from "./helpers";

test("comparison hub and a representative guide are accessible and internally linked", async ({
  page
}, testInfo) => {
  test.skip(
    !runsQualityReferenceChecks(testInfo),
    "Runs once per browser engine across mobile and desktop references."
  );

  const hubResponse = await page.goto(`${WEB_URL}/compare`, { waitUntil: "domcontentloaded" });
  expect(hubResponse?.ok()).toBe(true);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Compare Uredan with 20 ways to plan your work."
    })
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Read the comparison" })).toHaveCount(20);
  await expectNoDocumentOverflow(page);
  await expectNoAxeViolations(page);

  await page.goto(`${WEB_URL}/compare/ellie`, { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Uredan vs Ellie: which planner fits your day?"
    })
  ).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    `${WEB_METADATA_URL}/compare/ellie`
  );
  await expect(
    page.getByRole("table", { name: "Uredan and Ellie workflow comparison" })
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Open the official source" })).toHaveAttribute(
    "href",
    "https://ellieplanner.com/"
  );

  const jsonLd = await page.locator('script[type="application/ld+json"]').textContent();
  expect(() => JSON.parse(jsonLd ?? "")).not.toThrow();
  await expectNoDocumentOverflow(page);
  await expectNoAxeViolations(page);
});

test("unknown comparison slugs return a real 404", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One engine and viewport are enough to verify the static route allowlist."
  );

  const response = await page.goto(`${WEB_URL}/compare/not-a-real-product`);
  expect(response?.status()).toBe(404);
});
