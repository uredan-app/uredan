import { expect, type Page, type Route, test } from "@playwright/test";
import { parseCalendarEventsListResponse } from "../../src/lib/calendar-events-client";
import { linearClientAccountsSchema } from "../../src/lib/linear-integrations-client";
import { positionKeyFromLegacySortKey } from "../../src/lib/planner-position";
import {
  formatSyncFeaturesHeader,
  PLANNER_SYNC_CLIENT_REVISION,
  PLANNER_SYNC_FEATURES_HEADER,
  PLANNER_SYNC_SCHEMA_VERSION,
  PLANNER_SYNC_SERVER_REVISION_HEADER,
  type PlannerSyncResponse,
  plannerSyncRequestEnvelopeSchema,
  plannerSyncResponseSchema,
  type SyncMutation,
  type SyncTask,
  syncMutationSchema,
  syncTaskSchema
} from "../../src/lib/planner-sync-protocol";
import { taskIntegrationSourcesV2ClientSchema } from "../../src/lib/task-integration-sources-client";
import { WEEKLY_REVIEW_MOCK_COOKIE_NAME } from "../../src/lib/weekly-review";
import {
  APP_URL,
  appNotification,
  isCompactLayout,
  PLANNER_PATH,
  plannerComposer,
  plannerTaskDetails,
  plannerTaskInspector
} from "../helpers";
import { taskCardInteractiveSelector } from "./helpers";

test.use({ serviceWorkers: "block" });

/**
 * Track D's whole journey offline (ADR 0034, 2026-11-08 amendment; ADR 0055): checklist add,
 * reorder, remove and Undo, split, and group are saved on this device, survive a reload, and
 * upload in order once the connection returns. Undo cancels an unsent removal on this device, so
 * neither reaches the server, while a removal kept uploads. Back online, Undo of a removal already
 * sent queues a restore after it. The server is a fake that advertises the six
 * kinds only in its own responses, validates every upload with the server's protocol schemas, and
 * answers with increasing revisions, so the replica settles as in production. How the real server
 * applies these mutations is covered by `checklist-capabilities.integration.test.ts`.
 */

const TRACK_D_KINDS = [
  "checklist-add",
  "checklist-reorder",
  "checklist-remove",
  "checklist-restore",
  "split-duration",
  "group-as-checklist"
] as const;

const DAY = "2026-07-27";
const SEEDED_AT = "2026-07-20T09:00:00.000Z";

function seededTask(index: number, title: string, plannedMinutes: number): SyncTask {
  return syncTaskSchema.parse({
    id: `00000000-0000-4000-8000-0000000000${String(index).padStart(2, "0")}`,
    parentTaskId: null,
    title,
    notes: null,
    plannedMinutes,
    priority: "none",
    plannedDate: DAY,
    backlogWeekStart: null,
    positionKey: positionKeyFromLegacySortKey(index),
    completedAt: null,
    rolloverCount: 0,
    version: 1,
    revision: String(index),
    createdAt: SEEDED_AT,
    updatedAt: SEEDED_AT
  });
}

const offsite = seededTask(1, "Plan the offsite", 45);
const report = seededTask(2, "Write the report", 60);
const agenda = seededTask(3, "Draft the agenda", 30);
const venue = seededTask(4, "Book the venue", 30);
const nameTags = seededTask(5, "Print name tags", 15);
const seeds = [offsite, report, agenda, venue, nameTags];

type FakeSyncServer = {
  /** Every mutation the fake applied, in upload order. */
  uploaded: SyncMutation[];
  pulls: () => number;
  /** Uploads answered 503 while held. */
  refusedUploads: () => number;
  holdUploads: (held: boolean) => void;
  /**
   * The app server's 5xx answers, as "status METHOD path", once every API request sent so far has
   * its answer.
   */
  serverErrors: () => Promise<string[]>;
};

/**
 * Runs the page's live replica on synthetic mock shell data: rewrites the two client props in the
 * page's flight data as it is pushed, before React reads it. `sync-queue-recovery.spec.ts`
 * rewrites the document in a route instead, which `next dev` (the CI smoke's server) cannot serve:
 * it ties part of the page's stream to the browser's own request. This runs under both servers.
 */
