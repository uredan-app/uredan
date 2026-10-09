import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { mount } from "./fixture";
import { setupPanel } from "./panel-fixture";
import { linearAvailableIds as f } from "../test-fixtures/linear-available";

test("keeps the configured Planner source switch, account filters and capture complete at 375px", async ({
  page
}, testInfo) => {
  const fixture = await setupPanel(page);
  await mount(page, "planner");
  const panel = page.locator("#planner-linear-available-work");
  const tab = page.locator('[data-work-source-tab="linear"]');
  const filter = panel.getByRole("button", { name: /^Filter Linear work/ });
  const types = panel.getByRole("tablist", { name: "Linear work type" });
  for (const control of [tab, filter, ...(await types.getByRole("tab").all())])
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await filter.tap();
  const workspace = page.getByRole("combobox", { name: "Workspace", exact: true });
  const account = page.getByRole("combobox", { name: "Account", exact: true });
  expect((await workspace.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect((await account.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await workspace.tap();
  await page.getByRole("option", { name: "Synthetic workspace", exact: true }).tap();
  await account.tap();
  await expect(page.getByRole("option", { name: "Other account", exact: true })).toHaveCount(0);
  await page.getByRole("option", { name: "Synthetic account", exact: true }).tap();
  await page.keyboard.press("Escape");
  await expect(filter).toBeFocused();
  await page.locator('[data-work-source-tab="braindump"]').tap();
  await tab.tap();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await filter.tap();
  await expect(account).toContainText("Synthetic account");
  await page.keyboard.press("Escape");
  const row = panel.locator(`[data-available-work-item="${f.issue}"]`);
  await expect(row).toHaveAttribute("draggable", "false");
  const add = row.locator("button").filter({ hasText: /^Add$/ });
  expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const axe = await new AxeBuilder({ page })
    .include("#planner-linear-available-work")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(axe.violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true
  );
  await page.screenshot({ path: testInfo.outputPath("planner-375px-account-panel.png") });
  await add.tap();
  await expect.poll(() => fixture.captures.length).toBe(1);
  expect(fixture.captures[0]!.destination).toEqual({
    kind: "planner_date",
    plannedDate: "2026-10-09"
  });
  expect(fixture.unexpected).toEqual([]);
});
