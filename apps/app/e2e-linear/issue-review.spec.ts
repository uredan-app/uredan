import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { z } from "zod";
import {
  linearPreparedReviewV2 as linearPreparedReview,
  linearReviewAccounts,
  linearReviewCatalog,
  linearReviewScope,
  reviewIds as f
} from "../test-fixtures/linear-issue-review";
import { setup, type Host } from "./fixture";
import { linearTaskSourceFixture } from "../test-fixtures/linear-task-sources";
import type { LinearIssueOperation } from "../src/lib/linear-issue-publication-client";

const reviewInput = z
  .object({
    provider: z.literal("linear"),
    taskId: z.uuid(),
    taskVersion: z.number().int().nonnegative(),
    connectionId: z.uuid(),
    teamId: z.uuid(),
    projectId: z.uuid().nullable(),
    fields: z
      .object({ title: z.string().min(1).max(360), description: z.string().max(4000) })
      .strict()
  })
  .strict();
const publishInput = reviewInput
  .extend({
    operationId: z.uuid(),
    reviewHandle: z.string().min(32).max(4096),
    confirmation: z
      .object({
        reviewDigest: z.string().regex(/^[a-f0-9]{64}$/),
        contentDigest: z.string().regex(/^[a-f0-9]{64}$/),
        effect: z.literal("creates_visible_issue_may_notify")
      })
      .strict()
  })
  .strict();

async function reviewFixture(page: Page) {
  const base = await setup(page);
  const accounts = linearReviewAccounts();
  const scope = linearReviewScope();
  const catalog = linearReviewCatalog();
  const preparations: z.output<typeof reviewInput>[] = [];
  const accountReads: string[] = [];
  const consent: string[] = [];
  const state = { error: false, unknownSources: false };
  await page
    .context()
    .route("**/api/integrations/linear/accounts/*/issue-permission", async (route) => {
      const request = route.request();
      expect(new URL(request.url()).pathname).toBe(
        `/api/integrations/linear/accounts/${f.account}/issue-permission`
      );
      expect(request.method()).toBe("POST");
      expect(request.postData() ?? "").toBe("");
      consent.push(new URL(request.url()).pathname);
      return route.fulfill({
        contentType: "text/html",
        body: "<p>Synthetic permission handoff</p>"
      });
    });
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (
      path === `/api/task-system/tasks/${f.task}/external-source/v2` &&
      request.method() === "GET"
    )
      return route.fulfill({
        status: state.unknownSources ? 503 : 200,
        json: { taskId: f.task, sources: [] }
      });
    if (path === "/api/integrations/linear/accounts") {
      accountReads.push(path);
      return route.fulfill({ json: accounts });
    }
    if (path === `/api/integrations/linear/accounts/${f.account}/scope`)
      return route.fulfill({ json: scope });
    if (path === `/api/integrations/linear/accounts/${f.account}/catalog`)
      return route.fulfill({ json: catalog });
    if (path === `/api/task-system/tasks/${f.task}/external-issue-review-v2`) {
      expect(request.method()).toBe("POST");
      const input = reviewInput.parse(request.postDataJSON());
      expect(input.taskId).toBe(f.task);
      preparations.push(input);
      return route.fulfill(
        state.error
          ? { status: 409, json: { error: "Private synthetic provider error" } }
          : {
              json: {
                ...linearPreparedReview(input),
                creationPermission: accounts.accounts[0]!.issueCreateGranted
                  ? "granted"
                  : "required"
              }
            }
      );
    }
    return route.fallback();
  });
  return {
    ...base,
    accounts,
    scope,
    catalog,
    preparations,
    accountReads,
    consent,
    reviewState: state
  };
}
async function openTask(page: Page, host: Host, query = "") {
  await page.goto(`/?host=${host}&seed=review${query}`);
  const surface =
    host === "tasks"
      ? page.locator(`[data-task-library-task="${f.task}"]`)
      : page.getByRole("complementary", { name: "Braindump", exact: true });
  const origin = surface.getByRole("button", {
    name: "View details for Existing synthetic task",
    exact: true
  });
  await origin.click();
  const details = page.locator("[data-task-details-dialog]");
  await expect(details).toBeVisible();
  await expect(details.locator("[data-task-inspector-close]")).toBeFocused();
  return { details, origin };
}

