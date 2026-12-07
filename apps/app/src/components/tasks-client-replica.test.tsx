// @vitest-environment happy-dom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notifications, type TaskCardProps, type TaskComposerProps } from "@uredan/ui";
import type { PlannerReplica, PlannerReplicaOptions } from "@/lib/planner-replica";
import {
  entitlement,
  heldFetch,
  IDBKeyRange,
  indexedDB,
  instant,
  jsonResponse,
  options,
  ownerId,
  response,
  syncTasksToPlannerTasks,
  task,
  type PlannerTask,
  type PlannerSyncRequest,
  type SyncTask
} from "@/lib/planner-replica-test-support";

const injected = vi.hoisted(() => ({
  replicaOptions: {} as Partial<PlannerReplicaOptions>,
  replicas: [] as PlannerReplica[]
}));

vi.mock("@/lib/planner-replica", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/planner-replica")>();
  return {
    ...actual,
    createPlannerReplica(input: PlannerReplicaOptions) {
      const replica = actual.createPlannerReplica({ ...input, ...injected.replicaOptions });
      injected.replicas.push(replica);
      return replica;
    }
  };
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() })
}));
vi.mock("@/components/authenticated-product-shell", () => ({
  AUTHENTICATED_PRODUCT_IDENTITY_ID: "test-product-identity",
  ProductShellActions: () => null,
  useProductShellAccount: () => undefined,
  useProductShellQuickAdd: () => undefined,
  useAuthenticatedProductShell: () => ({
    braindumpCollapsed: true,
    focusBraindumpToggle: vi.fn(),
    setBraindumpCollapsed: vi.fn(),
    setMobileNavigationHidden: vi.fn()
  })
}));
vi.mock("@/hooks/use-desktop-fine-pointer", () => ({ useDesktopFinePointer: () => false }));
vi.mock("@/lib/task-completion-sound", () => ({
  playTaskCompletionSound: vi.fn(),
  prepareTaskCompletionSound: vi.fn()
}));
vi.mock("./tasks/task-view-sortable-list", () => ({
  TaskViewSortableList: ({
    tasks,
    renderTask
  }: {
    tasks: PlannerTask[];
    renderTask: (task: PlannerTask) => ReactNode;
  }) => tasks.map((task) => <div key={task.id}>{renderTask(task)}</div>)
}));
// Only the action controls are simplified. TasksClient owns all replica subscription,
// mutation, page loading, filtering and merging; none of that wiring is mocked.
vi.mock("@/components/task-card", () => ({
  TaskThumbnailCacheProvider: ({ children }: { children: ReactNode }) => children,
  TaskCard: ({ task, onToggle }: TaskCardProps) => (
    <button type="button" onClick={() => onToggle?.(task, { x: 0, y: 0 })}>
      Complete {task.title}
    </button>
  )
}));
vi.mock("@uredan/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/ui")>()),
  TaskComposer: ({ onSubmit, readOnly }: TaskComposerProps) => (
    <button
      type="button"
      disabled={readOnly}
      data-test-create-task
      onClick={() =>
        void onSubmit(
          "New local task",
          {
            plannedMinutes: null,
            priority: "none",
            listId: null,
            dueDate: null,
            openDetails: false,
            labelIds: [],
            attachments: []
          },
          {
            createMutationId: crypto.randomUUID(),
            labelAssignmentIdempotencyKey: crypto.randomUUID()
          }
        )
      }
    >
      Create task
    </button>
  )
}));

import { TasksClient } from "./tasks-client";

type ReplicaSnapshot = ReturnType<PlannerReplica["getSnapshot"]>;

/**
 * Resolves on the replica publish that satisfies `ready`. IndexedDB work can take seconds on a
 * loaded runner, so this waits for the publish itself, bounded by the 30 s test timeout, instead
 * of polling inside a fixed window.
 */
function replicaReaches(
  replica: PlannerReplica,
  ready: (snapshot: ReplicaSnapshot) => boolean
): Promise<void> {
  return new Promise((resolve) => {
    const unsubscribe = replica.subscribe(() => {
      if (!ready(replica.getSnapshot())) return;
      unsubscribe();
      resolve();
    });
    if (ready(replica.getSnapshot())) {
      unsubscribe();
      resolve();
    }
  });
}

/**
 * Flushes React until the container shows `text`. A Task Library render under happy-dom can take
 * most of a second on a loaded runner, so the 1 s default window is too short. A longer window
 * cannot hide the page races below: a reverted page never shows the server title again.
 */
async function untilRendered(container: HTMLElement, text: string): Promise<void> {
  await vi.waitFor(
    async () => {
      await act(async () => undefined);
      expect(container.textContent).toContain(text);
    },
    { timeout: 10_000, interval: 25 }
  );
}

