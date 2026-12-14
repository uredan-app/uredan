// @vitest-environment happy-dom

/**
 * Undo after Move to Trash in Planner (ADR 0055, "Task restore"; Track B step B4): a Move to
 * Trash that never left this device is undone on the device, offline too, with nothing sent.
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notifications } from "@uredan/ui";
import type { PlannerReplica, PlannerReplicaOptions } from "@/lib/planner-replica";
import { syncLockName } from "@/lib/planner-replica/storage";
import { restoredCopyTaskId } from "@/lib/planner-sync-protocol/restore-retry";
import { TestLockManager } from "@/lib/planner-replica-tab-test-support";
import {
  entitlement,
  IDBKeyRange,
  instant,
  jsonResponse,
  options,
  syncTasksToPlannerTasks,
  type PlannerTask,
  type SyncTask
} from "@/lib/planner-replica-test-support";
import {
  catalogResponse,
  FakeTaskServer,
  fixtureIds,
  fixtureOtherTask,
  fixtureSourceTask,
  parseRequestBody,
  queuedMutations,
  recordNotifications,
  type RecordedRequest
} from "./page-client-commands-test-support";
import type { SortableTaskProps } from "./planner/planner-runtime";

// Each case mounts the whole Planner over IndexedDB; a loaded runner needs the headroom.
vi.setConfig({ testTimeout: 180_000, hookTimeout: 60_000 });

const injected = vi.hoisted(() => ({
  replicaOptions: {} as Partial<PlannerReplicaOptions>,
  replicas: [] as PlannerReplica[],
  cards: new Map<string, SortableTaskProps>(),
  inspector: null as {
    task: PlannerTask;
    onDelete: (task: PlannerTask) => Promise<void> | void;
  } | null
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
  ProductShellActions: ({ children }: { children: ReactNode }) => children,
  ProductShellCenter: ({ children }: { children: ReactNode }) => children,
  useProductShellAccount: () => undefined,
  useProductShellQuickAdd: () => undefined,
  useAuthenticatedProductShell: () => ({
    braindumpCollapsed: false,
    mobilePlannerView: "planner",
    initializeMobilePlannerView: vi.fn(),
    focusBraindumpToggle: vi.fn(),
    setBraindumpCollapsed: vi.fn(),
    setMobileNavigationHidden: vi.fn(),
    setMobilePlannerView: vi.fn()
  })
}));
vi.mock("./theme-runtime", () => ({
  ThemePreferenceSync: () => null,
  useThemeRuntime: () => ({
    appearance: { colorMode: "system", visualTheme: "neutral" },
    phase: "day"
  })
}));
vi.mock("@/lib/task-completion-sound", () => ({
  playTaskCompletionSound: vi.fn(),
  prepareTaskCompletionSound: vi.fn()
}));
vi.mock("@uredan/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/ui")>()),
  QuickAddPopup: ({ children }: { children: ReactNode }) => children,
  QuickAddPanel: () => null,
  DayTimeline: () => null
}));
vi.mock("@/hooks/use-desktop-fine-pointer", () => ({ useDesktopFinePointer: () => false }));
// The card and the details view are the seams: opening a card's details and its Move to Trash
// are the Planner's entry points. Everything after (replica writes, sync, notices) stays real.
vi.mock("./planner/planner-runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./planner/planner-runtime")>();
  return {
    ...actual,
    SortableTask: (props: SortableTaskProps) => {
      injected.cards.set(props.task.id, props);
      return <div data-trash-test-task={props.task.id}>{props.task.title}</div>;
    }
  };
});
vi.mock("./task-inspector", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./task-inspector")>()),
  TaskInspector: (props: NonNullable<typeof injected.inspector>) => {
    injected.inspector = props;
    return null;
  }
}));

import { PlannerClient } from "./planner-client";

type ReplicaSnapshot = ReturnType<PlannerReplica["getSnapshot"]>;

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

async function until(assertion: () => void): Promise<void> {
  await vi.waitFor(
    async () => {
      await act(async () => undefined);
      assertion();
    },
    { timeout: 60_000, interval: 25 }
  );
}

let container: HTMLDivElement;
let root: Root;
let online: boolean;
let requests: RecordedRequest[];
let server: FakeTaskServer;
let notices: ReturnType<typeof recordNotifications>;
/**
 * When set, the server answers an uploaded `restore` as a task deleted forever on another device:
 * a `deleted` conflict, with the task's Trash row removed in the same answer. `FakeTaskServer`
 * applies every upload, so this suite rewrites its answer.
 */
