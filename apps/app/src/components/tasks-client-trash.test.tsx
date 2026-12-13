// @vitest-environment happy-dom

/**
 * Trash in the Task Library on this device (ADR 0055, "Task restore"; Track B step B4): Undo's
 * local cancel of a Move to Trash that never left the device, which needs no switch, and the
 * Trash view's device list, which the `trashed-task` advertisement gates.
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notifications, type TaskCardProps } from "@uredan/ui";
import type { PlannerReplica, PlannerReplicaOptions } from "@/lib/planner-replica";
import { syncLockName } from "@/lib/planner-replica/storage";
import { TestLockManager } from "@/lib/planner-replica-tab-test-support";
import {
  entitlement,
  IDBKeyRange,
  instant,
  jsonResponse,
  options,
  syncTasksToPlannerTasks,
  task,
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

// Each case mounts the whole Task Library over IndexedDB; a loaded runner needs the headroom.
vi.setConfig({ testTimeout: 180_000, hookTimeout: 60_000 });

const injected = vi.hoisted(() => ({
  replicaOptions: {} as Partial<PlannerReplicaOptions>,
  replicas: [] as PlannerReplica[],
  cards: new Map<string, TaskCardProps>(),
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
// The card and the details view are the seams: opening a card's details and its Move to Trash
// are the Task Library's entry points. Everything after (replica writes, sync, page reads,
// notices, the Trash view's Restore) stays real.
vi.mock("@/components/task-card", () => ({
  TaskThumbnailCacheProvider: ({ children }: { children: ReactNode }) => children,
  TaskCard: (props: TaskCardProps) => {
    injected.cards.set(props.task.id, props);
    return <div data-trash-test-task={props.task.id}>{props.task.title}</div>;
  }
}));
vi.mock("./task-inspector", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./task-inspector")>()),
  TaskInspector: (props: NonNullable<typeof injected.inspector>) => {
    injected.inspector = props;
    return null;
  }
}));

import { TasksClient } from "./tasks-client";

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
/** What the server's Trash view lists. */
let serverTrash: SyncTask[];
let notices: ReturnType<typeof recordNotifications>;

const retired = task({
  id: "00000000-0000-4000-8000-0000000000a9",
  title: "Retired plan",
  version: 3
});

function replica(): PlannerReplica {
  return injected.replicas[0]!;
}

function card(taskId: string): TaskCardProps {
  const props = injected.cards.get(taskId);
  expect(props, `Tasks card ${taskId}`).toBeDefined();
  return props!;
}

function statusMessage(): string {
  return container.querySelector('p.sr-only[role="status"]')?.textContent ?? "";
}

/** Task IDs in the order their cards render. */
function visibleCards(): string[] {
  return [...container.querySelectorAll("[data-trash-test-task]")].map((element) =>
    element.getAttribute("data-trash-test-task")!
  );
}

/** The Trash view's Restore button for a task, found in that task's row. */
function rowButton(taskId: string, name: string): HTMLButtonElement {
  let row: Element | null = container.querySelector(`[data-trash-test-task="${taskId}"]`);
  while (row && !row.querySelector("button")) row = row.parentElement;
  const button = [...(row?.querySelectorAll("button") ?? [])].find(
    (candidate) => candidate.textContent === name
  );
  expect(button, `${name} for ${taskId}`).toBeDefined();
  return button as HTMLButtonElement;
}

const restoreButton = (taskId: string) => rowButton(taskId, "Restore");
const deleteButton = (taskId: string) => rowButton(taskId, "Delete permanently");

const TRASH_OFFLINE_NOTE =
  "Restore and Delete permanently need a connection, except Restore for a task moved to Trash on this device that has not synced yet.";
/** The note while this device queues `restore` (Track B step B4). */
const RESTORE_QUEUES_NOTE =
  "Delete permanently needs a connection, and so does Restore for a recurring task.";

/** A control that only the connection disables: it stays focusable and says why. */
function expectReachableWithReason(button: HTMLButtonElement, reason = TRASH_OFFLINE_NOTE) {
  expect(button.getAttribute("aria-disabled")).toBe("true");
  expect(button.hasAttribute("disabled")).toBe(false);
  expect(button.getAttribute("tabindex")).toBe("0");
  const note = document.getElementById(button.getAttribute("aria-describedby") ?? "");
  expect(note?.textContent?.replace(/\s+/g, " ").trim()).toBe(reason);
  button.focus();
  expect(document.activeElement).toBe(button);
}

