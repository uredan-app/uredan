import { expect, type Page } from "@playwright/test";
import { linearAvailableFixture, linearAvailableIds as f } from "../test-fixtures/linear-available";
import type { LinearCaptureRequest } from "../src/lib/linear-available-work-client";
import {
  linearHostSeed,
  syntheticListId,
  syntheticSeedId
} from "../test-fixtures/linear-drag/seeds";
import { configuredQuickLinks } from "../test-fixtures/linear-drag/quick-links";
import { linearTaskSourceFixture } from "../test-fixtures/linear-task-sources";

export type Host = "planner" | "tasks";
export async function setup(page: Page) {
  const captures: LinearCaptureRequest[] = [];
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
    sourceDisconnected: false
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
              ...seed
            }
          ]
        : []),
      ...(task ? [task] : [])
    ];
    const reply = (value: unknown, status = 200) => route.fulfill({ status, json: value });
    const captureRoute = url.pathname === "/api/work-sources/items/v2/task";
    const bulkRead = url.pathname === "/api/task-system/statuses/tasks";
    if (
      (captureRoute && request.method() !== "POST") ||
      (!captureRoute && request.method() !== "GET" && !(bulkRead && request.method() === "POST"))
    ) {
      unexpected.push(`${request.method()} ${url.pathname}`);
      return reply({}, 500);
    }
    if (url.pathname === "/api/work-sources/available/v2")
      return reply({
        items: [],
        nextCursor: null,
        sourcesConfigured: false,
        facets: { organizations: [], repositories: [] }
      });
    if (url.pathname === "/api/work-sources/available/v3") {
      const available = linearAvailableFixture();
      const kind = url.searchParams.get("itemKind");
      return reply({
        ...available,
        nextCursor: null,
        items: available.items.filter((item) => !kind || item.itemKind === kind)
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
    const sourceTaskId = url.pathname.match(
      /^\/api\/task-system\/tasks\/([^/]+)\/external-source\/v2$/
    )?.[1];
    if (sourceTaskId === f.task || (seed && sourceTaskId === syntheticSeedId)) {
      sourceReads.push(url.pathname);
      if (state.sourceReadFailure) return reply({}, 503);
      const resourceKind =
        captures.at(-1)?.captureHandle === "synthetic.project.handle" ? "project" : "issue";
      return reply({
        taskId: sourceTaskId,
        sources: [
          {
            ...linearTaskSourceFixture(resourceKind),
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
      return reply({ items: [], taskVersion: 1 });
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
    if (url.pathname === "/api/daily-planning") return reply({ session: null });
    if (url.pathname === "/api/preferences/planner-quick-links") return reply(configuredQuickLinks);
    unexpected.push(`${request.method()} ${url.pathname}`);
    return reply({}, 500);
  });
  return { captures, unexpected, state, reads, sourceReads, navigations };
}

export async function mount(page: Page, host: Host, query = "") {
  await page.goto(`/?host=${host}${query}`);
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
    for (const x of [rectangle.left + 3, rectangle.right - 3]) {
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