let deletedForeverOnRestore: boolean;

async function syncAnswer(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const answer = await server.fetch(input, init);
  const sent = (parseRequestBody(init) as { mutations?: Array<Record<string, unknown>> }).mutations;
  const restores = (sent ?? []).filter(({ kind }) => kind === "restore");
  if (!deletedForeverOnRestore || restores.length === 0) return answer;
  const json = (await answer.json()) as {
    cursor: string;
    results: Array<{ mutationId: string }>;
    changes: unknown[];
  };
  const restored = new Map(restores.map(({ mutationId, taskId }) => [mutationId, taskId]));
  json.results = json.results.map((result) =>
    restored.has(result.mutationId)
      ? {
          mutationId: result.mutationId,
          status: "conflict",
          reason: "deleted",
          fields: [],
          serverTask: null
        }
      : result
  );
  json.changes = [
    ...json.changes,
    ...[...restored.values()].map((taskId) => ({
      kind: "entity-delete",
      revision: json.cursor,
      entityKind: "trashed-task",
      entityId: taskId
    }))
  ];
  return new Response(JSON.stringify(json), { status: answer.status, headers: answer.headers });
}

function replica(): PlannerReplica {
  return injected.replicas[0]!;
}

function card(taskId: string): SortableTaskProps {
  const props = injected.cards.get(taskId);
  expect(props, `Planner card ${taskId}`).toBeDefined();
  return props!;
}

function visibleCards(): string[] {
  return [
    ...new Set(
      [...container.querySelectorAll("[data-trash-test-task]")].map((element) =>
        element.getAttribute("data-trash-test-task")!
      )
    )
  ];
}

function announcement(): string {
  return container.querySelector("[data-planner-action-announcement]")?.textContent ?? "";
}

async function mount(seed: SyncTask[], features?: string) {
  injected.cards.clear();
  injected.replicas = [];
  injected.inspector = null;
  server = new FakeTaskServer(seed, { features });
  deletedForeverOnRestore = false;
  const owner = `owner-${crypto.randomUUID()}`;
  injected.replicaOptions = options(`planner-trash-${crypto.randomUUID()}`, {
    ownerId: owner,
    initialTasks: seed,
    fetch: syncAnswer as typeof fetch,
    online: () => online,
    retryDelaysMs: [0]
  });
  await act(async () => {
    root.render(
      <PlannerClient
        initialTasks={syncTasksToPlannerTasks(seed)}
        initialStartDate="2026-07-27"
        initialToday="2026-07-28"
        initialSelectedDate="2026-07-28"
        offlineAccessEndsAt="2099-01-01T00:00:00.000Z"
        syncScopeToken={"a".repeat(64)}
        entitlement={entitlement}
        user={{
          id: owner,
          name: "Test owner",
          email: "owner@example.test",
          timeZone: "Europe/Zagreb"
        }}
        mode="live"
      />
    );
  });
  await act(async () => {
    await replicaReaches(replica(), (snapshot) => snapshot.initialized || !!snapshot.storageError);
  });
  expect(replica().getSnapshot().storageError).toBeNull();
  await until(() => expect(replica().getSnapshot().lastSyncedAt).toBe(instant));
  await act(async () => {
    await replicaReaches(replica(), (snapshot) => snapshot.phase === "idle");
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  online = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.spyOn(window, "matchMedia").mockImplementation((media) => ({
    matches: false,
    media,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: () => true
  }));
  window.localStorage.clear();
  window.history.replaceState({}, "", "/planner");
  requests = [];
  notices = recordNotifications();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "https://app.uredan.test");
      const method = init?.method ?? "GET";
      const path = url.pathname;
      requests.push({ method, path, body: parseRequestBody(init) });
      if (!online) throw new TypeError("Failed to fetch");
      const catalog = catalogResponse(url);
      if (catalog) return catalog;
      if (path === "/api/preferences/daily-capacity") {
        return jsonResponse({ dailyCapacityMinutes: 360 });
      }
      if (path === "/api/daily-planning") return jsonResponse({ session: null });
      if (path === "/api/preferences/planner-quick-links") {
        return new Response(JSON.stringify({}), { status: 404 });
      }
      throw new Error(`Unexpected Planner request: ${method} ${path}`);
    })
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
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

