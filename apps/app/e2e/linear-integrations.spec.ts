import { expect, test, type Page } from "@playwright/test";

import type {
  LinearClientAccounts,
  LinearClientScope
} from "../src/lib/linear-integrations-client";
import {
  linearAccountId,
  linearSettingsAccount,
  linearSettingsAccounts,
  linearSettingsScope,
  linearSettingsCatalog,
  linearTeamId,
  linearOtherTeamId,
  linearProjectId
} from "../test-fixtures/linear-settings";
import { APP_URL, expectNoAxeViolations, expectNoDocumentOverflow } from "./helpers";

test.use({ serviceWorkers: "block" });
const sectionSelector = 'section[aria-labelledby="linear-integrations-heading"]';

async function fixture(page: Page, initial: LinearClientAccounts = linearSettingsAccounts) {
  let accounts = structuredClone(initial);
  const scopes = new Map(
    accounts.accounts.map((account) => [
      account.id,
      {
        ...structuredClone(linearSettingsScope),
        accountId: account.id,
        workspaceId: account.workspaceId
      }
    ])
  );
  const writes: { method: string; path: string; body: unknown }[] = [];
  let failPause = false;
  await page.route("**/api/integrations/linear/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const parts = url.pathname.split("/");
    const accountId = parts[5];
    const scope = scopes.get(accountId!);
    let result: unknown;
    let status = 200;
    if (url.pathname.endsWith("/accounts")) result = accounts;
    else if (url.pathname.endsWith("/catalog") && scope)
      result = {
        ...linearSettingsCatalog,
        accountId,
        scopeVersion: scope.scopeVersion,
        grantRevision: scope.grantRevision,
        selectedTeams: scope.selectedScope.teams
          .map(({ teamId }) => linearSettingsCatalog.teams.find((team) => team.id === teamId))
          .filter(Boolean),
        selectedProjects: scope.selectedScope.teams.some(({ projectIds }) =>
          projectIds?.includes(linearProjectId)
        )
          ? [linearSettingsCatalog.projects[0]]
          : []
      };
    else if (url.pathname.endsWith("/scope") && request.method() === "GET" && scope)
      result = { ...scope, available: accounts.available, readOnly: accounts.readOnly };
    else if (
      (url.pathname.endsWith("/scope") || url.pathname.endsWith("/pause")) &&
      request.method() === "PUT" &&
      scope
    ) {
      const body = request.postDataJSON();
      writes.push({ method: request.method(), path: url.pathname, body });
      if (failPause && url.pathname.endsWith("/pause")) {
        status = 503;
        result = { error: "Private provider content is never shown" };
      } else {
        expect(body.expectedScopeVersion).toBe(scope.scopeVersion);
        expect(body.expectedGrantRevision).toBe(scope.grantRevision);
        if (url.pathname.endsWith("/scope")) scope.selectedScope = body.selectedScope;
        else scope.paused = body.paused;
        scope.scopeVersion += 1;
        accounts = {
          ...accounts,
          accounts: accounts.accounts.map((account) =>
            account.id === accountId
              ? {
                  ...account,
                  scopeVersion: scope.scopeVersion,
                  selectedTeamCount: scope.selectedScope.teams.length,
                  state: scope.paused ? "paused" : "stale"
                }
              : account
          )
        };
        result = { ...scope, available: accounts.available, readOnly: accounts.readOnly };
      }
    } else if (request.method() === "DELETE" && scope) {
      writes.push({ method: request.method(), path: url.pathname, body: null });
      accounts = { ...accounts, accounts: accounts.accounts.filter(({ id }) => id !== accountId) };
      result = { disconnected: true, remoteRevocation: "unconfirmed" };
    } else {
      status = 404;
      result = { error: "Unavailable fixture operation" };
    }
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(result) });
  });
  return {
    writes,
    scope: () => scopes.get(linearAccountId)! as LinearClientScope,
    setReadOnly: () => {
      accounts = { ...accounts, available: false, readOnly: true };
    },
    setFailPause: () => {
      failPause = true;
    }
  };
}

async function open(page: Page) {
  await page.goto(`${APP_URL}/settings/integrations`);
  const section = page.locator(sectionSelector);
  await expect(section.getByRole("heading", { name: "Linear", exact: true })).toHaveCount(1);
  await section.getByRole("button", { name: "Reload accounts", exact: true }).click();
  await expect(
    section.getByRole("heading", { name: "Synthetic workspace", exact: true })
  ).toBeVisible();
  return section;
}

