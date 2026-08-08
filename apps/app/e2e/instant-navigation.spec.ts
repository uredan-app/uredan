import { instant } from "@next/playwright";
import { expect, test } from "@playwright/test";

import { gotoPlanner, gotoWebsite, isCompactLayout } from "./helpers";

test.skip(
  process.env.UREDAN_E2E_SERVER_MODE !== "development",
  "Next.js exposes the instant-navigation testing API automatically in development."
);

test("keeps Planner-to-Tasks navigation instant", async ({ page }) => {
  await gotoPlanner(page);

  const shell = page.locator("[data-authenticated-product-shell]");
  const navigation = page.getByRole("navigation", {
    name: isCompactLayout(page) ? "Mobile navigation" : "Primary navigation"
  });
  await shell.evaluate((element) => element.setAttribute("data-shell-instance", "persistent"));
  await navigation.evaluate((element) =>
    element.setAttribute("data-navigation-instance", "persistent")
  );

  await instant(page, async () => {
    await navigation.getByRole("link", { name: "Tasks" }).click();
    await page.waitForURL((url) => url.pathname === "/tasks/today");
    const loading = page.getByRole("main", { name: "Loading Tasks" });
    await expect(loading).toBeVisible();
    await expect(shell).toHaveAttribute("data-shell-instance", "persistent");
    await expect(navigation).toHaveAttribute("data-navigation-instance", "persistent");
    await expect(loading.locator('[data-loading-region="app-header"]')).toHaveCount(0);
    await expect(loading.locator('[data-loading-region="task-library-content"]')).toBeVisible();
    if (isCompactLayout(page)) {
      await expect(loading.locator('[data-loading-region="mobile-navigation"]')).toHaveCount(0);
    } else {
      await expect(loading.locator('[data-loading-region="tasks-braindump"]')).toBeVisible();
      await expect(
        loading.locator('[data-loading-region="task-library-navigation"]')
      ).toBeVisible();
    }
    await expect(page.locator('[data-tasks-ready="true"]')).toHaveCount(0);
  });

  await expect(page.locator('[data-tasks-ready="true"]')).toBeVisible();
  await expect(shell).toHaveAttribute("data-shell-instance", "persistent");
  await expect(navigation).toHaveAttribute("data-navigation-instance", "persistent");
});

test("renders static comparison navigation instantly", async ({ page }) => {
  test.skip(isCompactLayout(page), "The website primary navigation is desktop-only.");
  await gotoWebsite(page);

  await instant(page, async () => {
    await page
      .getByRole("navigation", { name: "Primary navigation" })
      .getByRole("link", { name: "Compare", exact: true })
      .click();
    await page.waitForURL((url) => url.pathname === "/compare");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Compare Uredan with 20 ways to plan your work."
      })
    ).toBeVisible();
  });
});