async function resultFixture(page: Page) {
  const fixture = await reviewFixture(page);
  const source = { ...linearTaskSourceFixture(), relationshipMode: "attached" as const };
  const operation: LinearIssueOperation = {
    provider: "linear",
    taskId: f.task,
    operationId: f.project,
    status: "checking_creation",
    issue: null,
    linkedSourceId: null,
    recordedAt: "2026-10-10T00:00:00.000Z"
  };
  const state = {
    operation,
    error: false,
    nullPending: false,
    linked: false,
    exactReads: 0,
    recoveries: [] as string[]
  };
  await page.route("**/api/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (path === `/api/task-system/tasks/${f.task}/external-issues/pending`)
      return route.fulfill({
        json: {
          provider: "linear",
          taskId: f.task,
          operation: state.nullPending ? null : state.operation
        }
      });
    if (path === `/api/task-system/tasks/${f.task}/external-issues/operations/${f.project}`) {
      expect(request.method()).toBe("GET");
      state.exactReads++;
      return route.fulfill({
        status: state.error ? 503 : 200,
        json: state.error ? {} : state.operation
      });
    }
    if (
      path === `/api/task-system/tasks/${f.task}/external-issues/operations/${f.project}/recover`
    ) {
      expect(request.method()).toBe("POST");
      expect(request.postDataJSON()).toEqual({});
      state.recoveries.push(path);
      if (state.error) return route.fulfill({ status: 503, json: {} });
      if (state.operation.status === "checking_creation")
        state.operation = {
          ...state.operation,
          status: "link_pending",
          issue: {
            issueId: f.issue,
            workspaceId: f.workspace,
            teamId: f.team,
            projectId: null,
            issueIdentifier: source.identifier!,
            issueUrl: source.externalHref!
          }
        };
      else {
        state.linked = true;
        state.operation = { ...state.operation, status: "linked", linkedSourceId: source.linkId };
      }
      return route.fulfill({ json: state.operation });
    }
    if (path === `/api/task-system/tasks/${f.task}/external-source/v2` && state.linked)
      return route.fulfill({ json: { taskId: f.task, sources: [source] } });
    return route.fallback();
  });
  return { ...fixture, resultState: state, source };
}

