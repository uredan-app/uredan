import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { mount, type Host } from "./fixture";
import { panelIds, setupPanel } from "./panel-fixture";
import { linearAvailableIds as f } from "../test-fixtures/linear-available";

for (const host of ["planner", "tasks"] as const satisfies readonly Host[]) {
  test(`${host} preserves scoped account filters, nested Escape and row-removal focus`, async ({
    page
  }, testInfo) => {
    const fixture = await setupPanel(page);
    await mount(page, host);
    const panel = page.locator(`#${host}-linear-available-work`);
    const filter = panel.getByRole("button", { name: /^Filter Linear work/ });
    await filter.focus();
    await page.keyboard.press("Enter");
    const workspace = page.getByRole("combobox", { name: "Workspace", exact: true });
    const account = page.getByRole("combobox", { name: "Account", exact: true });
    await expect(page.getByRole("searchbox", { name: "Search teams and projects" })).toBeFocused();
    await workspace.click();
    await page.getByRole("option", { name: "Other workspace", exact: true }).click();
    await expect.poll(() => fixture.browses.at(-1)?.get("workspaceId")).toBe(panelIds.workspace);
    await expect(panel.locator(`[data-available-work-item="${f.issue}"]`)).toHaveCount(0);
    await expect(panel.locator(`[data-available-work-item="${f.project}"]`)).toBeVisible();
    await account.click();
    await expect(page.getByRole("option", { name: "Other account", exact: true })).toBeVisible();
    await expect(page.getByRole("option", { name: "Synthetic account", exact: true })).toHaveCount(
      0
    );
    await page.keyboard.press("Escape");
    await expect(account).toBeFocused();
    await expect(workspace).toBeVisible();
    await workspace.click();
    await page.getByRole("option", { name: "Synthetic workspace", exact: true }).click();
    await account.click();
    await page.getByRole("option", { name: "Unavailable account (Needs attention)" }).click();
    await expect
      .poll(() => fixture.browses.at(-1)?.get("connectionId"))
      .toBe(panelIds.unavailableAccount);
    await expect(panel.locator("[data-available-work-item]")).toHaveCount(0);
    await account.click();
    await page.getByRole("option", { name: "Synthetic account", exact: true }).click();
    await expect.poll(() => fixture.browses.at(-1)?.get("connectionId")).toBe(f.account);
    await expect(panel.locator(`[data-available-work-item="${f.issue}"]`)).toBeVisible();
    await account.click();
    await expect(page.getByRole("listbox", { name: "Account filter" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(account).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(filter).toBeFocused();
    const search = panel.getByRole("searchbox", { name: "Search available work" });
    await search.fill("Review");
    await expect.poll(() => fixture.browses.at(-1)?.get("query")).toBe("Review");
    await page.locator('[data-work-source-tab="github"]').click();
    await page.getByRole("searchbox", { name: "Search available work" }).fill("GitHub only");
    await page.locator('[data-work-source-tab="linear"]').click();
    await expect(search).toHaveValue("Review");
    await filter.click();
    await expect(workspace).toContainText("Synthetic workspace");
    await expect(account).toContainText("Synthetic account");
    await page.keyboard.press("Escape");
    await expect(filter).toBeFocused();
    const axe = await new AxeBuilder({ page })
      .include(`#${host}-linear-available-work`)
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(axe.violations).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`${host}-multiple-account-panel.png`) });
    const add = panel
      .locator(`[data-available-work-item="${f.issue}"]`)
      .locator("button")
      .filter({ hasText: /^Add$/ });
    await add.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => fixture.captures.length).toBe(1);
    await expect(panel.locator("[data-available-work-item]")).toHaveCount(0);
    await expect(search).toBeFocused();
    expect(fixture.captures[0]!.destination).toEqual(
      host === "planner"
        ? { kind: "planner_date", plannedDate: "2026-10-09" }
        : { kind: "all_tasks" }
    );
    expect(fixture.unexpected).toEqual([]);
  });

  test(`${host} reflows at a 200 percent zoom-equivalent viewport without adding a source destination`, async ({
    page
  }, testInfo) => {
    const fixture = await setupPanel(page);
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await page.setViewportSize({ width: 640, height: 400 });
    if (host === "tasks") {
      await page.goto("/?host=tasks&seed=row&appearance=dark");
      await expect(page.locator('[data-work-source-tab="linear"]')).toBeHidden();
      await page
        .getByRole("button", { name: "View details for Existing synthetic task", exact: true })
        .click();
      await expect(page.locator("[data-task-details-dialog]")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(
        page.getByRole("button", { name: "View details for Existing synthetic task", exact: true })
      ).toBeFocused();
    } else {
      await mount(page, host, "&appearance=dark");
      const panel = page.locator("#planner-linear-available-work");
      const filter = panel.getByRole("button", { name: /^Filter Linear work/ });
      await filter.click();
      const account = page.getByRole("combobox", { name: "Account", exact: true });
      expect((await account.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await account.click();
      await expect(page.getByRole("listbox", { name: "Account filter" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(account).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(filter).toBeFocused();
      await expect(panel.locator(`[data-available-work-item="${f.issue}"]`)).toBeVisible();
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`${host}-640px-dark-reflow.png`) });
    expect(fixture.captures).toEqual([]);
    expect(fixture.unexpected).toEqual([]);
  });
}