describe("Planner Undo after Move to Trash (ADR 0055, local cancel)", () => {
  it("restores an offline Move to Trash on this device and sends nothing", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask()]);
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });

    await act(async () => {
      card(fixtureIds.source).onEdit(card(fixtureIds.source).task);
    });
    await until(() => expect(injected.inspector?.task.id).toBe(fixtureIds.source));
    await act(async () => {
      await injected.inspector!.onDelete(injected.inspector!.task);
    });
    await until(() => expect(visibleCards()).not.toContain(fixtureIds.source));
    expect(queuedMutations(replica()).map(({ kind }) => kind)).toEqual(["delete"]);
    requests.length = 0;

    await act(async () => notices.press("planner-task-trash-undo"));
    await until(() => expect(visibleCards()).toContain(fixtureIds.source));
    expect(queuedMutations(replica())).toEqual([]);
    expect(announcement()).toBe("Restored Draft the brief from Trash.");
    expect(notices.records.map(({ title }) => title)).not.toContain("Task wasn’t restored");
    expect(requests).toEqual([]);
    expect(server.uploads).toEqual([]);
  });
});

/** Moves a task to Trash from its details, as a person does, and waits for its `delete`. */
async function moveToTrash(taskId: string) {
  await act(async () => {
    card(taskId).onEdit(card(taskId).task);
  });
  await until(() => expect(injected.inspector?.task.id).toBe(taskId));
  await act(async () => {
    await injected.inspector!.onDelete(injected.inspector!.task);
  });
  await until(() =>
    expect(queuedMutations(replica())).toContainEqual(
      expect.objectContaining({ kind: "delete", taskId })
    )
  );
}

describe("Planner Undo while a sync holds the sync lock (ADR 0055, local cancel)", () => {
  afterEach(() => {
    delete (navigator as { locks?: unknown }).locks;
  });

  // Each step is read from the replica, the announcement, and the notices: the fast Undo above
  // covers the restored card.
  it("shows and announces the wait, and keeps a second Undo with a message", async () => {
    const other = fixtureOtherTask();
    await mount([fixtureSourceTask(), other]);
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
    await moveToTrash(fixtureIds.source);

    // Another tab's sync holds the lock, so Undo's local cancel waits for it.
    const locks = new TestLockManager();
    Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
    const { databaseName, ownerId } = injected.replicaOptions;
    let release!: () => void;
    const held = locks.request(
      syncLockName(`${databaseName}:${ownerId}`),
      () => new Promise<void>((resolve) => (release = resolve))
    );
    await act(async () => notices.press("planner-task-trash-undo"));
    await until(() => expect(announcement()).toBe("Restoring Draft the brief from Trash…"));
    expect(notices.records).toContainEqual({
      kind: "message",
      id: "planner-task-trash-restoring",
      title: "Restoring Draft the brief…"
    });
    expect(replica().getTask(fixtureIds.source)).toBeUndefined();

    // A second Undo meanwhile, for another task, keeps its Undo and says why it did not run.
    await moveToTrash(other.id);
    await act(async () => notices.press("planner-task-trash-undo"));
    const busy = "Still restoring Draft the brief. Try Undo again when it finishes.";
    await until(() => expect(announcement()).toBe(busy));
    expect(notices.records.at(-1)).toEqual({
      kind: "action",
      id: "planner-task-trash-undo",
      title: `Moved ${other.title} to Trash`,
      description: busy,
      action: "Undo"
    });
    expect(queuedMutations(replica()).map(({ kind }) => kind)).toEqual(["delete", "delete"]);

    // The sync ends: the first Undo finishes and its progress notice closes.
    release();
    await held;
    await until(() => expect(announcement()).toBe("Restored Draft the brief from Trash."));
    expect(replica().getTask(fixtureIds.source)).toMatchObject({ title: "Draft the brief" });
    expect(queuedMutations(replica())).toEqual([
      expect.objectContaining({ kind: "delete", taskId: other.id })
    ]);
    expect(vi.mocked(notifications.dismiss)).toHaveBeenCalledWith("planner-task-trash-restoring");

    // The kept Undo restores the other task.
    await act(async () => notices.press("planner-task-trash-undo"));
    await until(() => expect(announcement()).toBe(`Restored ${other.title} from Trash.`));
    expect(replica().getTask(other.id)).toMatchObject({ title: other.title });
    expect(queuedMutations(replica())).toEqual([]);
    expect(server.uploads).toEqual([]);
  });
});