async function publicationFixture(page: Page) {
  const fixture = await reviewFixture(page);
  fixture.accounts.accounts[0]!.issueCreateGranted = true;
  const source = { ...linearTaskSourceFixture(), relationshipMode: "attached" as const };
  const publications: z.output<typeof publishInput>[] = [];
  const state = {
    outcome: "linked" as "linked" | "lost" | "not_sent",
    operation: null as LinearIssueOperation | null,
    nullPending: false,
    exactError: false,
    linked: false,
    hold: false,
    exactReads: 0,
    recoveries: [] as string[],
    release: () => {}
  };
  await page.route("**/api/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (path === `/api/task-system/tasks/${f.task}/external-issues-v2`) {
      expect(request.method()).toBe("POST");
      const input = publishInput.parse(request.postDataJSON());
      publications.push(input);
      const retained = await page.evaluate(() =>
        Object.entries(sessionStorage).filter(([key]) => key.startsWith("uredan:linear-issue:v2:"))
      );
      expect(retained).toEqual([
        [`uredan:linear-issue:v2:b0000000-0000-4000-8000-000000000001:${f.task}`, input.operationId]
      ]);
      state.operation = {
        provider: "linear",
        taskId: f.task,
        operationId: input.operationId,
        status: "checking_creation",
        issue: null,
        linkedSourceId: null,
        recordedAt: new Date().toISOString()
      };
      if (state.hold)
        await new Promise<void>((resolve) => {
          state.release = resolve;
        });
      if (state.outcome === "lost") return route.abort("failed");
      if (state.outcome === "not_sent") {
        state.operation = null;
        return route.fulfill({
          status: 409,
          json: {
            error: "Changed",
            code: "task_conflict",
            publicationRequest: {
              version: 2,
              taskId: f.task,
              operationId: input.operationId,
              disposition: "not_dispatched"
            }
          }
        });
      }
      state.linked = true;
      state.operation = {
        ...state.operation,
        status: "linked",
        linkedSourceId: source.linkId,
        issue: {
          issueId: f.issue,
          workspaceId: f.workspace,
          teamId: f.team,
          projectId: input.projectId,
          issueIdentifier: source.identifier!,
          issueUrl: source.externalHref!
        }
      };
      return route.fulfill({ json: state.operation });
    }
    if (path === `/api/task-system/tasks/${f.task}/external-issues/pending`)
      return route.fulfill({
        json: {
          provider: "linear",
          taskId: f.task,
          operation: state.nullPending || state.linked ? null : state.operation
        }
      });
    const exact = state.operation
      ? `/api/task-system/tasks/${f.task}/external-issues/operations/${state.operation.operationId}`
      : "";
    if (exact && path === exact) {
      state.exactReads++;
      return route.fulfill({
        status: state.exactError ? 503 : 200,
        json: state.exactError ? {} : state.operation
      });
    }
    if (exact && path === `${exact}/recover`) {
      expect(request.method()).toBe("POST");
      expect(request.postDataJSON()).toEqual({});
      state.recoveries.push(path);
      if (state.exactError) return route.fulfill({ status: 503, json: {} });
      if (state.operation!.status === "checking_creation") {
        state.operation = {
          ...state.operation!,
          status: "link_pending",
          issue: {
            issueId: f.issue,
            workspaceId: f.workspace,
            teamId: f.team,
            projectId: publications[0]!.projectId,
            issueIdentifier: source.identifier!,
            issueUrl: source.externalHref!
          }
        };
      } else {
        state.linked = true;
        state.operation = { ...state.operation!, status: "linked", linkedSourceId: source.linkId };
      }
      return route.fulfill({ json: state.operation });
    }
    if (path === `/api/task-system/tasks/${f.task}/external-source/v2` && state.linked)
      return route.fulfill({ json: { taskId: f.task, sources: [source] } });
    return route.fallback();
  });
  return { ...fixture, publicationState: state, publications, source };
}

