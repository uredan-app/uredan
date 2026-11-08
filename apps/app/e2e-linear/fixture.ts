import { z } from "zod";
import { expect, type Page } from "@playwright/test";
import { linearAvailableFixture, linearAvailableIds as f } from "../test-fixtures/linear-available";
import {
  taskIntegrationSourceDetachV2ClientInputSchema,
  type TaskIntegrationSourceDetachV2Intent
} from "../src/lib/task-integration-source-detach-client";
import type { LinearCaptureRequest } from "../src/lib/linear-available-work-client";
import {
  linearHostSeed,
  syntheticListId,
  syntheticSeedId
} from "../test-fixtures/linear-drag/seeds";
import { configuredQuickLinks } from "../test-fixtures/linear-drag/quick-links";
import { linearTaskSourceFixture } from "../test-fixtures/linear-task-sources";
import { linearReviewAccounts } from "../test-fixtures/linear-issue-review";

export type Host = "planner" | "tasks";
export async function setup(
  page: Page,
  options: {
    githubSourcesConfigured?: boolean;
    available?: (query: URLSearchParams, capturedItemId: string | null) => unknown;
  } = {}
) {
  const captures: LinearCaptureRequest[] = [];
  const detaches: TaskIntegrationSourceDetachV2Intent[] = [];
  const updates: { taskId: string; expectedVersion: number }[] = [];
  const detachedTaskIds = new Set<string>();
  const receipts = new Map<string, TaskIntegrationSourceDetachV2Intent>();
  const versions = new Map<string, number>();
  const unexpected: string[] = [];
  const reads: string[] = [];
  const sourceReads: string[] = [];
  const navigations: string[] = [];
  await page.exposeFunction("recordSyntheticNavigation", (href: string) => navigations.push(href));
  await page.addInitScript(() => {
    window.addEventListener("synthetic-navigation", (event) => {
      void (
        window as unknown as { recordSyntheticNavigation: (href: string) => Promise<void> }
      ).recordSyntheticNavigation((event as CustomEvent<string>).detail);
    });
  });
  const state = {
    outcome: "created" as "created" | "already_linked" | "unknown",
    readFailure: false,
    trashed: false,
    sourceReadFailure: false,
    sourceUnavailable: false,
    sourceDisconnected: false,
    unlinkOutcome: "confirmed" as "confirmed" | "rejected" | "unknown" | "lost_ack",
    sourceVersion: 1
  };
  let task: Record<string, unknown> | null = null;
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const seed = linearHostSeed(new URL(page.url()).searchParams.get("seed"));
    const rows = [
      ...(seed
        ? [
            {
              notes: null,
              plannedMinutes: null,
              plannedStartMinutes: null,
              completedAt: null,
              listId: null,
              organizationSortKey: null,
              dueDate: null,
              dueTime: null,
              createdAt: "2026-10-09T03:00:00Z",
              labels: [],
              ...(new URL(page.url()).searchParams.get("view") === "trash"
                ? { deletedAt: "2026-10-09T04:00:00.000Z", trashed: true }
                : {}),
              ...seed,
              ...(versions.has(seed.id) ? { version: versions.get(seed.id) } : {})
            }
          ]
        : []),
      ...(task ? [task] : [])
    ];
    const reply = (value: unknown, status = 200) => route.fulfill({ status, json: value });
    const pendingTask = url.pathname.match(
      /^\/api\/task-system\/tasks\/([^/]+)\/external-issues\/pending$/
    )?.[1];
    if (pendingTask && request.method() === "GET")
      return reply({ provider: "linear", taskId: pendingTask, operation: null });
    const captureRoute = url.pathname === "/api/work-sources/items/v2/task";
    const sourceTaskId = url.pathname.match(
      /^\/api\/task-system\/tasks\/([^/]+)\/external-source\/v2$/
    )?.[1];
    const detachRoute =
      request.method() === "DELETE" &&
      (sourceTaskId === f.task || (seed && sourceTaskId === syntheticSeedId));
    const updateRoute =
      request.method() === "PATCH" && url.pathname === `/api/task-system/tasks/${f.task}`;
    const bulkRead = url.pathname === "/api/task-system/statuses/tasks";
    if (
      (captureRoute && request.method() !== "POST") ||
      (!captureRoute &&
        !detachRoute &&
        !updateRoute &&
        request.method() !== "GET" &&
        !(bulkRead && request.method() === "POST"))
    ) {
      unexpected.push(`${request.method()} ${url.pathname}`);
      return reply({}, 500);
    }
    if (url.pathname === "/api/work-sources/available/v2")
      return reply({
        items: [],
        nextCursor: null,
        sourcesConfigured: options.githubSourcesConfigured ?? false,
        facets: { organizations: [], repositories: [] }
      });
    if (url.pathname === "/api/work-sources/available/v3") {
      const capturedItemId =
        task && !detachedTaskIds.has(f.task)
          ? captures.at(-1)?.captureHandle === "synthetic.project.handle"
            ? f.project
            : f.issue
          : null;
      if (options.available) return reply(options.available(url.searchParams, capturedItemId));
      const available = linearAvailableFixture();
      const kind = url.searchParams.get("itemKind");
      return reply({
        ...available,
        nextCursor: null,
        items: available.items.filter(
          (item) => (!kind || item.itemKind === kind) && item.id !== capturedItemId
        )
      });
    }
    if (captureRoute) {
      const capture = request.postDataJSON() as LinearCaptureRequest;
      captures.push(capture);
      if (state.outcome === "unknown") return reply({}, 503);
      if (state.outcome === "created") {
        const destination = capture.destination;
        task = {
          id: f.task,
          title: "Canonical captured task",
          priority: destination.kind === "important" ? "high" : "none",
          completed: false,
          plannedDate:
            destination.kind === "planner_date"
              ? destination.plannedDate
              : destination.kind === "today"
                ? "2026-10-09"
                : null,
          backlogWeekStart:
            destination.kind === "weekly_backlog" ? destination.backlogWeekStart : null,
          sortKey: "beforeTaskId" in destination && destination.beforeTaskId ? 512 : 2048,
          rolloverCount: 0,
          version: 1,
          notes: null,
          plannedMinutes: null,
          plannedStartMinutes: null,
          completedAt: null,
          listId: destination.kind === "list" ? destination.listId : null,
          organizationSortKey: null,
          dueDate: null,
          dueTime: null,
          createdAt: "2026-10-09T03:00:00Z",
          labels: []
        };
      }
      detachedTaskIds.delete(f.task);
      return reply(
        {
          provider: "linear",
          itemId: capture.captureHandle === "synthetic.project.handle" ? f.project : f.issue,
          taskId: f.task,
          linkId: f.link,
          result: state.outcome,
          requestedDestination: capture.destination
        },
        state.outcome === "created" ? 201 : 200
      );
    }
    if (url.pathname === `/api/task-system/tasks/${f.task}`) {
      if (updateRoute) {
        const parsed = z
          .object({
            action: z.literal("update"),
            mutationId: z.uuid(),
            expectedVersion: z.number().int().positive(),
            values: z.object({ notes: z.string().max(40000).nullable() }).strict()
          })
          .strict()
          .safeParse(request.postDataJSON());
        if (!parsed.success || !task) {
          unexpected.push("Invalid synthetic notes update");
          return reply({}, 400);
        }
        updates.push({ taskId: f.task, expectedVersion: parsed.data.expectedVersion });
        if (parsed.data.expectedVersion !== task.version) return reply({}, 409);
        task = { ...task, notes: parsed.data.values.notes, version: Number(task.version) + 1 };
        return reply({ task });
      }
      reads.push(url.pathname);
      if (state.readFailure) return reply({}, 503);
      return reply({
        task: {
          ...(task ?? {
            id: f.task,
            title: "Existing linked task",
            priority: "none",
            completedAt: null,
            plannedDate: "2026-10-15",
            backlogWeekStart: null,
            sortKey: 1024,
            rolloverCount: 0,
            version: 1,
            notes: null,
            plannedMinutes: null,
            plannedStartMinutes: null,
            listId: null,
            organizationSortKey: null,
            dueDate: null,
            dueTime: null,
            createdAt: "2026-10-09T03:00:00Z",
            labels: []
          }),
          ...(state.trashed ? { deletedAt: "2026-10-09T04:00:00Z" } : {})
        }
      });
    }
    if (sourceTaskId === f.task || (seed && sourceTaskId === syntheticSeedId)) {
      if (detachRoute) {
        const parsed = taskIntegrationSourceDetachV2ClientInputSchema.safeParse({
          taskId: sourceTaskId,
          ...request.postDataJSON()
        });
        if (!parsed.success || parsed.data.linkId !== f.link) {
          unexpected.push("Invalid exact source DELETE");
          return reply({}, 400);
        }
        const intent = parsed.data;
        detaches.push(intent);
        const receiptKey = `${sourceTaskId}:${intent.idempotencyKey}`;
        const previous = receipts.get(receiptKey);
        if (previous && JSON.stringify(previous) !== JSON.stringify(intent)) {
          unexpected.push("Changed source receipt replay");
          return reply({}, 409);
        }
        if (previous) return reply({ taskId: sourceTaskId, linkId: f.link, detached: true });
        if (state.unlinkOutcome === "unknown") return reply({}, 503);
        if (
          state.unlinkOutcome === "rejected" ||
          intent.expectedLinkVersion !== state.sourceVersion
        )
          return reply({}, 409);
        if (detachedTaskIds.has(sourceTaskId)) return reply({}, 404);
        receipts.set(receiptKey, intent);
        detachedTaskIds.add(sourceTaskId);
        versions.set(
          sourceTaskId,
          (versions.get(sourceTaskId) ?? Number(task?.version ?? seed?.version ?? 1)) + 1
        );
        if (task && sourceTaskId === f.task)
          task = { ...task, version: versions.get(sourceTaskId) };
        return state.unlinkOutcome === "lost_ack"
          ? reply({}, 503)
          : reply({ taskId: sourceTaskId, linkId: f.link, detached: true });
      }
      sourceReads.push(url.pathname);
      if (state.sourceReadFailure) return reply({}, 503);
      const resourceKind =
        captures.at(-1)?.captureHandle === "synthetic.project.handle" ? "project" : "issue";
      return reply({
        taskId: sourceTaskId,
        sources: detachedTaskIds.has(sourceTaskId)
          ? []
          : [
              {
                ...linearTaskSourceFixture(resourceKind),
                linkVersion: state.sourceVersion,
                ...(state.sourceUnavailable || state.sourceDisconnected
                  ? { sourceState: "unavailable", externalHref: null }
                  : {}),
                ...(state.sourceDisconnected ? { connectionState: "disconnected" } : {})
              }
            ]
      });
    }
    const knownTaskId = (id: string | null) =>
      id === f.task || Boolean(seed && id === syntheticSeedId);
    if (url.pathname === "/api/task-attachments" && knownTaskId(url.searchParams.get("taskId")))
      return reply({ attachments: [] });
    if (url.pathname === "/api/push-subscriptions")
      return reply({ available: false, subscribed: false, subscriptionCount: 0 });
    if (
      [f.task, ...(seed ? [syntheticSeedId] : [])].some(
        (id) => url.pathname === `/api/task-system/tasks/${id}/checklist-tasks`
      )
    )
      return reply({
        items: [],
        taskVersion: Number(task?.version ?? versions.get(syntheticSeedId) ?? seed?.version ?? 1)
      });
    if (
      [f.task, ...(seed ? [syntheticSeedId] : [])].some(
        (id) => url.pathname === `/api/task-system/tasks/${id}/reminder`
      )
    )
      return reply({ reminder: null });
    if (
      url.pathname === "/api/task-system/recurrence" &&
      knownTaskId(url.searchParams.get("taskId"))
    )
      return reply({ series: null, futureDates: [] });
    if (url.pathname === "/api/integrations/gmail/accounts")
      return reply({
        enabled: false,
        available: false,
        readOnly: new URL(page.url()).searchParams.get("readOnly") === "true",
        captureEnabled: false,
        draftRolloutEnabled: false,
        accounts: []
      });
    if (url.pathname === "/api/integrations/linear/accounts")
      return reply({
        ...linearReviewAccounts(),
        enabled: false,
        available: false,
        issueCreateAvailable: false,
        accounts: []
      });
    if (url.pathname === "/api/task-system/tasks") {
      const projected = rows.filter((row) => {
        const trashed = Boolean(row.deletedAt || row.trashed);
        if ((url.searchParams.get("view") === "trash") !== trashed) return false;
        return (
          url.searchParams.get("placement") !== "unscheduled" ||
          (!row.plannedDate && !row.backlogWeekStart)
        );
      });
      return reply({ tasks: projected, total: projected.length, nextCursor: null });
    }
    if (url.pathname === "/api/tasks")
      return reply({
        tasks: rows.filter((row) => !row.deletedAt && !row.trashed),
        nextCursor: null
      });
    if (url.pathname === "/api/task-system/lists")
      return reply({
        lists: [
          {
            id: syntheticListId,
            name: "Synthetic List",
            icon: null,
            colorToken: null,
            parentListId: null,
            sortKey: 1024,
            archivedAt: null,
            version: 1
          }
        ]
      });
    if (url.pathname === `/api/task-system/lists/${syntheticListId}/labels`)
      return reply({ labels: [] });
    if (url.pathname === "/api/task-system/labels") return reply({ labels: [] });
    if (url.pathname === "/api/task-system/saved-views") return reply({ views: [] });
    if (url.pathname === "/api/task-system/statuses/tasks") return reply({ selections: [] });
    if (url.pathname === "/api/preferences/daily-capacity")
      return reply({ dailyCapacityMinutes: 360 });
    // Tasks reads these in the background so "Move to tomorrow" never waits on them.
    if (url.pathname === "/api/preferences/working-hours")
      return reply({ workingHours: { startMinutes: 540, endMinutes: 1020 } });
    if (url.pathname === "/api/preferences/planning-increment")
      return reply({ planningIncrementMinutes: 15 });
    if (url.pathname === "/api/daily-planning") return reply({ session: null });
    if (url.pathname === "/api/preferences/planner-quick-links") return reply(configuredQuickLinks);
    unexpected.push(`${request.method()} ${url.pathname}`);
    return reply({}, 500);
  });
  return { captures, detaches, updates, unexpected, state, reads, sourceReads, navigations };
}