describe("Planner Undo once the Move to Trash synced (ADR 0055, Task restore; B4)", () => {
  it("queues the restore offline while restore is advertised, and sends it once online", async () => {
    await mount(
      [fixtureSourceTask(), fixtureOtherTask()],
      "v1, entity:trashed-task, mutation:restore"
    );
    // The server answers the Move to Trash with the task's Trash row.
    server.entitySnapshots = [
      {
        entityKind: "trashed-task",
        revision: "5",
        entities: [
          {
            entityId: fixtureIds.source,
            revision: "4",
            entity: { task: fixtureSourceTask(), trashedAt: "2026-07-28T09:00:00.000Z" }
          }
        ],
        next: null
      }
    ];
    await act(async () => {
      card(fixtureIds.source).onEdit(card(fixtureIds.source).task);
    });
    await until(() => expect(injected.inspector?.task.id).toBe(fixtureIds.source));
    await act(async () => {
      await injected.inspector!.onDelete(injected.inspector!.task);
    });
    await until(() => expect(server.uploads.map(({ kind }) => kind)).toEqual(["delete"]));
    await until(() => expect(queuedMutations(replica())).toEqual([]));
    await until(() => expect(replica().getSnapshot().entityStoresStale).toBe(false));
    expect(visibleCards()).not.toContain(fixtureIds.source);

    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
    requests.length = 0;
    await act(async () => notices.press("planner-task-trash-undo"));
    await until(() => expect(visibleCards()).toContain(fixtureIds.source));
    expect(queuedMutations(replica())).toEqual([
      expect.objectContaining({ kind: "restore", taskId: fixtureIds.source, baseRevision: "4" })
    ]);
    expect(announcement()).toBe("Restored Draft the brief from Trash.");
    expect(notices.records.map(({ title }) => title)).not.toContain("Task wasn’t restored");
    expect(requests).toEqual([]);

    // Back online, the next sync sends it.
    online = true;
    await act(async () => {
      await replica().sync();
    });
    await until(() =>
      expect(server.uploads.map(({ kind }) => kind)).toEqual(["delete", "restore"])
    );
    await until(() => expect(queuedMutations(replica())).toEqual([]));
    expect(visibleCards()).toContain(fixtureIds.source);
  });
});