for (const host of ["planner", "tasks"] as const) {
  test(`${host}: confirms one exact visible issue and returns to its retained source`, async ({
    page
  }, testInfo) => {
    const fixture = await publicationFixture(page);
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
    const { details } = await openTask(page, host, "&appearance=dark");
    await details.getByRole("button", { name: "Prepare Linear issue", exact: true }).click();
    const review = details.getByRole("region", { name: "Review Linear issue", exact: true });
    await review.getByRole("textbox", { name: "Issue title" }).fill("Exact reviewed publication");
    await review
      .getByRole("textbox", { name: "Issue description" })
      .fill("Selected public context");
    await review.getByRole("combobox", { name: "Project (optional)" }).click();
    await page.getByRole("option", { name: "Planner improvements", exact: true }).click();
    await review.getByRole("button", { name: "Review issue", exact: true }).click();
    await expect(review).toContainText("Todo (Linear default)");
    await expect(review).toContainText("creates one real issue");
    await expect(review).toContainText("Selected public context");
    await expect(review).not.toContainText("Private synthetic task notes");
    if (!testInfo.project.name.includes("touch")) {
      await page.evaluate(() => {
        document.documentElement.style.zoom = "2";
      });
      expect(await review.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true
      );
    }
    const create = review.getByRole("button", { name: "Create Linear issue", exact: true });
    await expect(create).toBeEnabled();
    await create.focus();
    await page.keyboard.press("Enter");
    await expect(review).toHaveCount(0);
    const result = details.getByRole("region", { name: "Linear issue result", exact: true });
    await expect(result).toContainText("Issue linked");
    await expect(details.locator(`a[href="${fixture.source.externalHref}"]`)).toHaveCount(1);
    await expect(details.locator("[data-task-inspector-close]")).toBeFocused();
    expect(fixture.publications).toHaveLength(1);
    expect(fixture.publications[0]!.fields).toEqual({
      title: "Exact reviewed publication",
      description: "Selected public context"
    });
    expect(fixture.publications[0]!.projectId).toBe(f.project);
    expect(fixture.publications[0]!.confirmation.effect).toBe("creates_visible_issue_may_notify");
    await expect(details.getByRole("textbox", { name: "Task", exact: true })).toHaveValue(
      "Existing synthetic task"
    );
    await expect(details.getByRole("textbox", { name: "Notes", exact: true })).toContainText(
      "Private synthetic task notes"
    );
    expect(
      await page.evaluate(() =>
        Object.keys(sessionStorage).filter((key) => key.startsWith("uredan:linear-issue:v2:"))
      )
    ).toEqual([]);
    expect(fixture.updates).toEqual([]);
    expect(fixture.captures).toEqual([]);
    expect(fixture.unexpected).toEqual([]);
    const audit = await new AxeBuilder({ page }).include("[data-task-details-dialog]").analyze();
    expect(audit.violations).toEqual([]);
    await page.screenshot({
      path: testInfo.outputPath(`linear-confirmed-${host}-${testInfo.project.name}.png`)
    });
  });

  test(`${host}: closes a sending review, reloads the named hold and recovers without another create`, async ({
    page
  }, testInfo) => {
    const fixture = await publicationFixture(page);
    fixture.publicationState.outcome = "lost";
    fixture.publicationState.hold = true;
    const { details } = await openTask(page, host);
    await details.getByRole("button", { name: "Prepare Linear issue", exact: true }).click();
    const review = details.getByRole("region", { name: "Review Linear issue", exact: true });
    await review.getByRole("button", { name: "Review issue", exact: true }).click();
    await review.getByRole("button", { name: "Create Linear issue", exact: true }).dblclick();
    await expect(review.getByRole("textbox", { name: "Issue title" })).toBeDisabled();
    await expect(review.getByRole("button", { name: "Sending Linear issue…" })).toBeDisabled();
    expect(fixture.publications).toHaveLength(1);
    const close = review.getByRole("button", { name: "Close review", exact: true });
    await close.focus();
    await page.keyboard.press("Escape");
    await expect(review).toHaveCount(0);
    fixture.publicationState.release();
    await expect(details).toContainText("could not be confirmed");
    fixture.publicationState.nullPending = true;
    fixture.publicationState.exactError = true;
    await page.reload();
    const reopened = await openTask(page, host);
    const result = reopened.details.getByRole("region", {
      name: "Linear issue result",
      exact: true
    });
    await expect(result).toContainText("Checking creation");
    await expect(result).toContainText("previous result is preserved");
    await page.context().setOffline(true);
    await expect(result).toContainText("Offline · retained result");
    await expect(
      result.getByRole("button", { name: "Check creation", exact: true })
    ).toBeDisabled();
    await page.context().setOffline(false);
    fixture.publicationState.exactError = false;
    await result.getByRole("button", { name: "Check creation", exact: true }).click();
    await expect(result).toContainText("linking pending");
    await result.getByRole("button", { name: "Finish linking", exact: true }).click();
    await expect(result).toContainText("Issue linked");
    await expect(reopened.details.locator(`a[href="${fixture.source.externalHref}"]`)).toHaveCount(
      1
    );
    expect(fixture.publicationState.recoveries).toHaveLength(2);
    expect(fixture.publications).toHaveLength(1);
    expect(fixture.updates).toEqual([]);
    expect(fixture.captures).toEqual([]);
    expect(fixture.unexpected).toEqual([]);
    expect(
      await page.evaluate(() =>
        Object.keys(sessionStorage).filter((key) => key.startsWith("uredan:linear-issue:v2:"))
      )
    ).toEqual([]);
    await page.screenshot({
      path: testInfo.outputPath(`linear-recovered-${host}-${testInfo.project.name}.png`)
    });
  });
}