test("configures Linear teams and projects inline, saves reviewed scope, pauses and disconnects locally", async ({
  page
}, testInfo) => {
  const data = await fixture(page);
  const section = await open(page);
  await expect(section.getByText("Issue creation unavailable", { exact: true })).toBeVisible();
  await expect(section.getByRole("button", { name: "Allow reviewed issue creation" })).toHaveCount(
    0
  );
  const resources = section.getByRole("button", { name: "Resources", exact: true });
  await resources.click();
  await expect(section.getByRole("heading", { name: "Choose Linear resources" })).toBeFocused();
  const product = section.getByRole("checkbox", { name: "Product", exact: true });
  if (testInfo.project.use.hasTouch) await product.tap();
  else {
    await product.check();
    await expect(product).toBeFocused();
  }
  await expect(product).toBeChecked();
  const engineering = section.getByRole("region", { name: "Resources for Engineering" });
  await engineering
    .getByRole("checkbox", { name: "Choose specific projects", exact: true })
    .check();
  await engineering.getByRole("checkbox", { name: "Release planning", exact: true }).check();
  await engineering
    .getByRole("checkbox", { name: "Include issues without a project", exact: true })
    .uncheck();
  await expectNoDocumentOverflow(page);
  await expectNoAxeViolations(page, sectionSelector);
  await page.screenshot({
    path: testInfo.outputPath("linear-resource-selection.png"),
    fullPage: true
  });
  await section.getByRole("button", { name: "Save resources" }).click();
  await expect(section.getByRole("button", { name: "Resources", exact: true })).toBeFocused();
  expect(data.writes[0]?.body).toEqual({
    expectedScopeVersion: 1,
    expectedGrantRevision: 2,
    selectedScope: {
      teams: [
        { teamId: linearTeamId, projectIds: [linearProjectId], includeUnprojected: false },
        { teamId: linearOtherTeamId, projectIds: null, includeUnprojected: true }
      ]
    }
  });
  await section.getByRole("button", { name: "Resources", exact: true }).click();
  await expect(
    section.getByRole("checkbox", { name: "Release planning", exact: true })
  ).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(section.getByRole("button", { name: "Resources", exact: true })).toBeFocused();
  await section.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(section.getByRole("button", { name: "Resume", exact: true })).toBeEnabled();
  await section.getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Disconnect Linear?" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(section.getByRole("button", { name: "Disconnect", exact: true })).toBeFocused();
  expect(data.writes.filter(({ method }) => method === "DELETE")).toHaveLength(0);
  await section.getByRole("button", { name: "Disconnect", exact: true }).click();
  await page.getByRole("button", { name: "Disconnect account", exact: true }).click();
  await expect(section.getByText("No Linear accounts connected.")).toBeVisible();
  await expect(section.getByRole("heading", { name: "Linear", exact: true })).toBeFocused();
  expect(data.writes.map(({ method }) => method)).toEqual(["PUT", "PUT", "DELETE"]);
  await expectNoDocumentOverflow(page);
});

test("isolates account failures and keeps pause and disconnect available while read-only", async ({
  page
}, testInfo) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  const otherId = "a2000000-0000-4000-8000-000000000002";
  const data = await fixture(page, {
    ...linearSettingsAccounts,
    accounts: [
      linearSettingsAccount,
      {
        ...linearSettingsAccount,
        id: otherId,
        workspaceId: "a3000000-0000-4000-8000-000000000002",
        workspaceName: "Other workspace",
        label: "Other user",
        health: "reauthorization_required"
      }
    ]
  });
  data.setFailPause();
  const section = await open(page);
  const account = section
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: "Synthetic workspace", exact: true }) });
  const other = section
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: "Other workspace", exact: true }) });
  await account.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(account.getByRole("alert")).toBeVisible();
  await expect(section.getByText("Private provider content is never shown")).toHaveCount(0);
  await expect(other.getByRole("button", { name: "Reconnect", exact: true })).toBeEnabled();
  data.setReadOnly();
  await section.getByRole("button", { name: "Reload accounts", exact: true }).click();
  await expect(section.getByRole("button", { name: "Add another Linear account" })).toBeDisabled();
  await expect(account.getByRole("button", { name: "Pause", exact: true })).toBeEnabled();
  await expect(account.getByRole("button", { name: "Disconnect", exact: true })).toBeEnabled();
  await expect(other.getByRole("button", { name: "Reconnect", exact: true })).toBeDisabled();
  await account.getByRole("button", { name: "Resources", exact: true }).click();
  await expect(account.getByRole("button", { name: "Save resources" })).toBeDisabled();
  await expectNoAxeViolations(page, sectionSelector);
  await page.screenshot({ path: testInfo.outputPath("linear-read-only-dark.png"), fullPage: true });
  await expectNoDocumentOverflow(page);
});

test("reflows Linear resource selection at a 200 percent zoom-equivalent viewport", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference checks the viewport produced by 200 percent zoom."
  );
  await page.setViewportSize({ width: 640, height: 400 });
  await fixture(page);
  const section = await open(page);
  await section.getByRole("button", { name: "Resources", exact: true }).click();
  await expect(section.getByRole("checkbox", { name: "Engineering", exact: true })).toBeVisible();
  await expectNoDocumentOverflow(page);
});
