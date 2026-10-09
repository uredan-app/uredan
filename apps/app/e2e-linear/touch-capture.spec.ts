import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "@playwright/test";
import { mount, setup } from "./fixture";
import { linearAvailableIds as f } from "../test-fixtures/linear-available";

test("keeps Planner capture and optional task inspection usable by touch without native drag or page overflow", async ({
  page
}, testInfo) => {
  const fixture = await setup(page);
  await mount(page, "planner");
  const row = page.locator(
    `#planner-linear-available-work [data-available-work-item="${f.issue}"]`
  );
  await expect(row).toHaveAttribute("draggable", "false");
  await row.locator("button").filter({ hasText: /^Add$/ }).tap();
  await expect.poll(() => fixture.captures.length).toBe(1);
  expect(fixture.captures[0]!.destination).toEqual({
    kind: "planner_date",
    plannedDate: "2026-10-09"
  });
  const view = page.getByRole("button", { name: "View task", exact: true });
  await view.tap();
  const details = page.locator("[data-task-details-dialog]");
  await expect(details).toBeVisible();
  await expect(details).toContainText("Canonical captured task");
  const source = details.getByRole("region", { name: "Linear sources" });
  const sourceLink = source.getByRole("link");
  await expect(sourceLink).toHaveAttribute("href", "https://linear.app/synthetic/issue/SYN-42");
  await sourceLink.scrollIntoViewIfNeeded();
  await expect(source).toContainText("owner@example.test · work@example.test");
  expect((await sourceLink.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await source.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await expect(view).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("planner-confirmed-task-touch.png") });
  await details.getByRole("button", { name: "Back", exact: true }).tap();
  await expect(details).toHaveCount(0);
  await expect(page.locator('[data-work-source-tab="linear"]')).toBeFocused();
  expect(fixture.captures).toHaveLength(1);
  expect(fixture.reads).toHaveLength(2);
  expect(fixture.sourceReads).toHaveLength(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true
  );
  expect(fixture.unexpected).toEqual([]);
});

for (const host of ["planner", "tasks"] as const) {
  test(`${host} local source confirmation and Undo remain usable at 375px with dark reduced motion`, async ({
    page
  }, testInfo) => {
    const fixture = await setup(page);
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    if (host === "tasks") {
      // Tasks keeps its desktop source rail hidden at this width. Retained
      // source actions belong to the existing mobile task-details journey.
      await page.goto("/?host=tasks&seed=row&linearEnabled=false&appearance=dark");
      await page
        .getByRole("button", { name: "View details for Existing synthetic task", exact: true })
        .tap();
    } else {
      await mount(page, host, "&appearance=dark");
      await page
        .locator(`#${host}-linear-available-work [data-available-work-item="${f.issue}"]`)
        .locator("button")
        .filter({ hasText: /^Add$/ })
        .tap();
      await page.getByRole("button", { name: "View task", exact: true }).tap();
    }
    const details = page.locator("[data-task-details-dialog]");
    const unlink = details.getByRole("button", { name: "Unlink", exact: true });
    await unlink.scrollIntoViewIfNeeded();
    expect((await unlink.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await unlink.tap();
    const review = page.getByRole("alertdialog");
    for (const label of ["Keep linked", "Unlink task"])
      expect(
        (await review.getByRole("button", { name: label, exact: true }).boundingBox())!.height
      ).toBeGreaterThanOrEqual(44);
    expect(await review.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true
    );
    const accessibility = await new AxeBuilder({ page })
      .include('[role="alertdialog"]')
      .exclude("[data-base-ui-focus-guard]")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(accessibility.violations).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`${host}-unlink-review-touch-dark.png`) });
    await review.getByRole("button", { name: "Unlink task", exact: true }).tap();
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    expect((await undo.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await undo.tap();
    await expect(unlink).toBeFocused();
    await expect(
      details.getByRole("region", { name: "Linear sources" }).getByRole("link")
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);
    expect(fixture.detaches).toEqual([]);
    expect(fixture.unexpected).toEqual([]);
  });
}