for (const host of ["planner", "tasks"] as const) {
  test(`${host}: reopens an uncertain creation, preserves a failed check, and finishes its exact local link`, async ({
    page
  }, testInfo) => {
    const fixture = await resultFixture(page);
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
    const { details } = await openTask(page, host, "&appearance=dark");
    const result = details.getByRole("region", { name: "Linear issue result", exact: true });
    await expect(result).toContainText("Checking creation");
    await expect(
      details.getByRole("button", { name: "Prepare Linear issue", exact: true })
    ).toBeDisabled();
    await expect(details.getByRole("textbox", { name: "Task", exact: true })).toBeEnabled();
    expect(fixture.resultState.recoveries).toEqual([]);
    fixture.resultState.error = true;
    const check = result.getByRole("button", { name: "Check creation", exact: true });
    await check.focus();
    await page.keyboard.press("Enter");
    await expect(result).toContainText("previous result is preserved");
    await expect(check).toBeFocused();
    fixture.resultState.error = false;
    await check.click();
    await expect(result).toContainText("Issue created · linking pending");
    const finish = result.getByRole("button", { name: "Finish linking", exact: true });
    await expect(finish).toBeFocused();
    await finish.click();
    await expect(result).toContainText("Issue linked");
    await expect(result.getByRole("button", { name: "Refresh status" })).toBeFocused();
    await expect(details.locator(`a[href="${fixture.source.externalHref}"]`)).toHaveCount(1);
    expect(fixture.resultState.recoveries).toHaveLength(3);
    expect(fixture.preparations).toEqual([]);
    expect(fixture.updates).toEqual([]);
    expect(fixture.captures).toEqual([]);
    expect(fixture.unexpected).toEqual([]);
    const audit = await new AxeBuilder({ page }).include("[data-task-details-dialog]").analyze();
    expect(audit.violations).toEqual([]);
    expect(await result.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true
    );
    await page.screenshot({
      path: testInfo.outputPath(`linear-result-${host}-${testInfo.project.name}.png`)
    });
  });
}

test("read-only reload preserves a known hold through null discovery and exact-read failure without recovery", async ({
  page
}) => {
  const fixture = await resultFixture(page);
  const { details } = await openTask(page, "tasks", "&readOnly=true");
  const result = details.getByRole("region", { name: "Linear issue result", exact: true });
  await expect(result).toContainText("Checking creation");
  fixture.resultState.nullPending = true;
  fixture.resultState.error = true;
  const refresh = result.getByRole("button", { name: "Refresh status", exact: true });
  await refresh.click();
  await expect(result).toContainText("previous result is preserved");
  await expect(result).toContainText("Checking creation");
  fixture.resultState.error = false;
  await refresh.click();
  await expect(refresh).toBeEnabled();
  await expect(result).not.toContainText("previous result is preserved");
  expect(fixture.resultState.exactReads).toBe(2);
  expect(fixture.resultState.recoveries).toEqual([]);
  expect(fixture.preparations).toEqual([]);
  expect(fixture.updates).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
});