describe("Restore as new task (ADR 0055, Task restore; B4b2)", () => {
  it("re-creates a task deleted forever elsewhere from Review, and uploads the copy", async () => {
    // As in production, Lists and labels are on before `restore`, so the copy keeps them.
    await mount(
      [fixtureSourceTask(), fixtureOtherTask()],
      "v1, entity:list, entity:label, entity:trashed-task, mutation:restore"
    );
    // At revisions below the fake server's cursor, so its later delete of the row applies.
    server.entitySnapshots = [
      {
        entityKind: "trashed-task",
        revision: "2",
        entities: [
          {
            entityId: fixtureIds.source,
            revision: "2",
            entity: { task: fixtureSourceTask(), trashedAt: "2026-07-28T09:00:00.000Z" }
          }
        ],
        next: null
      },
      {
        entityKind: "list",
        revision: "2",
        entities: [
          {
            entityId: fixtureIds.list,
            revision: "2",
            entity: {
              id: fixtureIds.list,
              name: "Work",
              icon: null,
              colorToken: null,
              parentListId: null,
              sortKey: 1024,
              archivedAt: null,
              hasCustomIcon: false,
              version: 1,
              createdAt: instant,
              updatedAt: instant
            }
          }
        ],
        next: null
      },
      {
        entityKind: "label",
        revision: "2",
        entities: [
          {
            entityId: fixtureIds.globalLabel,
            revision: "2",
            entity: {
              id: fixtureIds.globalLabel,
              listId: null,
              name: "Focus",
              normalizedName: "focus",
              icon: null,
              colorToken: "teal",
              sortKey: null,
              archivedAt: null,
              hasCustomIcon: false,
              version: 1,
              createdAt: instant,
              updatedAt: instant
            }
          }
        ],
        next: null
      }
    ];
    await act(async () => {
      card(fixtureIds.source).onEdit(card(fixtureIds.source).task);
    });
    await until(() => expect(injected.inspector?.task.id).toBe(fixtureIds.source));
    await act(async () => {
      await injected.inspector!.onDelete(injected.inspector!.task);
    });
    await until(() => expect(server.uploads.map(({ kind }) => kind)).toEqual(["delete"]));
    await until(() => expect(replica().getSnapshot().entityStoresStale).toBe(false));

    // Undo offline queues the restore; meanwhile the task is deleted forever on another device.
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
    await act(async () => notices.press("planner-task-trash-undo"));
    await until(() => expect(visibleCards()).toContain(fixtureIds.source));
    deletedForeverOnRestore = true;
    online = true;
    await act(async () => {
      await replica().sync();
    });
    await until(() => expect(replica().getSnapshot().conflicts).toHaveLength(1));
    const [conflict] = replica().getSnapshot().conflicts;
    expect(conflict).toMatchObject({ taskId: fixtureIds.source, reason: "deleted" });
    await until(() => expect(visibleCards()).not.toContain(fixtureIds.source));

    // Review offers Restore as new task, which puts a copy on its day and uploads it.
    await until(() => expect(notices.records.map(({ id }) => id)).toContain("planner-sync-status"));
    await act(async () => notices.press("planner-sync-status"));
    const button = () =>
      [...document.querySelectorAll("button")].find(
        ({ textContent }) => textContent === "Restore as new task"
      );
    await until(() => expect(button()).toBeDefined());
    expect(document.body.textContent).toContain(
      "This task was deleted forever on another device, so it can't be restored. Restore as new task makes a copy of it."
    );
    await act(async () => button()!.click());
    const copyId = await restoredCopyTaskId(conflict!.mutationId);
    await until(() =>
      expect(document.querySelector('[role="dialog"] [role="status"]')?.textContent).toBe(
        "Restored “Draft the brief” as a new task."
      )
    );
    expect(replica().getSnapshot().conflicts).toEqual([]);
    // The copy keeps the task's day, List, and labels.
    expect(replica().getTask(copyId)).toMatchObject({
      title: "Draft the brief",
      plannedDate: fixtureSourceTask().plannedDate,
      listId: fixtureSourceTask().listId
    });
    await until(() =>
      expect(server.uploads.map(({ kind }) => kind)).toEqual([
        "delete",
        "restore",
        "create",
        "assign-list",
        "set-labels"
      ])
    );
    expect(server.uploads.slice(2).every(({ taskId }) => taskId === copyId)).toBe(true);
    expect(server.uploads[2]).toMatchObject({
      kind: "create",
      task: { title: "Draft the brief", plannedDate: fixtureSourceTask().plannedDate }
    });
  });
});
