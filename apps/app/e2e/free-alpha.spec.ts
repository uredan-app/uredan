import { expect, test } from "@playwright/test";
import {
  APP_URL,
  WEB_URL,
  expectNoAxeViolations,
  expectNoDocumentOverflow,
  gotoPlanner,
  gotoWebsite
} from "./helpers";

test("offers the free alpha without pricing or payment destinations", async ({ page }) => {
  await gotoWebsite(page);
  await expect(page.getByRole("link", { name: "Pricing", exact: true })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(/Stripe|€9\.99|€407\.49|subscription/i);
  await expectNoDocumentOverflow(page);
  await expectNoAxeViolations(page);
  for (const path of ["/refunds", "/subscription-cancellation"]) {
    expect((await page.goto(`${WEB_URL}${path}`))?.status()).toBe(404);
  }
  await gotoPlanner(page);
  const account = page.getByRole("button", { name: /Open account menu/ });
  await account.click();
  await expect(page.getByRole("menuitem", { name: /billing|pricing|subscription/i })).toHaveCount(
    0
  );
  await page.keyboard.press("Escape");
  await page.goto(`${APP_URL}/settings/profile`);
  await expect(page.getByRole("heading", { name: "Profile", exact: true })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(/Stripe|subscription|pricing/i);
  await expectNoDocumentOverflow(page);
  await expectNoAxeViolations(page);
  await page.goto(`${APP_URL}/settings/subscription`);
  await expect(page).toHaveURL(`${APP_URL}/settings/profile`);
  for (const path of ["/api/billing/checkout", "/api/billing/portal", "/api/billing/webhook"]) {
    expect((await page.request.post(`${APP_URL}${path}`)).status()).toBe(404);
  }
});