export async function mount(page: Page, host: Host, query = "") {
  await page.goto(`/?host=${host}${query}`, { waitUntil: "domcontentloaded" });
  const tab = page.locator('[data-work-source-tab="linear"]');
  await expect(tab).toBeVisible();
  await tab.click();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await expect(
    page.locator(`#${host}-linear-available-work [data-available-work-item="${f.issue}"]`)
  ).toBeVisible();
}

export async function beginDrag(page: Page, host: Host, itemId: string = f.issue) {
  const row = page.locator(`#${host}-linear-available-work [data-available-work-item="${itemId}"]`);
  await expect(row).toHaveAttribute("draggable", "true");
  const point = await row.evaluate((element) => {
    const rectangle = element.getBoundingClientRect();
    // Leave enough non-control padding for the rail's final fractional-pixel
    // settling; a three-pixel border origin can move outside before mouseDown.
    for (const x of [rectangle.left + 12, rectangle.right - 12]) {
      for (const y of [
        rectangle.top + 12,
        rectangle.top + rectangle.height / 2,
        rectangle.bottom - 3
      ]) {
        const hit = document.elementFromPoint(x, y);
        if (
          hit &&
          element.contains(hit) &&
          !hit.closest('a,button,input,textarea,select,[role="button"],[role="link"]')
        )
          return { x: x - rectangle.left, y: y - rectangle.top };
      }
    }
    throw new Error("The rendered source row has no non-control drag origin.");
  });
  // Wait for the source's real geometry to settle and let Playwright scroll it
  // into view before pressing its non-control padding.
  await row.hover({ position: point });
  const bounds = await row.boundingBox();
  expect(bounds).not.toBeNull();
  await page.mouse.down();
  await page.mouse.move(bounds!.x + point.x + 15, bounds!.y + point.y + 15, { steps: 5 });
  await expect(page.locator('[data-work-source-drop-destination="braindump"]')).toBeVisible();
}

export async function moveTo(page: Page, selector: string, position?: { x: number; y: number }) {
  const target = page.locator(selector).first();
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  expect(box).not.toBeNull();
  const x = box!.x + (position?.x ?? box!.width / 2);
  const y = box!.y + (position?.y ?? box!.height * 0.7);
  await page.mouse.move(x, y, { steps: 12 });
  // Both engines need another motion to deliver a native dragover.
  await page.mouse.move(x + 1, y + 1);
}