for (const host of ["planner", "tasks"] as const) {
  test(`${host}: reviews an exact export inline, cancels to its trigger and preserves the ordinary task journey`, async ({
    page
  }, testInfo) => {
    const fixture = await reviewFixture(page);
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
    const { details, origin } = await openTask(page, host, "&appearance=dark");
    const trigger = details.getByRole("button", { name: "Prepare Linear issue", exact: true });
    await expect(trigger).toBeEnabled();
    expect(fixture.preparations).toEqual([]);
    await trigger.click();
    const review = details.getByRole("region", { name: "Review Linear issue", exact: true });
    const title = review.getByRole("textbox", { name: "Issue title", exact: true });
    await expect(title).toBeFocused();
    const team = review.getByRole("combobox", { name: "Team", exact: true });
    await expect(team).toBeEnabled();
    await team.focus();
    await page.keyboard.press("Space");
    await expect(
      page.getByRole("option", { name: "Synthetic team (SYN)", exact: true })
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(review).toBeVisible();
    await expect(team).toBeFocused();
    const description = review.getByRole("textbox", { name: "Issue description", exact: true });
    await expect(description).toHaveValue("");
    await title.fill("Explicitly reviewed title");
    await description.fill("Chosen exported context");
    await review.getByRole("button", { name: "Include task notes" }).click();
    await expect(description).toHaveValue(
      "Chosen exported context\n\nPrivate synthetic task notes"
    );
    await review.getByRole("combobox", { name: "Project (optional)", exact: true }).click();
    await page.getByRole("option", { name: "Planner improvements", exact: true }).click();
    await review.getByRole("button", { name: "Review issue", exact: true }).click();
    await expect(review).toContainText("Complete issue export");
    await expect(review).toContainText("Todo (Linear default)");
    await expect(review).toContainText(
      `[Open in Uredan](https://app.uredan.example/planner?task=${f.task})`
    );
    await expect(
      review.getByRole("button", { name: "Create Linear issue", exact: true })
    ).toBeDisabled();
    expect(fixture.preparations).toEqual([
      {
        provider: "linear",
        taskId: f.task,
        taskVersion: 1,
        connectionId: f.account,
        teamId: f.team,
        projectId: f.project,
        fields: {
          title: "Explicitly reviewed title",
          description: "Chosen exported context\n\nPrivate synthetic task notes"
        }
      }
    ]);
    expect(fixture.captures).toEqual([]);
    expect(fixture.updates).toEqual([]);
    await expect(details.getByRole("textbox", { name: "Task", exact: true })).toHaveValue(
      "Existing synthetic task"
    );
    await expect(details.getByRole("textbox", { name: "Notes", exact: true })).toContainText(
      "Private synthetic task notes"
    );
    const overflow = await review.evaluate((element) => element.scrollWidth > element.clientWidth);
    expect(overflow).toBe(false);
    const accessibility = await new AxeBuilder({ page })
      .include("[data-task-details-dialog]")
      .analyze();
    expect(accessibility.violations).toEqual([]);
    await review
      .getByRole("button", { name: "Create Linear issue", exact: true })
      .scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`${host}-issue-review.png`) });
    await title.focus();
    await page.keyboard.press("Escape");
    await expect(review).toHaveCount(0);
    await expect(details).toBeVisible();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(description).toHaveValue("");
    await review.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(details).toHaveCount(0);
    await expect(origin).toBeFocused();
    expect(fixture.preparations).toHaveLength(1);
    expect(fixture.unexpected).toEqual([]);
  });
}

test("preserves exact edits after preparation conflicts and consent in a separate tab", async ({
  page
}) => {
  const fixture = await reviewFixture(page);
  const { details } = await openTask(page, "planner");
  await details.getByRole("button", { name: "Prepare Linear issue", exact: true }).click();
  const review = details.getByRole("region", { name: "Review Linear issue", exact: true });
  const description = review.getByRole("textbox", { name: "Issue description" });
  await description.fill("Keep this deliberate export");
  fixture.reviewState.error = true;
  await review.getByRole("button", { name: "Review issue", exact: true }).click();
  await expect(review).toContainText("This task or destination changed");
  await expect(description).toHaveValue("Keep this deliberate export");
  await expect(review).not.toContainText("Private synthetic provider error");
  fixture.reviewState.error = false;
  await review.getByRole("button", { name: "Reload account access" }).click();
  await review.getByRole("button", { name: "Review issue", exact: true }).click();
  await expect(review).toContainText("Complete issue export");
  const popupPromise = page.waitForEvent("popup");
  await review.getByRole("button", { name: "Enable issue creation" }).click();
  const popup = await popupPromise;
  await expect(popup.getByText("Synthetic permission handoff")).toBeVisible();
  expect(fixture.consent).toEqual([
    `/api/integrations/linear/accounts/${f.account}/issue-permission`
  ]);
  await popup.close();
  await expect(description).toHaveValue("Keep this deliberate export");
  await expect(review).not.toContainText("Complete issue export");
  fixture.accounts.accounts[0]!.issueCreateGranted = true;
  await review.getByRole("button", { name: "Reload account access" }).click();
  await expect(review.getByRole("button", { name: "Enable issue creation" })).toHaveCount(0);
  await expect(description).toHaveValue("Keep this deliberate export");
  expect(fixture.preparations).toHaveLength(2);
  expect(fixture.updates).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
});