function flipToLiveReplica(syncScopeToken: string) {
  const rewrite = (value: unknown) =>
    typeof value === "string"
      ? value
          .replaceAll('"mode":"mock"', '"mode":"live"')
          .replaceAll('"syncScopeToken":null', `"syncScopeToken":"${syncScopeToken}"`)
      : value;
  const queue: unknown[] = [];
  let handler: ((...entries: unknown[]) => unknown) | null = null;
  // Next.js replaces `push` once it boots; the setter keeps the rewrite in front of its handler.
  Object.defineProperty(queue, "push", {
    configurable: true,
    get() {
      return (...entries: unknown[]) => {
        const rewritten = entries.map((entry) =>
          Array.isArray(entry) ? entry.map(rewrite) : entry
        );
        return handler
          ? handler.apply(queue, rewritten)
          : Array.prototype.push.apply(queue, rewritten);
      };
    },
    set(next: (...entries: unknown[]) => unknown) {
      handler = next;
    }
  });
  Object.defineProperty(globalThis, "__next_f", {
    configurable: true,
    writable: true,
    value: queue
  });
}

/**
 * Sends every API request no later route answers to the app server, and records its 5xx answers.
 * It fetches the answer itself, so it also sees answers to requests the page has already
 * cancelled, as task details do when they open twice. Install it first: later routes win.
 */
async function recordServerErrors(page: Page): Promise<() => Promise<string[]>> {
  const errors: string[] = [];
  const pending = new Set<Promise<void>>();
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const answered = (async () => {
      const response = await route.fetch().catch(() => null);
      if (!response) return route.abort().catch(() => undefined);
      if (response.status() >= 500) {
        errors.push(`${response.status()} ${request.method()} ${new URL(request.url()).pathname}`);
      }
      // The page may have cancelled the request meanwhile.
      await route.fulfill({ response }).catch(() => undefined);
    })();
    pending.add(answered);
    return answered.finally(() => pending.delete(answered));
  });
  return async () => {
    while (pending.size > 0) await Promise.all(pending);
    return [...errors];
  };
}

/**
 * The live client also reads the calendar's events, Gmail and Linear accounts, and an open task's
 * Linear sources, which the mock server answers with 500s. They answer as an owner with nothing
 * connected.
 */
async function answerLiveOnlyReads(page: Page): Promise<void> {
  await page.route("**/api/integrations/gmail/accounts", (route) =>
    route.fulfill({
      json: {
        enabled: false,
        available: false,
        readOnly: false,
        captureEnabled: false,
        draftRolloutEnabled: false,
        accounts: []
      }
    })
  );
  const noEvents = parseCalendarEventsListResponse({
    events: [],
    projectionEpoch: "0:00000000-0000-4000-8000-000000000000"
  });
  await page.route(/\/api\/calendar\/events\/v3(?:\?|$)/, (route) =>
    route.fulfill({ json: noEvents })
  );
  await page.route("**/api/task-system/tasks/*/external-source/v2", (route) => {
    const taskId = decodeURIComponent(new URL(route.request().url()).pathname.split("/")[4] ?? "");
    return route.fulfill({
      json: taskIntegrationSourcesV2ClientSchema.parse({ taskId, sources: [] })
    });
  });
  const noLinearAccounts = linearClientAccountsSchema.parse({
    enabled: false,
    available: false,
    issueCreateAvailable: false,
    readOnly: false,
    accounts: []
  });
  await page.route("**/api/integrations/linear/accounts", (route) =>
    route.fulfill({ json: noLinearAccounts })
  );
}

