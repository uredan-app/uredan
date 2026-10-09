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