test("requires an explicit permitted project and keeps a project search inside selected scope", async ({
  page
}) => {
  const fixture = await reviewFixture(page);
  fixture.scope.selectedScope.teams[0]!.includeUnprojected = false;
  fixture.scope.selectedScope.teams[0]!.projectIds = [f.project];
  fixture.catalog.projectHasMore = true;
  const { details } = await openTask(page, "tasks");
  await details.getByRole("button", { name: "Prepare Linear issue", exact: true }).click();
  const review = details.getByRole("region", { name: "Review Linear issue", exact: true });
  await expect(review.getByRole("button", { name: "Review issue", exact: true })).toBeDisabled();
  await review.getByRole("textbox", { name: "Find a project" }).fill("Planner");
  const searched = page.waitForRequest(
    (request) => new URL(request.url()).searchParams.get("projectSearch") === "Planner"
  );
  await review.getByRole("button", { name: "Search projects" }).click();
  const request = await searched;
  expect(new URL(request.url()).searchParams.get("teamIds")).toBe(f.team);
  await review.getByRole("combobox", { name: "Project", exact: true }).click();
  await expect(page.getByRole("option", { name: "No project", exact: true })).toHaveCount(0);
  await page.getByRole("option", { name: "Planner improvements", exact: true }).click();
  await review.getByRole("button", { name: "Review issue", exact: true }).click();
  await expect(review).toContainText("Complete issue export");
  expect(fixture.preparations[0]!.projectId).toBe(f.project);
  expect(fixture.unexpected).toEqual([]);
});

test("fails closed when source eligibility is unknown while ordinary task details remain usable", async ({
  page
}) => {
  const fixture = await reviewFixture(page);
  fixture.reviewState.unknownSources = true;
  const { details } = await openTask(page, "planner");
  await expect(details).toContainText("Task sources could not be loaded");
  await expect(
    details.getByRole("button", { name: "Prepare Linear issue", exact: true })
  ).toHaveCount(0);
  await expect(details.getByRole("textbox", { name: "Task", exact: true })).toBeEnabled();
  expect(fixture.accountReads).toEqual([]);
  fixture.reviewState.unknownSources = false;
  await details.getByRole("button", { name: "Try loading sources again" }).click();
  await expect(
    details.getByRole("button", { name: "Prepare Linear issue", exact: true })
  ).toBeEnabled();
  expect(fixture.accountReads).toHaveLength(1);
  expect(fixture.preparations).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
});

test("canonical no-send preserves the edited export and requires a fresh review and UUID", async ({
  page
}) => {
  const fixture = await publicationFixture(page);
  fixture.publicationState.outcome = "not_sent";
  const { details } = await openTask(page, "tasks");
  await details.getByRole("button", { name: "Prepare Linear issue", exact: true }).click();
  const review = details.getByRole("region", { name: "Review Linear issue", exact: true });
  const description = review.getByRole("textbox", { name: "Issue description" });
  await description.fill("Keep this exact deliberate export");
  await review.getByRole("button", { name: "Review issue", exact: true }).click();
  await review.getByRole("button", { name: "Create Linear issue", exact: true }).click();
  await expect(review).toContainText("request was not sent");
  await expect(description).toHaveValue("Keep this exact deliberate export");
  await expect(
    review.getByRole("button", { name: "Create Linear issue", exact: true })
  ).toBeDisabled();
  const first = fixture.publications[0]!.operationId;
  fixture.publicationState.outcome = "linked";
  await review.getByRole("button", { name: "Review issue", exact: true }).click();
  await review.getByRole("button", { name: "Create Linear issue", exact: true }).click();
  await expect(details).toContainText("Issue linked");
  expect(fixture.publications).toHaveLength(2);
  expect(fixture.publications[1]!.operationId).not.toBe(first);
  expect(fixture.publications[1]!.fields.description).toBe("Keep this exact deliberate export");
  expect(fixture.updates).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
});