/** Answers `/api/sync` like the release that serves Track D's kinds. */
async function installFakeSyncServer(page: Page): Promise<FakeSyncServer> {
  await page.addInitScript(flipToLiveReplica, "a".repeat(64));
  const serverErrors = await recordServerErrors(page);
  await page.route("**/api/sync/session", (route) =>
    route.fulfill({ json: { ownerId: "uredan-local-user" } })
  );
  await answerLiveOnlyReads(page);

  const uploaded: SyncMutation[] = [];
  let revision = seeds.length;
  let pulls = 0;
  let refusedUploads = 0;
  let held = false;
  const headers = {
    "cache-control": "no-store",
    [PLANNER_SYNC_SERVER_REVISION_HEADER]: String(PLANNER_SYNC_CLIENT_REVISION),
    [PLANNER_SYNC_FEATURES_HEADER]: formatSyncFeaturesHeader({
      entityKinds: [],
      mutationKinds: [...TRACK_D_KINDS]
    })
  };

  await page.route("**/api/sync", async (route: Route) => {
    // The route's own envelope parse, then each mutation on its own, as the server does: a drift
    // between this client and the server's schemas fails here instead of passing a fake.
    const request = plannerSyncRequestEnvelopeSchema.parse(route.request().postDataJSON());
    const mutations = request.mutations.map((item) => syncMutationSchema.parse(item));
    if (mutations.length === 0) pulls += 1;
    if (mutations.length > 0 && held) {
      refusedUploads += 1;
      await route.fulfill({
        status: 503,
        headers,
        json: { error: "The planner is temporarily unavailable." }
      });
      return;
    }
    const results = mutations.map((mutation) => {
      revision += 1;
      uploaded.push(mutation);
      return {
        mutationId: mutation.mutationId,
        status: "applied" as const,
        revision: String(revision)
      };
    });
    const response: PlannerSyncResponse = {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      results,
      // The first pull is the snapshot. Later responses carry no rows, so each applied mutation
      // settles through the replica's own fold at its revision.
      changes:
        request.cursor === null
          ? seeds.map((task) => ({ kind: "upsert" as const, revision: task.revision, task }))
          : [],
      cursor: String(revision),
      continuation: null,
      hasMore: false,
      serverNow: new Date().toISOString(),
      entitlement: { state: "active", canWrite: true, writeEndsAt: null }
    };
    plannerSyncResponseSchema.parse(response);
    await route.fulfill({ headers, json: response });
  });

  return {
    uploaded,
    pulls: () => pulls,
    refusedUploads: () => refusedUploads,
    holdUploads: (value) => {
      held = value;
    },
    serverErrors
  };
}

function details(page: Page, title: string) {
  return page.getByRole("button", { name: `View details for ${title}`, exact: true });
}

function cardTitled(page: Page, title: string) {
  return page
    .locator('[data-task-id]:not([aria-hidden="true"])')
    .filter({ has: details(page, title) });
}

/** Adds a task to the seeded day with Planner's day composer: offline, a device-local capture. */
async function capture(page: Page, title: string) {
  const composer = plannerComposer(page, DAY).getByRole("textbox", {
    name: "Add task to Monday, July 27, 2026"
  });
  await composer.fill(title);
  await composer.press("Enter");
  await expect(details(page, title)).toBeVisible();
}

/**
 * Splits 20 minutes off a task from its details, first giving it a planned time when it has none
 * (a capture), which queues the task's own edit.
 */
async function splitTwentyMinutes(page: Page, title: string, plannedTime?: string) {
  await details(page, title).first().click();
  const inspector = plannerTaskInspector(page);
  if (plannedTime) {
    await inspector.getByRole("button", { name: new RegExp(`^Planned time for ${title}`) }).click();
    await page.getByRole("textbox", { name: "Duration" }).fill(plannedTime);
    await page.getByRole("button", { name: "Save", exact: true }).click();
  }
  await inspector.getByRole("button", { name: "Split task", exact: true }).click();
  const split = page.getByRole("dialog", { name: "Split task duration" });
  await split.getByRole("button", { name: /^Planned time: Not set/ }).click();
  await page.getByRole("textbox", { name: "Duration" }).fill("20m");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await split.getByRole("button", { name: "Create split task" }).click();
  await expect(split).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(details(page, title)).toHaveCount(2);
}

/**
 * A point on a card's left edge that selects it: the offline toasts sit over the right edge,
 * where `nonInteractiveTaskCardPoint` clicks.
 */
async function cardSelectionPoint(page: Page, title: string) {
  const box = await cardTitled(page, title).locator('[data-slot="task-card"]').boundingBox();
  expect(box).not.toBeNull();
  const point = { x: box!.x + 4, y: box!.y + box!.height / 2 };
  const hit = await page.evaluate(
    ({ x, y, interactiveSelector }) => {
      const element = document.elementFromPoint(x, y);
      return {
        insideTaskCard: Boolean(element?.closest('[data-slot="task-card"]')),
        interactive: Boolean(element?.closest(interactiveSelector))
      };
    },
    { ...point, interactiveSelector: taskCardInteractiveSelector }
  );
  expect(hit).toEqual({ insideTaskCard: true, interactive: false });
  return point;
}

