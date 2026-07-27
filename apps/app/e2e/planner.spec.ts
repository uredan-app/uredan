import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/planner");
});

test("shows the planner and persists a Braindump task", async ({ page, isMobile }) => {
  await expect(page.getByText("Shape the day before it shapes you")).toBeVisible();

  if (isMobile) {
    await page.getByRole("button", { name: "Braindump" }).click();
  }

  const capture = page.getByPlaceholder("Capture anything");
  await capture.fill("Bring the library book");
  await capture.press("Enter");
  await expect(page.getByText("Bring the library book")).toBeVisible();

  await page.reload();
  if (isMobile) {
    await page.getByRole("button", { name: "Braindump" }).click();
  }
  await expect(page.getByText("Bring the library book")).toBeVisible();
});

test("discloses both subscription cadences", async ({ page }) => {
  await page.getByRole("button", { name: /Open account menu/ }).click();
  await page.getByRole("menuitem", { name: "Plans and billing" }).click();

  await expect(page.getByRole("dialog")).toContainText("€9.99");
  await expect(page.getByRole("dialog")).toContainText("€7.99/week");
  await expect(page.getByRole("dialog")).toContainText("€407.49 billed once yearly");
});

test("provides a focused mobile navigation model", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Mobile-only behavior");

  await expect(page.getByRole("navigation", { name: "Mobile navigation" })).toBeVisible();
  await page.getByRole("button", { name: "Braindump" }).click();
  await expect(page.getByRole("complementary", { name: "Braindump" })).toBeVisible();
  await page.getByRole("button", { name: "Planner" }).click();
  await expect(page.getByRole("region", { name: "Seven-day planner" })).toBeVisible();
});