function expectEnabled(button: HTMLButtonElement) {
  expect(button.hasAttribute("disabled")).toBe(false);
  expect(button.getAttribute("aria-disabled")).not.toBe("true");
  expect(button.hasAttribute("aria-describedby")).toBe(false);
}

/** Searches the Task Library as a person does: from Filters, then submitting the field. */
async function search(text: string) {
  const searchField = () =>
    container.querySelector<HTMLInputElement>('input[placeholder^="Search tasks"]');
  if (!searchField()) {
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Filters"]')!.click();
    });
  }
  const field = searchField();
  expect(field, "search field").not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
    field!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    field!.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

/** The server's `trashed-task` snapshot with the retired task, and `more`, for the next sync. */
function retiredSnapshot(more: SyncTask[] = []) {
  return [
    {
      entityKind: "trashed-task",
      revision: "5",
      entities: [retired, ...more].map((trashed, index) => ({
        entityId: trashed.id,
        revision: String(4 - index),
        entity: { task: trashed, trashedAt: `2026-07-0${1 + index}T09:00:00.000Z` }
      })),
      next: null
    }
  ];
}

/** A recurring task in the server's Trash; its Restore stays online (ADR 0055). */
const recurringRetired = task({
  id: "00000000-0000-4000-8000-0000000000aa",
  title: "Weekly review",
  recurrenceStatus: "active",
  version: 2
});

/**
 * Mounts Trash while the server advertises `trashed-task`, then syncs once more for its snapshot,
 * goes offline, and moves the source task to Trash on this device.
 */
async function deviceTrashOffline() {
  serverTrash = [retired];
  await mount([fixtureSourceTask(), fixtureOtherTask()], {
    view: "trash",
    syncFeatures: "v1, entity:trashed-task"
  });
  // Until its first snapshot completes, the view keeps its server read.
  await until(() => expect(visibleCards()).toEqual([retired.id]));
  expect(trashReads).not.toHaveLength(0);
  server.entitySnapshots = retiredSnapshot();
  await act(async () => {
    await replica().sync();
  });
  await until(() => expect(replica().getSnapshot().entityStoresStale).toBe(false));
  requests.length = 0;
  trashReads = [];

  await goOffline();
  // Moved to Trash on this device, as from Planner or another view: the delete is queued here.
  await act(async () => {
    await replica().delete(fixtureIds.source);
  });
  await until(() => expect(visibleCards()).toEqual([fixtureIds.source, retired.id]));
}

/** Every server read of the Trash view. */
let trashReads: string[];

function page(tasks: readonly SyncTask[]) {
  return {
    tasks: tasks.map((task) => ({ ...task, sortKey: 1024 })),
    nextCursor: null,
    total: tasks.length
  };
}

async function goOffline() {
  online = false;
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
}