/** Groups two tasks with Command-click selection, which needs a fine pointer. */
async function group(page: Page, titles: [string, string], parentTitle: string) {
  for (const title of titles) {
    const point = await cardSelectionPoint(page, title);
    await page.keyboard.down("Meta");
    await page.mouse.click(point.x, point.y);
    await page.keyboard.up("Meta");
  }
  await details(page, titles[1]).click({ button: "right" });
  await page
    .getByRole("menu", { name: "Actions for 2 tasks selected" })
    .getByRole("menuitem", { name: "Group as checklist" })
    .click();
  const grouping = page.getByRole("dialog", { name: "Group 2 tasks into a checklist" });
  await grouping.getByRole("textbox", { name: "Parent task title" }).fill(parentTitle);
  await grouping.getByRole("button", { name: "Create parent task" }).click();
  await expect(grouping).toBeHidden();
  // Grouping opens the new parent's details.
  await expect(
    plannerTaskInspector(page).getByRole("textbox", { name: "Task", exact: true })
  ).toHaveValue(parentTitle);
  await page.keyboard.press("Escape");
  await expect(details(page, parentTitle)).toBeVisible();
  for (const title of titles) await expect(details(page, title)).toHaveCount(0);
}

/** Deletes a device-local capture from the offline captures list in the Planner header. */
async function deleteCapture(page: Page, title: string) {
  await page.getByRole("button", { name: /^Offline status, \d+ captures? waiting/ }).click();
  await page
    .getByRole("list", { name: "Pending offline captures" })
    .getByRole("listitem")
    .filter({ hasText: title })
    .getByRole("button", { name: "Delete" })
    .click();
  await page.keyboard.press("Escape");
}

/**
 * Closes the "changes saved on this device" toast, which can sit over a menu at 375 px, as a touch
 * user would before tapping under it.
 */
async function closeOfflineToast(page: Page) {
  const toast = appNotification(page, /changes? saved on this device/);
  if (await toast.isVisible()) {
    await toast.getByRole("button").click();
    await expect(toast).toBeHidden();
  }
}

function checklistTitles(page: Page) {
  return plannerTaskInspector(page)
    .locator('[data-checklist-item-id]:not([aria-hidden="true"])')
    .allInnerTexts();
}

