import { expect, test, type Page } from "@playwright/test";
import type { PlannerSyncRequest } from "../../src/lib/planner-sync-protocol";
import { WEEKLY_REVIEW_MOCK_COOKIE_NAME } from "../../src/lib/weekly-review";
import { APP_URL, PLANNER_PATH, plannerComposer } from "../helpers";

test.use({ serviceWorkers: "block" });

const FOUR_DAYS_MS = 4 * 24 * 60 * 60_000;

/** Moves every queued change on this origin back in time, as a device left offline would. */
async function ageOutbox(page: Page, ageMs: number): Promise<number> {
  return await page.evaluate(async (ageMs) => {
    const createdAt = new Date(Date.now() - ageMs).toISOString();
    let aged = 0;
    for (const { name } of await indexedDB.databases()) {
      if (!name) continue;
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        if (!database.objectStoreNames.contains("outbox")) continue;
        await new Promise<void>((resolve, reject) => {
          const transaction = database.transaction("outbox", "readwrite");
          const cursorRequest = transaction.objectStore("outbox").openCursor();
          cursorRequest.onsuccess = () => {
            const cursor = cursorRequest.result;
            if (!cursor) return;
            cursor.update({ ...(cursor.value as Record<string, unknown>), createdAt });
            aged += 1;
            cursor.continue();
          };
          transaction.oncomplete = () => resolve();
          transaction.onerror = () => reject(transaction.error);
        });
      } finally {
        database.close();
      }
    }
    return aged;
  }, ageMs);
}

test("warns when unsynced changes are old enough for the browser to evict them", async ({
  context,
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "The durability warning needs one Chromium reference."
  );
  // Without a persistence grant the browser may evict this origin's storage.
  await page.addInitScript(() => {
    if (!("storage" in navigator)) return;
    Object.defineProperty(navigator.storage, "persist", {
      configurable: true,
      value: async () => false
    });
    Object.defineProperty(navigator.storage, "persisted", {
      configurable: true,
      value: async () => false
    });
  });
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
  const accepted: string[] = [];
  let revision = 0;
  let initialPulls = 0;
  await page.route("**/api/sync", async (route) => {
    const request = route.request().postDataJSON() as PlannerSyncRequest;
    if (request.mutations.length === 0) initialPulls += 1;
    const results = request.mutations.map((item) => {
      revision += 1;
      if (item.kind === "create") accepted.push(item.task.title);
      return { mutationId: item.mutationId, status: "applied", revision: String(revision) };
    });
    await route.fulfill({
      json: {
        schemaVersion: 1,
        results,
        changes: [],
        cursor: String(revision),
        continuation: null,
        hasMore: false,
        serverNow: new Date().toISOString(),
        entitlement: { state: "active", canWrite: true, writeEndsAt: null }
      }
    });
  });
  await context.addCookies([
    { name: WEEKLY_REVIEW_MOCK_COOKIE_NAME, value: "2026-07-27", url: APP_URL }
  ]);
  await page.goto(`${APP_URL}${PLANNER_PATH}`);
  await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();
  // The tab's one replica (LF-30) finishes its initial pull before the device goes offline.
  await expect.poll(() => initialPulls).toBeGreaterThanOrEqual(1);

  await context.setOffline(true);
  const composer = plannerComposer(page, "2026-07-27").getByRole("textbox", {
    name: "Add task to Monday, July 27, 2026"
  });
  await composer.fill("Waiting since last week");
  await composer.press("Enter");
  await expect(page.getByText("Offline · 1 change saved on this device.")).toBeVisible();

  expect(await ageOutbox(page, FOUR_DAYS_MS)).toBeGreaterThan(0);
  // Any replica refresh rereads the queue; the offline listener requests one.
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  const warning = page.locator("[data-sonner-toast]").filter({ hasText: "waiting to sync" });
  await expect(warning).toContainText("Changes waiting to sync");
  await expect(warning).toContainText("Some changes have waited more than 3 days on this device.");
  await expect(warning).toHaveAttribute("data-type", "warning");
  await expect(page.getByText("Offline · 1 change saved on this device.")).toHaveCount(0);

  // Once the change syncs, nothing is left at risk and the warning clears.
  await context.setOffline(false);
  await expect.poll(() => accepted).toEqual(["Waiting since last week"]);
  await expect(warning).toHaveCount(0);
});