async function mount(
  seed: SyncTask[],
  { view = "all", syncFeatures }: { view?: "all" | "trash"; syncFeatures?: string } = {}
) {
  injected.cards.clear();
  injected.inspector = null;
  injected.replicas = [];
  server = new FakeTaskServer(seed, { features: syncFeatures });
  const owner = `owner-${crypto.randomUUID()}`;
  injected.replicaOptions = options(`tasks-trash-${crypto.randomUUID()}`, {
    ownerId: owner,
    initialTasks: seed,
    fetch: server.fetch,
    online: () => online,
    retryDelaysMs: [0]
  });
  window.history.replaceState({}, "", view === "trash" ? "/tasks/trash" : "/tasks");
  await act(async () => {
    root.render(
      <TasksClient
        initialTasks={view === "trash" ? [] : syncTasksToPlannerTasks(seed)}
        initialView={view}
        initialCompletion="active"
        today="2026-07-28"
        timeZone="Europe/Zagreb"
        mode="live"
        entitlement={entitlement}
        user={{ id: owner, name: "Test owner", email: "owner@example.test" }}
        offlineReplicaOwnerId={owner}
        offlineReplicaSessionBinding={"a".repeat(64)}
      />
    );
  });
  await act(async () => {
    await replicaReaches(replica(), (snapshot) => snapshot.initialized || !!snapshot.storageError);
  });
  expect(replica().getSnapshot().storageError).toBeNull();
  await until(() => expect(replica().getSnapshot().lastSyncedAt).toBe(instant));
  // The page's first sync has finished, so the next `sync()` is a run of its own.
  await act(async () => {
    await replicaReaches(replica(), (snapshot) => snapshot.phase === "idle");
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  online = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  window.localStorage.clear();
  requests = [];
  serverTrash = [];
  trashReads = [];
  notices = recordNotifications();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "https://app.uredan.test");
      const method = init?.method ?? "GET";
      const path = url.pathname;
      requests.push({ method, path, body: parseRequestBody(init) });
      if (!online) throw new TypeError("Failed to fetch");
      if (method === "GET" && path === "/api/task-system/tasks") {
        if (url.searchParams.get("placement") === "unscheduled") return jsonResponse(page([]));
        if (url.searchParams.get("view") === "trash") {
          trashReads.push(url.search);
          return jsonResponse(page(serverTrash));
        }
        return jsonResponse(page(server.list()));
      }
      const catalog = catalogResponse(url);
      if (catalog) return catalog;
      throw new Error(`Unexpected Tasks request: ${method} ${path}`);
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

describe("Tasks Undo after Move to Trash (ADR 0055, local cancel)", () => {
  it("restores an offline Move to Trash on this device and sends nothing", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask()]);
    await goOffline();
    await until(() => expect(visibleCards()).toContain(fixtureIds.source));

    await act(async () => {
      card(fixtureIds.source).onEdit?.(card(fixtureIds.source).task, {} as never);
    });
    await until(() => expect(injected.inspector?.task.id).toBe(fixtureIds.source));
    await act(async () => {
      await injected.inspector!.onDelete(injected.inspector!.task);
    });
    await until(() => expect(visibleCards()).not.toContain(fixtureIds.source));
    expect(queuedMutations(replica()).map(({ kind }) => kind)).toEqual(["delete"]);
    requests.length = 0;

    await act(async () => notices.press("tasks-task-trash-undo"));
    await until(() => expect(visibleCards()).toContain(fixtureIds.source));
    expect(queuedMutations(replica())).toEqual([]);
    expect(statusMessage()).toBe("Restored Draft the brief.");
    expect(notices.records.map(({ title }) => title)).not.toContain(
      "Restoring from Trash needs a connection. Try again when you’re online."
    );
    expect(requests).toEqual([]);
    expect(server.uploads).toEqual([]);
  });

  it("shows and announces an Undo that waits for a sync in flight", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask()]);
    await goOffline();
    await until(() => expect(visibleCards()).toContain(fixtureIds.source));
    await act(async () => {
      card(fixtureIds.source).onEdit?.(card(fixtureIds.source).task, {} as never);
    });
    await until(() => expect(injected.inspector?.task.id).toBe(fixtureIds.source));
    await act(async () => {
      await injected.inspector!.onDelete(injected.inspector!.task);
    });
    await until(() => expect(visibleCards()).not.toContain(fixtureIds.source));

    // Another tab's sync holds the lock, so Undo's local cancel waits for it.
    const locks = new TestLockManager();
    Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
    try {
      const { databaseName, ownerId } = injected.replicaOptions;
      let release!: () => void;
      const held = locks.request(
        syncLockName(`${databaseName}:${ownerId}`),
        () => new Promise<void>((resolve) => (release = resolve))
      );
      await act(async () => notices.press("tasks-task-trash-undo"));
      await until(() => expect(statusMessage()).toBe("Restoring Draft the brief…"));
      expect(notices.records).toContainEqual({
        kind: "message",
        id: "tasks-task-trash-restoring",
        title: "Restoring “Draft the brief”…"
      });
      expect(visibleCards()).not.toContain(fixtureIds.source);

      release();
      await held;
      await until(() => expect(visibleCards()).toContain(fixtureIds.source));
      expect(statusMessage()).toBe("Restored Draft the brief.");
      expect(vi.mocked(notifications.dismiss)).toHaveBeenCalledWith("tasks-task-trash-restoring");
      expect(queuedMutations(replica())).toEqual([]);
      expect(server.uploads).toEqual([]);
    } finally {
      delete (navigator as { locks?: unknown }).locks;
    }
  });
});

