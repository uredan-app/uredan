import { test, expect } from "@playwright/test";
import { mount, setup } from "./fixture";
import { linearAvailableIds as f } from "../test-fixtures/linear-available";

test("keeps Planner capture usable by touch without native drag or page overflow", async ({
  page
}) => {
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
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true
  );
  expect(fixture.unexpected).toEqual([]);
});