describe("Task Library server pages with a live replica outbox", () => {
  let container: HTMLDivElement;
  let root: Root;
  let sync: ReturnType<typeof heldFetch>;
  let pages: ReturnType<typeof heldFetch>;
  // Set by a test to hold List catalog refetches; otherwise they answer at once.
  let lists: ReturnType<typeof heldFetch> | null;
  const first = task({ title: "First", createdAt: "2026-07-27T12:00:00.000Z" });
  const second = task({
    id: "00000000-0000-4000-8000-000000000002",
    title: "Second",
    createdAt: "2026-07-26T12:00:00.000Z"
  });

  function page(tasks: readonly SyncTask[]) {
    return {
      tasks: tasks.map((task) => ({ ...task, sortKey: 1024 })),
      nextCursor: null,
      total: tasks.length
    };
  }

  function visibleIds() {
    return [...container.querySelectorAll("[data-task-library-task]")].map((element) =>
      element.getAttribute("data-task-library-task")
    );
  }

  async function settlePage(
    request: Awaited<ReturnType<typeof pages.nextRequest>>,
    tasks: SyncTask[]
  ) {
    await act(async () => {
      request.respond(page(tasks));
    });
    // A server-only title proves the page reached the DOM before checking local mutations.
    await untilRendered(container, tasks.at(-1)!.title);
  }

  async function clickAndHoldSync(button: HTMLButtonElement) {
    let request!: Awaited<ReturnType<typeof sync.nextRequest>>;
    await act(async () => {
      button.click();
      request = await sync.nextRequest();
    });
    return request;
  }

  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("indexedDB", indexedDB);
    vi.stubGlobal("IDBKeyRange", IDBKeyRange);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    window.history.replaceState({}, "", "/tasks");
    sync = heldFetch();
    pages = heldFetch();
    lists = null;
    injected.replicas = [];
    injected.replicaOptions = options(`task-library-race-${crypto.randomUUID()}`, {
      initialTasks: [first, second],
      fetch: sync.fetch,
      retryDelaysMs: [0]
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), "https://app.uredan.test");
        const path = url.pathname;
        if (path === "/api/task-system/tasks") {
          if (url.searchParams.get("placement") === "unscheduled") return jsonResponse(page([]));
          return pages.fetch(input, init);
        }
        if (path === "/api/task-system/lists") {
          return lists ? lists.fetch(input, init) : jsonResponse({ lists: [] });
        }
        if (path === "/api/task-system/labels") return jsonResponse({ labels: [] });
        if (path === "/api/task-system/saved-views") return jsonResponse({ views: [] });
        if (path === "/api/task-system/statuses/tasks") return jsonResponse({ selections: [] });
        throw new Error(`Unexpected client request: ${path}`);
      })
    );
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <TasksClient
          initialTasks={syncTasksToPlannerTasks([first, second])}
          initialView="all"
          initialCompletion="active"
          today="2026-07-28"
          timeZone="Europe/Zagreb"
          mode="live"
          entitlement={entitlement}
          user={{ id: ownerId, name: "Test owner", email: "owner@example.test" }}
          offlineReplicaOwnerId={ownerId}
          offlineReplicaSessionBinding={"a".repeat(64)}
        />
      );
    });
    await act(async () => {
      const replica = injected.replicas[0]!;
      await replicaReaches(replica, (snapshot) => snapshot.initialized || !!snapshot.storageError);
      const snapshot = replica.getSnapshot();
      expect(snapshot.initialized, snapshot.storageError ?? "Replica initialization").toBe(true);
    });
    await settlePage(await pages.nextRequest(), [first, second]);
    // The normal offline hook starts an initial pull. Finish it before testing mutations.
    const initialSync = await sync.nextRequest();
    await act(async () => {
      initialSync.respond(
        response({
          changes: [first, second].map((task) => ({ kind: "upsert", revision: "1", task }))
        })
      );
      await replicaReaches(
        injected.replicas[0]!,
        (snapshot) => snapshot.lastSyncedAt === instant && snapshot.phase === "idle"
      );
    });
    expect(visibleIds()).toEqual([first.id, second.id]);
  });

  afterEach(async () => {
    await act(async () => {
      // Settle held commands even when a regression assertion fails, so teardown
      // does not obscure the DOM failure with an unhandled drain rejection.
      sync.dispose((held) => {
        const request = JSON.parse(String(held.init?.body)) as PlannerSyncRequest;
        return response({
          results: request.mutations.map(({ mutationId }) => ({
            mutationId,
            status: "applied",
            revision: "2"
          })),
          cursor: "2"
        });
      });
      pages.dispose(() => page([]));
      lists?.dispose(() => ({ lists: [] }));
      for (const replica of injected.replicas) {
        await replicaReaches(replica, (snapshot) => snapshot.phase !== "syncing");
        await replica.purge();
      }
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("does not resurrect a completed task when a stale page resolves before sync", async () => {
    // Start the background page first so its response describes the pre-mutation world.
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    const stalePage = await pages.nextRequest();
    const complete = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Complete First"
    );
    expect(complete).toBeDefined();
    const pendingSync = await clickAndHoldSync(complete!);
    const request = JSON.parse(String(pendingSync.init?.body)) as PlannerSyncRequest;
    expect(String(pendingSync.input)).toBe("/api/sync");
    expect(request.mutations).toEqual([
      expect.objectContaining({ kind: "set-completion", taskId: first.id, completed: true })
    ]);
    expect(injected.replicas[0]!.getSnapshot().pendingCount).toBe(1);
    expect(visibleIds()).toEqual([second.id]);

    await settlePage(stalePage, [first, { ...second, title: "Survivor from stale page" }]);

    expect(injected.replicas[0]!.getSnapshot().pendingCount).toBe(1);
    expect(visibleIds()).toEqual([second.id]);

    await act(async () => {
      pendingSync.respond(
        response({
          results: [
            { mutationId: request.mutations[0]!.mutationId, status: "applied", revision: "2" }
          ],
          changes: [
            {
              kind: "upsert",
              revision: "2",
              task: { ...first, completedAt: instant, revision: "2" }
            }
          ],
          cursor: "2"
        })
      );
      await replicaReaches(injected.replicas[0]!, (snapshot) => snapshot.pendingCount === 0);
    });
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    const freshPage = await pages.nextRequest();
    await settlePage(freshPage, [{ ...second, title: "Server renamed survivor", version: 5 }]);
    expect(visibleIds()).toEqual([second.id]);
    expect(container.textContent).toContain("Server renamed survivor");

    // The sync's trailing status publishes (syncing, then idle) must not restore the replica view.
    await replicaReaches(injected.replicas[0]!, (snapshot) => snapshot.phase === "idle");
    await act(async () => undefined);
    expect(visibleIds()).toEqual([second.id]);
    expect(container.textContent).toContain("Server renamed survivor");
  });

  it("keeps a new task in position through a stale page and accepts server order after sync", async () => {
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    const stalePage = await pages.nextRequest();
    const create = container.querySelector<HTMLButtonElement>("[data-test-create-task]");
    expect(create).not.toBeNull();
    const pendingSync = await clickAndHoldSync(create!);
    const request = JSON.parse(String(pendingSync.init?.body)) as PlannerSyncRequest;
    expect(String(pendingSync.input)).toBe("/api/sync");
    expect(request.mutations).toEqual([
      expect.objectContaining({
        kind: "create",
        task: expect.objectContaining({ title: "New local task" })
      })
    ]);
    const created = injected.replicas[0]!.getSnapshot().syncTasks.find(
      (task) => task.title === "New local task"
    )!;
    expect(created).toBeDefined();
    const localOrder = [created.id, first.id, second.id];
    expect(injected.replicas[0]!.getSnapshot().pendingCount).toBe(1);
    expect(visibleIds()).toEqual(localOrder);

    await settlePage(stalePage, [first, { ...second, title: "Survivor from stale page" }]);

    expect(injected.replicas[0]!.getSnapshot().pendingCount).toBe(1);
    expect(visibleIds()).toEqual(localOrder);

    // The capture's post-sync refresh refetches the List catalog. Hold it so it lands after the
    // fresh page below, the order in which a reloaded catalog used to restore the replica view.
    const heldLists = heldFetch();
    lists = heldLists;
    await act(async () => {
      pendingSync.respond(
        response({
          results: [
            { mutationId: request.mutations[0]!.mutationId, status: "applied", revision: "2" }
          ],
          changes: [
            { kind: "upsert", revision: "2", task: { ...created, revision: "2", version: 1 } }
          ],
          cursor: "2"
        })
      );
      await replicaReaches(injected.replicas[0]!, (snapshot) => snapshot.pendingCount === 0);
    });
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    const freshPage = await pages.nextRequest();
    // Deliberately different order and membership proves the page is authoritative again.
    await settlePage(freshPage, [
      second,
      { ...created, title: "Server renamed creation", version: 5 }
    ]);
    expect(visibleIds()).toEqual([second.id, created.id]);
    expect(container.textContent).toContain("Server renamed creation");

    // Neither the unchanged catalog nor the synced capture's older copy may revert that page.
    await heldLists.nextRequest();
    await act(async () => heldLists.dispose(() => ({ lists: [] })));
    await act(async () => undefined);
    expect(visibleIds()).toEqual([second.id, created.id]);
    expect(container.textContent).toContain("Server renamed creation");
  });

  it("keeps an accepted server page when the replica publishes only a status change", async () => {
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    // Nothing is pending, so this page's order and record outrank the replica's.
    await settlePage(await pages.nextRequest(), [
      second,
      { ...first, title: "Server renamed first", version: 5 }
    ]);
    expect(visibleIds()).toEqual([second.id, first.id]);
    const replica = injected.replicas[0]!;
    const replicaTasks = replica.getSnapshot().tasks;

    // A sync cycle without task changes publishes phase and lastSyncedAt only.
    await act(async () => {
      const cycle = replica.sync();
      (await sync.nextRequest()).respond(response());
      await cycle;
    });
    await replicaReaches(replica, (snapshot) => snapshot.phase === "idle");
    await act(async () => undefined);

    expect(replica.getSnapshot().tasks).toBe(replicaTasks);
    expect(visibleIds()).toEqual([second.id, first.id]);
    expect(container.textContent).toContain("Server renamed first");
  });
});

describe("the offline Tasks shell served while the browser is online", () => {
  const saved = task({ title: "Saved on this device", createdAt: "2026-07-27T12:00:00.000Z" });

  it("reads only the device replica and never syncs or records a shared sync error", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("indexedDB", indexedDB);
    vi.stubGlobal("IDBKeyRange", IDBKeyRange);
    // The service worker served the shell after a slow navigation: the browser is online.
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    window.history.replaceState({}, "", "/tasks/all");
    const errorToast = vi.spyOn(notifications, "error");
    const databaseName = `task-library-shell-${crypto.randomUUID()}`;
    const { createPlannerReplica } =
      await vi.importActual<typeof import("@/lib/planner-replica")>("@/lib/planner-replica");

    // An earlier online session left a synced replica on this device.
    const seed = createPlannerReplica(
      options(databaseName, {
        fetch: vi.fn(async () =>
          jsonResponse(response({ changes: [{ kind: "upsert", revision: "1", task: saved }] }))
        ) as typeof fetch
      })
    );
    await seed.initialize();
    await seed.sync();
    seed.close();

    // A failing server would record `lastError` if the shell ever synced.
    const shellSync = vi.fn(async () => new Response("Unauthorized", { status: 401 }));
    const { online: _online, ...shellOptions } = options(databaseName, {
      fetch: shellSync as typeof fetch
    });
    injected.replicas = [];
    injected.replicaOptions = shellOptions;
    const serverRead = vi.fn(async () => {
      throw new Error("The offline shell must not reach the server.");
    });
    vi.stubGlobal("fetch", serverRead);

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          <TasksClient
            initialTasks={[]}
            initialView="all"
            initialCompletion="active"
            today="2026-07-28"
            timeZone="Europe/Zagreb"
            mode="live"
            entitlement={entitlement}
            user={{ id: ownerId, name: "Test owner", email: "owner@example.test" }}
            offlineReplicaOwnerId={ownerId}
            offlineRestore
          />
        );
      });
      const replica = injected.replicas[0]!;
      await untilRendered(container, saved.title);

      const create = container.querySelector<HTMLButtonElement>("[data-test-create-task]");
      expect(create?.disabled).toBe(false);
      await act(async () => create!.click());
      await replicaReaches(replica, (snapshot) => snapshot.pendingCount === 1);

      // Reconnect-style events that drain a normal page change nothing here.
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await act(async () => replica.sync());

      // List writes go straight to the server, so the shell offers them as offline.
      const createList = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Create a List"]'
      );
      expect(createList?.disabled).toBe(true);
      expect(createList?.title).toBe("Connect to the internet to change Lists.");

      // Select all uses the replica, which still holds the pending capture.
      const buttons = () => [...container.querySelectorAll<HTMLButtonElement>("button")];
      await act(async () =>
        buttons()
          .find((button) => button.textContent === "Select")!
          .click()
      );
      await act(async () =>
        buttons()
          .find((button) => button.textContent === "Select all filtered")!
          .click()
      );
      await untilRendered(container, "2 selected");

      expect(replica.getSnapshot()).toMatchObject({
        phase: "offline",
        pendingCount: 1,
        syncError: null
      });
      expect(shellSync).not.toHaveBeenCalled();
      expect(serverRead).not.toHaveBeenCalled();
      expect(errorToast).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        for (const replica of injected.replicas) await replica.purge();
        root.unmount();
      });
      container.remove();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });
});
