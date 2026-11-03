import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import {
  APP_URL,
  expectNoAxeViolations,
  expectNoDocumentOverflow,
  runsInteractionChecks
} from "./helpers";

test.use({ serviceWorkers: "block" });

test("downloads a versioned data export from Settings -> Account with the keyboard", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await page.goto(`${APP_URL}/settings/account`);
  await expect(page.getByRole("heading", { level: 2, name: "Account" })).toBeVisible();

  const exportButton = page.getByRole("button", { name: "Download data export" });
  await expect(page.getByRole("heading", { level: 3, name: "Export your data" })).toBeVisible();
  // The existing account controls keep their place around the new export block.
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete my account" })).toBeVisible();
  await expectNoDocumentOverflow(page);

  await exportButton.focus();
  const downloadPromise = page.waitForEvent("download");
  await page.keyboard.press("Enter");
  const download = await downloadPromise;

  expect(download.suggestedFilename()).toMatch(/^uredan-export-\d{4}-\d{2}-\d{2}\.json$/);
  await expect(page.getByRole("status").filter({ hasText: "Export downloaded." })).toBeVisible();
  await expect(exportButton).toBeEnabled();
  await expect(exportButton).toBeFocused();

  const contents = JSON.parse(await readFile((await download.path())!, "utf8")) as Record<
    string,
    unknown
  >;
  expect(contents).toMatchObject({ format: "uredan.account-export", schemaVersion: 1 });
  expect(Object.keys(contents)).toEqual([
    "format",
    "schemaVersion",
    "exportedAt",
    "access",
    "profile",
    "subscription",
    "dailyPlanningSessions",
    "lists",
    "labels",
    "statusCatalogs",
    "savedViews",
    "recurrenceSeries",
    "tasks"
  ]);
  await expectNoAxeViolations(page, "main");
});

test("keeps an export failure inline and leaves the delete dialog unchanged", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await page.route("**/api/account/export", (route) =>
    route.fulfill({
      status: 429,
      headers: { "retry-after": "1800", "content-type": "application/json" },
      body: JSON.stringify({ error: "Too many account exports were requested." })
    })
  );
  await page.goto(`${APP_URL}/settings/account`);

  await page.getByRole("button", { name: "Download data export" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "Too many exports were requested. Try again in 30 minutes."
  );
  await expect(page.getByRole("button", { name: "Download data export" })).toBeEnabled();

  await page.getByRole("button", { name: "Delete my account" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete your Uredan account?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Keep account" }).click();
  await expect(dialog).toHaveCount(0);
});
