import { instant } from "@next/playwright";
import { expect, test } from "@playwright/test";

import { gotoPlanner, gotoWebsite, isCompactLayout } from "./helpers";

test.skip(
  process.env.UREDAN_E2E_SERVER_MODE !== "development",
  "Next.js exposes the instant-navigation testing API automatically in development."
);

test("keeps Planner-to-Tasks navigation instant", async ({ page }) => {
  await gotoPlanner(page);

  const compactLayout = isCompactLayout(page);
  const shell = page.locator("[data-authenticated-product-shell]");
  const navigation = page.getByRole("navigation", {
    name: compactLayout ? "Mobile navigation" : "Primary navigation"
  });
  await shell.evaluate((element) => element.setAttribute("data-shell-instance", "persistent"));
  await navigation.evaluate((element) =>
    element.setAttribute("data-navigation-instance", "persistent")
  );

  await instant(page, async () => {
    await navigation.getByRole("link", { name: "Tasks" }).click();
    await page.waitForURL((url) => url.pathname === "/tasks/today");
    await expect(shell).toHaveAttribute("data-shell-instance", "persistent");
    await expect(navigation).toHaveAttribute("data-navigation-instance", "persistent");

    const routeSurfaceHandle = await page.waitForFunction((isCompact) => {
      const loading = document.querySelector<HTMLElement>('main[aria-label="Loading Tasks"]');
      if (loading) {
        const regionCount = (name: string) =>
          loading.querySelectorAll(`[data-loading-region="${name}"]`).length;
        const regionVisible = (name: string) => {
          const region = loading.querySelector<HTMLElement>(`[data-loading-region="${name}"]`);
          return region ? region.getClientRects().length > 0 : false;
        };
        return {
          phase: "loading",
          appHeader: regionCount("app-header"),
          content: regionCount("task-library-content"),
          mobileNavigation: regionCount("mobile-navigation"),
          braindump: regionCount("tasks-braindump"),
          braindumpVisible: regionVisible("tasks-braindump"),
          libraryNavigation: regionCount("task-library-navigation"),
          libraryNavigationVisible: regionVisible("task-library-navigation"),
          compact: isCompact
        };
      }

      return document.querySelector('[data-tasks-ready="true"]') ? { phase: "ready" } : null;
    }, compactLayout);
    const routeSurface = await routeSurfaceHandle.jsonValue();
    if (!routeSurface)
      throw new Error("The Tasks route did not expose a loading or ready surface.");

    if (routeSurface.phase === "loading") {
      expect(routeSurface).toEqual({
        phase: "loading",
        appHeader: 0,
        content: 1,
        mobileNavigation: 0,
        braindump: 1,
        braindumpVisible: !compactLayout,
        libraryNavigation: 1,
        libraryNavigationVisible: !compactLayout,
        compact: compactLayout
      });
    } else {
      expect(routeSurface).toEqual({ phase: "ready" });
    }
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