test("keeps offline checklist, split, and group changes through a reload and uploads them in order", async ({
  page,
  context
}, testInfo) => {
  test.skip(
    !/(desktop-1280|mobile-375)$/.test(testInfo.project.name),
    "Reference keyboard and narrow touch layouts."
  );
  // One journey with a load and two reloads: about 30 s at 1280 px under the CI smoke's `next dev`.
  test.slow();
  const compact = isCompactLayout(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const server = await installFakeSyncServer(page);
  await context.addCookies([{ name: WEEKLY_REVIEW_MOCK_COOKIE_NAME, value: DAY, url: APP_URL }]);
  await page.goto(`${APP_URL}${PLANNER_PATH}`);
  await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();
  await expect.poll(() => server.pulls()).toBeGreaterThanOrEqual(1);
  await expect(plannerTaskDetails(page, offsite.id, offsite.title)).toBeVisible();

  await context.setOffline(true);
  await expect(
    page.getByText("Offline · Your saved tasks are available on this device.")
  ).toBeVisible();

  // Checklist: add three, reorder one, remove one and Undo, and remove another for good.
  await plannerTaskDetails(page, offsite.id, offsite.title).click();
  const inspector = plannerTaskInspector(page);
  const checklistComposer = inspector.getByRole("textbox", { name: "Add a task to checklist" });
  for (const title of ["Book flights", "Reserve rooms", "Send invites"]) {
    await checklistComposer.fill(title);
    await checklistComposer.press("Enter");
  }
  await expect(inspector.getByText("0 of 3 complete")).toBeVisible();
  if (compact) {
    await inspector.getByRole("button", { name: "More actions for Send invites" }).click();
    await page.getByRole("menuitem", { name: "Move up" }).click();
  } else {
    // Each key waits for the checklist's announcement, so the next one acts on a settled drag.
    const dragStatus = inspector.locator('[role="status"][aria-live="assertive"]');
    await inspector.getByRole("button", { name: "Reorder Send invites" }).focus();
    await page.keyboard.press("Space");
    // Picking up announces the item over its own place at once.
    await expect(dragStatus).toHaveText("Send invites, position 3 of 3.");
    await page.keyboard.press("ArrowUp");
    await expect(dragStatus).toHaveText("Send invites, position 2 of 3.");
    await page.keyboard.press("Space");
    await expect(dragStatus).toHaveText("Send invites moved to position 2.");
  }
  await expect
    .poll(() => checklistTitles(page))
    .toEqual([
      expect.stringContaining("Book flights"),
      expect.stringContaining("Send invites"),
      expect.stringContaining("Reserve rooms")
    ]);
  await closeOfflineToast(page);
  await inspector.getByRole("button", { name: "More actions for Reserve rooms" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(inspector.getByText("Deleted “Reserve rooms”.")).toBeVisible();
  await inspector.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => checklistTitles(page)).toHaveLength(3);
  await closeOfflineToast(page);
  await inspector.getByRole("button", { name: "More actions for Book flights" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(inspector.getByText("Deleted “Book flights”.")).toBeVisible();
  await expect.poll(() => checklistTitles(page)).toHaveLength(2);
  await page.keyboard.press("Escape");

  // Split: 20 minutes of the report's hour become an adjacent task.
  await splitTwentyMinutes(page, report.title);

  // Group needs a fine pointer to select several tasks.
  if (!compact) {
    await group(page, [agenda.title, venue.title], "Venue prep");
    // A capture a queued group uses cannot be deleted until it syncs.
    await capture(page, "Order badges");
    await group(page, [nameTags.title, "Order badges"], "Badge kit");
    await deleteCapture(page, "Order badges");
    await expect(appNotification(page, "Offline capture needs attention").first()).toContainText(
      "Another queued change uses this capture or a task made from it. Delete it after it syncs."
    );
    await expect(details(page, "Badge kit")).toBeVisible();
    await expect(page.getByText("Deleted “Order badges” from this device")).toHaveCount(0);
  }

  // Deleting a capture removes the split copy made from it, and neither ever uploads.
  await capture(page, "Call the caterer");
  await splitTwentyMinutes(page, "Call the caterer", "45m");
  await deleteCapture(page, "Call the caterer");
  await expect(details(page, "Call the caterer")).toHaveCount(0);
  await expect(page.getByText("Deleted “Call the caterer” from this device")).toBeVisible();
  expect(server.uploaded).toEqual([]);

  // Back online with uploads refused: the reload shows every change from this device.
  server.holdUploads(true);
  await context.setOffline(false);
  await expect.poll(() => server.refusedUploads()).toBeGreaterThanOrEqual(1);
  await page.reload();
  await expectDeviceChanges(page, compact);
  expect(server.uploaded).toEqual([]);

  // The next upload succeeds, in the order the changes were made.
  server.holdUploads(false);
  const offlineUploads = [
    "checklist-add",
    "checklist-add",
    "checklist-add",
    "checklist-reorder",
    "checklist-remove",
    "split-duration",
    ...(compact ? [] : ["group-as-checklist", "create", "group-as-checklist"])
  ];
  await expect.poll(() => server.uploaded.map(({ kind }) => kind)).toEqual(offlineUploads);
  expectUploadedChanges(server.uploaded, compact);
  await expect(page.getByText(/changes? saved on this device/)).toHaveCount(0);

  // Settled: with nothing queued, a reload shows the rows the replica settled at each revision.
  await page.reload();
  await expectDeviceChanges(page, compact);

  // Online with uploads refused, a removal is sent at once. Its Undo can no longer cancel it, so it
  // queues a restore, and both upload after it once the server accepts them.
  server.holdUploads(true);
  const refused = server.refusedUploads();
  await details(page, offsite.title).click();
  await inspector.getByRole("button", { name: "More actions for Send invites" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(inspector.getByText("Deleted “Send invites”.")).toBeVisible();
  await expect.poll(() => server.refusedUploads()).toBeGreaterThan(refused);
  await inspector.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(inspector.getByText("Deleted “Send invites”.")).toHaveCount(0);
  await expect.poll(() => checklistTitles(page)).toHaveLength(2);
  await page.keyboard.press("Escape");
  server.holdUploads(false);
  // Loading syncs the queue.
  await page.reload();
  await expect
    .poll(() => server.uploaded.map(({ kind }) => kind))
    .toEqual([...offlineUploads, "checklist-remove", "checklist-restore"]);
  expectSentRemovalRestored(server.uploaded);
  await expectDeviceChanges(page, compact);
  // Nothing the live client read failed on the server, so the run logs no errors.
  expect(await server.serverErrors()).toEqual([]);
});

/** What this device shows after the reload, queued or settled. */
async function expectDeviceChanges(page: Page, compact: boolean) {
  await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();
  await expect(details(page, report.title)).toHaveCount(2);
  await expect(details(page, "Call the caterer")).toHaveCount(0);
  if (!compact) {
    for (const title of ["Venue prep", "Badge kit"])
      await expect(details(page, title)).toBeVisible();
    for (const title of [agenda.title, venue.title, nameTags.title, "Order badges"]) {
      await expect(details(page, title)).toHaveCount(0);
    }
  }
  await details(page, offsite.title).click();
  await expect
    .poll(() => checklistTitles(page))
    .toEqual([expect.stringContaining("Send invites"), expect.stringContaining("Reserve rooms")]);
  await page.keyboard.press("Escape");
}

/** The last two uploads: the invites' removal, sent before Undo, and the restore Undo queued. */
function expectSentRemovalRestored(uploaded: SyncMutation[]) {
  const invites = uploaded[2];
  if (invites?.kind !== "checklist-add") throw new Error("Expected a checklist add.");
  const invitesItem = invites.items[0]!;
  const [remove, restore] = uploaded.slice(-2);
  expect(remove).toMatchObject({
    kind: "checklist-remove",
    taskId: offsite.id,
    childTaskId: invitesItem.taskId
  });
  expect(restore).toMatchObject({
    kind: "checklist-restore",
    taskId: offsite.id,
    childTaskId: invitesItem.taskId,
    title: "Send invites"
  });
}

/** The upload log: the server's view of this device's changes. */
function expectUploadedChanges(uploaded: SyncMutation[], compact: boolean) {
  const [flights, rooms, invites, reorder, remove, split, ...groups] = uploaded;
  const added = [flights, rooms, invites].map((mutation) => {
    if (mutation?.kind !== "checklist-add") throw new Error("Expected a checklist add.");
    expect(mutation.taskId).toBe(offsite.id);
    expect(mutation.items).toHaveLength(1);
    return mutation.items[0]!;
  });
  expect(added.map(({ title }) => title)).toEqual([
    "Book flights",
    "Reserve rooms",
    "Send invites"
  ]);
  const [flightsItem, roomsItem, invitesItem] = added;
  expect(reorder).toMatchObject({
    kind: "checklist-reorder",
    taskId: offsite.id,
    childTaskId: invitesItem!.taskId,
    afterId: flightsItem!.itemId,
    beforeId: roomsItem!.itemId
  });
  // Undo cancelled the unsent removal of the rooms on this device, so only the flights' removal,
  // which was kept, was sent, and no restore.
  expect(remove).toMatchObject({
    kind: "checklist-remove",
    taskId: offsite.id,
    childTaskId: flightsItem!.taskId
  });
  expect(
    uploaded.filter(({ kind }) => kind === "checklist-remove" || kind === "checklist-restore")
  ).toEqual([remove]);
  expect(split).toMatchObject({
    kind: "split-duration",
    taskId: report.id,
    expectedPlannedMinutes: 60,
    createdPlannedMinutes: 20,
    originalPlannedMinutes: 40
  });
  // The deleted capture and the split made from it never reach the server.
  expect(JSON.stringify(uploaded)).not.toContain("Call the caterer");
  if (compact) return;
  const [venuePrep, badges, badgeKit] = groups;
  expect(venuePrep).toMatchObject({
    kind: "group-as-checklist",
    title: "Venue prep",
    sources: [{ taskId: agenda.id }, { taskId: venue.id }]
  });
  if (badges?.kind !== "create") throw new Error("Expected the capture's create.");
  expect(badges.task.title).toBe("Order badges");
  expect(badgeKit).toMatchObject({
    kind: "group-as-checklist",
    title: "Badge kit",
    // Sources keep visible order, and the composer put the capture first.
    sources: [{ taskId: badges.task.id }, { taskId: nameTags.id }]
  });
}
