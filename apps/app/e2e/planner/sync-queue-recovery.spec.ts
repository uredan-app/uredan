import { expect, test } from "@playwright/test";
import type { PlannerSyncRequest, SyncTask } from "../../src/lib/planner-sync-protocol";
import { WEEKLY_REVIEW_MOCK_COOKIE_NAME } from "../../src/lib/weekly-review";
import {
  APP_URL,
  expectNoAxeViolations,
  expectNoDocumentOverflow,
  PLANNER_PATH,
  plannerComposer
} from "../helpers";

test.use({ serviceWorkers: "block" });

test("reviews a failing queue, sets it aside, syncs unrelated work, and restores it", async ({
  page
}, testInfo) => {
  test.skip(
    !/(desktop-1280|mobile-375)$/.test(testInfo.project.name),
    "Reference keyboard and narrow touch layouts."
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  // Serve only synthetic mock shell data, with the live replica adapter enabled
  // in its client props. Every session/sync request is intercepted below.
  await page.route("**/planner?**", async (route) => {
    const response = await route.fetch();
    const body = (await response.text())
      .replaceAll('\\"mode\\":\\"mock\\"', '\\"mode\\":\\"live\\"')
      .replaceAll('\\"syncScopeToken\\":null', `\\"syncScopeToken\\":\\"${"a".repeat(64)}\\"`);
    await route.fulfill({ response, body });
  });
  await page.route("**/api/sync/session", (route) =>
    route.fulfill({ json: { ownerId: "uredan-local-user" } })
  );
  const saved = new Map<string, SyncTask>();
  let revision = 0;
  let initialPulls = 0;
  await page.route("**/api/sync", async (route) => {
    const request = route.request().postDataJSON() as PlannerSyncRequest;
    if (request.mutations.length === 0) initialPulls += 1;
    const failing = request.mutations.find(
      (item) => item.kind === "create" && item.task.title === "Cannot sync this task"
    );
    if (failing) {
      await route.fulfill({
        status: 500,
        json: {
          error: "Fixture failure",
          failure: { phase: "mutation", mutationId: failing.mutationId }
        }
      });
      return;
    }
    const results = request.mutations.map((item) => {
      revision += 1;
      if (item.kind === "create") {
        saved.set(item.task.id, {
          ...item.task,
          completedAt: null,
          rolloverCount: 0,
          version: 1,
          listId: null,
          organizationSortKey: null,
          labels: [],
          checklistProgress: null,
          checklistPlannedMinutes: null,
          workSessions: [],
          recurrenceStatus: null,
          recurrenceFutureDates: [],
          reminder: null,
          origin: null,
          revision: String(revision),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        });
      }
      return { mutationId: item.mutationId, status: "applied", revision: String(revision) };
    });
    await route.fulfill({
      json: {
        schemaVersion: 1,
        results,
        changes: [...saved.values()].map((task) => ({
          kind: "upsert",
          revision: task.revision,
          task
        })),
        cursor: String(revision),
        continuation: null,
        hasMore: false,
        serverNow: new Date().toISOString(),
        entitlement: { state: "active", canWrite: true, writeEndsAt: null }
      }
    });
  });
  await page
    .context()
    .addCookies([{ name: WEEKLY_REVIEW_MOCK_COOKIE_NAME, value: "2026-07-27", url: APP_URL }]);
  await page.goto(`${APP_URL}${PLANNER_PATH}`);
  await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();
  // The tab's one replica (LF-30) finishes its successful initial pull before this
  // fixture introduces a failing mutation. The live projection has no demos.
  await expect.poll(() => initialPulls).toBeGreaterThanOrEqual(1);
  await expect(page.getByRole("button", { name: "Sync details", exact: true })).toBeVisible();
  const composer = plannerComposer(page, "2026-07-27").getByRole("textbox", {
    name: "Add task to Monday, July 27, 2026"
  });
  await composer.fill("Cannot sync this task");
  await composer.press("Enter");
  await expect(page.getByText("1 change could not sync yet", { exact: true })).toBeVisible();
  await composer.fill("Other queued task");
  await composer.press("Enter");
  await expect(page.getByText("2 changes could not sync yet", { exact: true })).toBeVisible();
  const trigger = page.getByRole("button", { name: "Sync details", exact: true });
  await trigger.focus();
  await trigger.press("Enter");
  await page.getByRole("button", { name: "Review queued changes" }).click();
  const dialog = page.getByRole("dialog", { name: "Review changes that could not sync" });
  await expect(dialog.locator("[data-sync-failed]")).toHaveCount(1);
  await expect(dialog.locator("[data-sync-failed]")).toContainText("Cannot sync this task");
  await expect(dialog.getByText("Waiting to sync", { exact: true })).toHaveCount(1);
  await expect(page.getByText("2 changes could not sync yet", { exact: true })).toHaveCount(0);
  await expectNoDocumentOverflow(page);
  await expectNoAxeViolations(page);
  await page.screenshot({ path: testInfo.outputPath("queue-review.png") });
  await dialog
    .getByRole("region", { name: "Cannot sync this task", exact: true })
    .getByRole("button", { name: "Remove from queue" })
    .click();
  await expect(dialog.getByRole("region", { name: "Set aside" })).toContainText(
    "Cannot sync this task"
  );
  await expect(dialog.getByText("No changes are waiting to sync.")).toBeVisible();
  await expect(page.getByText(/\d+ changes? need attention/, { exact: true })).toHaveCount(0);
  await expect
    .poll(() => [...saved.values()].map((task) => task.title))
    .toEqual(["Other queued task"]);
  await expect(dialog.getByRole("status")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(
    page.getByRole("button", { name: "View details for Other queued task", exact: true })
  ).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Sync details", exact: true }).click();
  await page.getByRole("button", { name: "Review queued changes" }).click();
  await expect(dialog.getByRole("region", { name: "Set aside" })).toBeVisible();
  const restore = dialog.getByRole("button", { name: "Restore to queue" });
  await expect(restore).toBeEnabled();
  await restore.click();
  await expect(dialog.locator("[data-sync-failed]")).toContainText("Cannot sync this task");
  await expect(dialog.getByRole("region", { name: "Set aside" })).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-resolved-color-mode", "dark");
  await expectNoDocumentOverflow(page);
  await expectNoAxeViolations(page);
  await page.context().setOffline(true);
  await expect(dialog.getByRole("button", { name: "Remove from queue" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Retry sync" })).toBeDisabled();
  await expect(dialog).toContainText("Connect to check your synced planner");
  await expect(dialog.locator("[data-sync-failed]")).toHaveCount(1);
});