describe("the Trash view on this device (ADR 0055, B4)", () => {
  it("reads Trash from the server while trashed-task is not advertised", async () => {
    serverTrash = [retired];
    await mount([fixtureSourceTask()], { view: "trash" });
    await until(() => expect(visibleCards()).toEqual([retired.id]));
    expect(trashReads).not.toHaveLength(0);
    await goOffline();
    expectReachableWithReason(restoreButton(retired.id));
    expectReachableWithReason(deleteButton(retired.id));
  });

  it("lists this device's Trash once served, offline too, and restores a Move to Trash still queued here", async () => {
    await deviceTrashOffline();
    // Only the connection disables the rest: each stays focusable and is described by the note.
    expectEnabled(restoreButton(fixtureIds.source));
    expectReachableWithReason(deleteButton(fixtureIds.source));
    expectReachableWithReason(restoreButton(retired.id));
    expectReachableWithReason(deleteButton(retired.id));

    await act(async () => restoreButton(fixtureIds.source).click());
    await until(() => expect(visibleCards()).toEqual([retired.id]));
    expect(queuedMutations(replica())).toEqual([]);
    expect(statusMessage()).toBe("Restored Draft the brief.");
    expect(replica().getTask(fixtureIds.source)).toMatchObject({ title: "Draft the brief" });
    // Nothing was read from the server for Trash, and nothing was sent.
    expect(trashReads).toEqual([]);
    expect(server.uploads).toEqual([]);
  });

  it("searches the device's Trash offline", async () => {
    await deviceTrashOffline();
    await search("retired");
    await until(() => expect(visibleCards()).toEqual([retired.id]));
    await search("draft");
    await until(() => expect(visibleCards()).toEqual([fixtureIds.source]));
    await search("nothing like this");
    await until(() => expect(visibleCards()).toEqual([]));
    expect(container.textContent).toContain("Trash is empty");
    await search("");
    await until(() => expect(visibleCards()).toEqual([fixtureIds.source, retired.id]));
    expect(trashReads).toEqual([]);
  });

  it("syncs instead of reading when Trash opens while the device's Trash is served", async () => {
    // The server's Trash read finds nothing, so only the device's Trash shows the retired task.
    serverTrash = [];
    await mount([fixtureSourceTask()], {
      view: "trash",
      syncFeatures: "v1, entity:trashed-task"
    });
    server.entitySnapshots = retiredSnapshot();
    await act(async () => {
      await replica().sync();
    });
    await until(() => expect(visibleCards()).toEqual([retired.id]));

    const view = (label: string) => {
      const link = [...container.querySelectorAll<HTMLElement>("a, button")].find(
        (element) => element.textContent?.trim() === label
      );
      expect(link, `the ${label} view`).toBeDefined();
      return link!;
    };
    await act(async () => view("All").click());
    await until(() => expect(visibleCards()).toContain(fixtureIds.source));
    await act(async () => {
      await replicaReaches(replica(), (snapshot) => snapshot.phase === "idle");
    });
    trashReads = [];
    const syncs = server.fetch.mock.calls.length;

    await act(async () => view("Trash").click());
    await until(() => expect(visibleCards()).toEqual([retired.id]));
    // Opening Trash syncs, so the device's Trash receives what changed elsewhere.
    await until(() => expect(server.fetch.mock.calls.length).toBeGreaterThan(syncs));
    expect(trashReads).toEqual([]);
  });
});

describe("Restore from the device's Trash while restore is advertised (ADR 0055, B4)", () => {
  it("restores a task from the server's Trash offline, and sends the restore once online", async () => {
    serverTrash = [retired, recurringRetired];
    await mount([fixtureSourceTask()], {
      view: "trash",
      syncFeatures: "v1, entity:trashed-task, mutation:restore"
    });
    server.entitySnapshots = retiredSnapshot([recurringRetired]);
    await act(async () => {
      await replica().sync();
    });
    await until(() => expect(replica().getSnapshot().entityStoresStale).toBe(false));
    await until(() => expect(visibleCards()).toEqual([recurringRetired.id, retired.id]));
    trashReads = [];
    await goOffline();

    // Restore queues here; a recurring task's Restore and Delete permanently need a connection.
    expectEnabled(restoreButton(retired.id));
    expectReachableWithReason(deleteButton(retired.id), RESTORE_QUEUES_NOTE);
    expectReachableWithReason(restoreButton(recurringRetired.id), RESTORE_QUEUES_NOTE);

    await act(async () => restoreButton(retired.id).click());
    await until(() => expect(visibleCards()).toEqual([recurringRetired.id]));
    expect(queuedMutations(replica())).toEqual([
      expect.objectContaining({ kind: "restore", taskId: retired.id, baseRevision: "4" })
    ]);
    expect(statusMessage()).toBe("Restored Retired plan.");
    expect(replica().getTask(retired.id)).toMatchObject({ title: "Retired plan" });
    expect(trashReads).toEqual([]);
    expect(server.uploads).toEqual([]);

    // Back online, the next sync sends it.
    online = true;
    await act(async () => {
      await replica().sync();
    });
    await until(() => expect(server.uploads.map(({ kind }) => kind)).toEqual(["restore"]));
    await until(() => expect(queuedMutations(replica())).toEqual([]));
    // Settled before the pull removes its Trash row: still active, and still out of Trash.
    expect(replica().getTask(retired.id)).toMatchObject({ title: "Retired plan" });
    expect(visibleCards()).toEqual([recurringRetired.id]);
  });
});
