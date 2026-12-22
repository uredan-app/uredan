// @vitest-environment happy-dom

/**
 * Characterization of the Task Library's task commands (LF-38). Each case records what a command
 * does today, through the callback the Tasks card or menu calls, so moving the command into
 * `task-commands/` can be checked against unchanged expectations.
 */
import {
  act,
  Children,
  cloneElement,
  isValidElement,
  type ReactElement,
  type ReactNode
} from "react";
import { createRoot, type Root } from "react-dom/client";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ContextMenuCheckboxItem,
  DropdownMenuCheckboxItem,
  TaskListContextMenuSubmenu,
  TaskListDropdownMenuSubmenu,
  TaskStatusContextMenu,
  TaskStatusDropdownMenu,
  type QuickAddPanelProps,
  type QuickAddValue,
  type TaskActionsDropdownMenuProps,
  type TaskAttachmentDraft,
  type TaskCardProps,
  type TaskGroupingDialogProps,
  type TaskLabelOption
} from "@uredan/ui";
import { DEFAULT_PLANNER_TASK_STATUSES, type PlannerTaskStatus } from "@/lib/planner";
import type { UpdateTaskInput } from "./planner-types";
import type { PlannerReplica, PlannerReplicaOptions } from "@/lib/planner-replica";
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
  createAliaser,
  FakeTaskServer,
  errorResponse,
  fixtureAttachment,
  fixtureIds,
  fixtureOtherTask,
  fixtureSourceTask,
  fixtureLabelSnapshots,
  fixtureListLabelFeatures,
  fixtureListLabelKindOnly,
  fixtureStatusCatalogSnapshots,
  fixtureStatusFeatures,
  assignListLabelsResponse,
  fixtureGlobalLabels,
  fixtureListLabels,
  fixtureLists,
  isCommandRequest,
  listLabelsResponse,
  parseRequestBody,
  queuedMutations,
  quickAddKeys,
  quickAddValue,
  recordNotifications,
  submitOutcome,
  type RecordedAttachmentUpload,
  type RecordedRequest
} from "./page-client-commands-test-support";

// Each case mounts the whole Task Library over IndexedDB; a loaded runner needs the headroom.
vi.setConfig({ testTimeout: 180_000, hookTimeout: 60_000 });

const injected = vi.hoisted(() => ({
  replicaOptions: {} as Partial<PlannerReplicaOptions>,
  replicas: [] as PlannerReplica[],
  cards: new Map<string, TaskCardProps>(),
  menus: new Map<string, TaskActionsDropdownMenuProps>(),
  quickAddShell: null as { onActivate: (trigger: HTMLButtonElement | null) => void } | null,
  quickAdd: null as QuickAddPanelProps | null,
  composer: null as { listLabelsOffline?: boolean } | null,
  sortableMoves: new Map<string, (sourceId: string, targetId: string) => Promise<boolean>>(),
  contextMenus: new Map<
    string,
    {
      open: () => void;
      content: ReactNode;
      group?: { disabled?: boolean; disabledReason?: string; onSelect: () => void };
    }
  >(),
  grouping: null as TaskGroupingDialogProps | null,
  finePointer: false,
  selects: new Map<string, (value: string | null) => void>(),
  inspector: null as {
    task: PlannerTask;
    onSetLabels?: (
      task: PlannerTask,
      labels: readonly TaskLabelOption[],
      changedScopeListId?: string | null
    ) => Promise<PlannerTask>;
    onUpdate: (task: PlannerTask, values: UpdateTaskInput) => Promise<void>;
    onSetDue: (task: PlannerTask, dueDate: string | null, dueTime: string | null) => Promise<void>;
    onSetScheduledTime: (task: PlannerTask, plannedStartMinutes: number | null) => Promise<void>;
    onSetStatus: (task: PlannerTask, status: NonNullable<PlannerTask["status"]>) => Promise<void>;
    onDelete?: (task: PlannerTask) => Promise<void> | void;
    onSplitDuration?: (
      task: PlannerTask,
      originalPlannedMinutes: number,
      createdPlannedMinutes: number
    ) => Promise<void>;
  } | null,
  owner: "",
  acknowledged: ((_taskId: string) => false) as (taskId: string) => boolean,
  attachmentUploads: [] as RecordedAttachmentUpload[]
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
  useProductShellQuickAdd: (options: {
    onActivate: (trigger: HTMLButtonElement | null) => void;
  }) => {
    injected.quickAddShell = options;
  },
  useAuthenticatedProductShell: () => ({
    braindumpCollapsed: true,
    focusBraindumpToggle: vi.fn(),
    setBraindumpCollapsed: vi.fn(),
    setMobileNavigationHidden: vi.fn()
  })
}));
// Off unless a case selects several tasks, which needs a desktop pointer.
vi.mock("@/hooks/use-desktop-fine-pointer", () => ({
  useDesktopFinePointer: () => injected.finePointer
}));
vi.mock("@/lib/task-completion-sound", () => ({
  playTaskCompletionSound: vi.fn(),
  prepareTaskCompletionSound: vi.fn()
}));
// The sortable list is a seam too: its move callback is the Task Library's reorder command.
vi.mock("./tasks/task-view-sortable-list", () => ({
  TaskViewSortableList: ({
    tasks,
    group,
    onMove,
    renderTask
  }: {
    tasks: PlannerTask[];
    group: string;
    onMove: (sourceId: string, targetId: string) => Promise<boolean>;
    renderTask: (task: PlannerTask) => ReactNode;
  }) => {
    injected.sortableMoves.set(group, onMove);
    return tasks.map((task) => <div key={task.id}>{renderTask(task)}</div>);
  }
}));
// The card and its action menu are the seam: their callbacks are the Task Library's command
// entry points. Everything Tasks does after a callback (replica writes, sync, page merges,
// requests, notices) stays real.
vi.mock("@/components/task-card", () => ({
  TaskThumbnailCacheProvider: ({ children }: { children: ReactNode }) => children,
  TaskCard: (props: TaskCardProps) => {
    injected.cards.set(props.task.id, props);
    return (
      <div data-characterized-task={props.task.id}>
        {props.task.title}
        {props.planningControl}
      </div>
    );
  }
}));
vi.mock("@uredan/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@uredan/ui")>();
  const RealSelect = actual.Select as unknown as (props: object) => ReactNode;
  /** The accessible name of a select's trigger, searched through its children. */
  const triggerName = (node: ReactNode): string | undefined => {
    for (const child of Children.toArray(node)) {
      if (!isValidElement<{ "aria-label"?: string; children?: ReactNode }>(child)) continue;
      if (child.type === actual.SelectTrigger) return child.props["aria-label"];
      const nested = triggerName(child.props.children);
      if (nested) return nested;
    }
    return undefined;
  };
  return {
    ...actual,
    // A toolbar select is the seam for its selection command; the real select still renders.
    Select: (props: { onValueChange?: (value: string | null) => void; children?: ReactNode }) => {
      const name = triggerName(props.children);
      if (name && props.onValueChange) injected.selects.set(name, props.onValueChange);
      return <RealSelect {...props} />;
    },
    TaskActionsDropdownMenu: (props: TaskActionsDropdownMenuProps) => {
      injected.menus.set(props.taskTitle, props);
      return null;
    },
    TaskActionsContextMenuContent: () => null,
    // A task's context menu is the seam for selection commands: opening it selects the task, and
    // its content's submenus are their entry points.
    ContextMenu: (props: { onOpenChange?: (open: boolean) => void; children?: ReactNode }) => {
      for (const child of Children.toArray(props.children)) {
        if (
          !isValidElement<{
            taskTitle?: string;
            children?: ReactNode;
            group?: { disabled?: boolean; disabledReason?: string; onSelect: () => void };
          }>(child)
        ) {
          continue;
        }
        if (!child.props.taskTitle) continue;
        injected.contextMenus.set(child.props.taskTitle, {
          open: () => props.onOpenChange?.(true),
          content: child.props.children,
          group: child.props.group
        });
      }
      return props.children;
    },
    // The trigger keeps its rendered element: Tasks orders a selection by those elements.
    ContextMenuTrigger: ({ render, children }: { render?: ReactElement; children?: ReactNode }) =>
      render ? cloneElement(render, undefined, children) : children,
    // The Quick Add panel's submit callback is the Task Library's Quick Add command.
    QuickAddPopup: ({ children }: { children: ReactNode }) => children,
    // Its submit callback is the Task Library's Group as checklist command.
    TaskGroupingDialog: (props: TaskGroupingDialogProps) => {
      injected.grouping = props;
      return null;
    },
    QuickAddPanel: (props: QuickAddPanelProps) => {
      injected.quickAdd = props;
      return null;
    },
    // The Tasks view composer still renders; its props are recorded for its List-label state.
    TaskComposer: (props: Parameters<typeof actual.TaskComposer>[0]) => {
      injected.composer = props;
      const RealComposer = actual.TaskComposer as unknown as (props: object) => ReactNode;
      return <RealComposer {...props} />;
    }
  };
});
// The details view is the seam for its label editor: its callbacks are the Task Library's commands.
vi.mock("./task-inspector", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./task-inspector")>()),
  TaskInspector: (props: NonNullable<typeof injected.inspector>) => {
    injected.inspector = props;
    return null;
  }
}));
// Uploads are recorded with whether the server already had the task, and never sent.
vi.mock("@/lib/task-attachments-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/task-attachments-client")>()),
  attachDraftsToTask: async (
    ownerId: string,
    taskId: string,
    drafts: readonly TaskAttachmentDraft[]
  ) => {
    injected.attachmentUploads.push({
      taskId,
      drafts: drafts.map(({ id }) => id),
      ownedByUser: ownerId === injected.owner,
      acknowledged: injected.acknowledged(taskId)
    });
    return { attachments: [], failures: [] };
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
let owner: string;
let requests: RecordedRequest[];
let server: FakeTaskServer;
/** Answers a command request, or returns undefined to fall through to the catalog. */
let route: (method: string, path: string, body: unknown) => Response | undefined;
let notices: ReturnType<typeof recordNotifications>;

function replica(): PlannerReplica {
  return injected.replicas[0]!;
}

function card(taskId: string): TaskCardProps {
  const props = injected.cards.get(taskId);
  expect(props, `Tasks card ${taskId}`).toBeDefined();
  return props!;
}

function menu(title: string): TaskActionsDropdownMenuProps {
  const props = injected.menus.get(title);
  expect(props, `Tasks menu ${title}`).toBeDefined();
  return props!;
}

function statusMessage(): string {
  return container.querySelector('p.sr-only[role="status"]')?.textContent ?? "";
}

function page(tasks: readonly SyncTask[]) {
  return {
    tasks: tasks.map((task) => ({ ...task, sortKey: 1024 })),
    nextCursor: null,
    total: tasks.length
  };
}

let inFlight = 0;

/** Counts a request as in flight until it answers, so a wait can tell the page is quiet. */
function tracked(fetcher: typeof fetch): typeof fetch {
  return (async (...args: Parameters<typeof fetch>) => {
    inFlight += 1;
    try {
      return await fetcher(...args);
    } finally {
      inFlight -= 1;
    }
  }) as typeof fetch;
}

/**
 * Waits until no request is in flight and the replica is idle, four polls in a row. Unless
 * `queued` is allowed (offline), the outbox must also be empty.
 */
async function settled({ queued = false }: { queued?: boolean } = {}): Promise<void> {
  // Longer than a loaded machine needs, and shorter than the test's own limit: a case that times
  // out keeps this loop, and its `act`, running into the next one.
  const deadline = Date.now() + 120_000;
  let quiet = 0;
  while (quiet < 4) {
    if (Date.now() > deadline) throw new Error("The page did not settle.");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    const snapshot = replica().getSnapshot();
    const idle = queued
      ? inFlight === 0 && snapshot.phase !== "syncing"
      : inFlight === 0 && snapshot.phase === "idle" && snapshot.pendingCount === 0;
    quiet = idle ? quiet + 1 : 0;
  }
}

async function mount(
  seed: SyncTask[],
  props: {
    initialCompletion?: "active" | "any";
    finePointer?: boolean;
    /** Tasks the Task Library lists that the replica never holds, such as older canonical rows. */
    pageOnly?: SyncTask[];
    /** The sync features the server advertises, such as a `mutation:` kind. */
    syncFeatures?: string;
  } = {}
) {
  injected.cards.clear();
  injected.menus.clear();
  injected.contextMenus.clear();
  injected.selects.clear();
  injected.inspector = null;
  injected.grouping = null;
  injected.finePointer = props.finePointer ?? false;
  injected.sortableMoves.clear();
  injected.replicas = [];
  injected.quickAddShell = null;
  injected.quickAdd = null;
  injected.composer = null;
  injected.attachmentUploads = [];
  server = new FakeTaskServer(seed, { features: props.syncFeatures });
  const pageOnly = props.pageOnly ?? [];
  if (pageOnly.length > 0) {
    const list = server.list.bind(server);
    server.list = () => [...list(), ...pageOnly];
  }
  // A distinct owner per case keeps a replica left open by a failed case out of the next one.
  owner = `owner-${crypto.randomUUID()}`;
  injected.owner = owner;
  const fakeServer = server;
  injected.acknowledged = (taskId) => fakeServer.tasks.has(taskId);
  injected.replicaOptions = options(`tasks-commands-${crypto.randomUUID()}`, {
    ownerId: owner,
    initialTasks: seed,
    fetch: tracked(server.fetch),
    online: () => online,
    retryDelaysMs: [0]
  });
  await act(async () => {
    root.render(
      <TasksClient
        initialTasks={syncTasksToPlannerTasks([...seed, ...pageOnly])}
        initialView="all"
        initialCompletion={props.initialCompletion ?? "active"}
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
  if (online) {
    await until(() => expect(replica().getSnapshot().lastSyncedAt).toBe(instant));
  }
  // Every catalog read has answered before a command runs.
  await until(() => {
    const props = card(fixtureIds.source);
    expect(menu(props.task.title).mutationDisabled).toBe(false);
    expect(
      requests.filter(({ path }) => path === `/api/task-system/lists/${fixtureIds.list}/labels`)
    ).not.toHaveLength(0);
  });
  await settled();
  requests.length = 0;
  server.uploads.length = 0;
  notices.records.length = 0;
}

/** Task IDs in the order their cards render, once each. */
function visibleCards(): string[] {
  return [
    ...new Set(
      [...container.querySelectorAll("[data-characterized-task]")].map((element) =>
        element.getAttribute("data-characterized-task")!
      )
    )
  ];
}

/** The notifications a command produced. The sync status line has its own coverage. */
function commandNotifications() {
  return notices.records.filter(({ id }) => !String(id ?? "").endsWith("-sync-status"));
}

async function untilNotified(id: string): Promise<void> {
  await until(() => expect(notices.records.map((record) => record.id)).toContain(id));
}

/**
 * Everything a command did, with generated identifiers aliased. `extra` is aliased after the
 * rest, so it never renumbers what the other fields show.
 */
function trace(extra: Record<string, unknown> = {}) {
  const alias = createAliaser();
  return alias({
    status: statusMessage(),
    cards: visibleCards().map((id) => {
      // Tasks hands each card its whole PlannerTask; the card type names only what it renders.
      const task = card(id).task as unknown as PlannerTask;
      return {
        id,
        title: task.title,
        listId: task.listId ?? null,
        labelIds: task.labelIds ?? []
      };
    }),
    queued: queuedMutations(replica()),
    uploaded: server.uploads,
    requests: requests.filter(isCommandRequest),
    notifications: commandNotifications(),
    ...extra
  });
}

/** The page's error lines. */
function alerts(): string[] {
  return [...container.querySelectorAll('[role="alert"]')].map(
    (element) => element.textContent ?? ""
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  online = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  window.localStorage.clear();
  window.history.replaceState({}, "", "/tasks");
  requests = [];
  server = new FakeTaskServer([]);
  route = () => undefined;
  notices = recordNotifications();
  inFlight = 0;
  vi.stubGlobal(
    "fetch",
    tracked(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "https://app.uredan.test");
      const method = init?.method ?? "GET";
      const path = url.pathname;
      const body = parseRequestBody(init);
      requests.push({ method, path, body });
      const command = route(method, path, body);
      if (command) return command;
      if (method === "GET" && path === "/api/task-system/tasks") {
        if (url.searchParams.get("placement") === "unscheduled") return jsonResponse(page([]));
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

const checklistItems = [
  { id: "00000000-0000-4000-8000-0000000000f1", title: "Outline", completed: false, version: 1 },
  { id: "00000000-0000-4000-8000-0000000000f2", title: "Sources", completed: true, version: 1 }
];

/** Server answers for the online details of a duplicate: List labels and the checklist. */
function duplicateDetailRoutes(options: { listLabels?: "fail" } = {}) {
  route = (method, path, body) => {
    if (method === "GET" && path === `/api/task-system/tasks/${fixtureIds.source}/checklist`) {
      return jsonResponse({ taskVersion: 4, items: checklistItems });
    }
    const copy = /^\/api\/task-system\/tasks\/([^/]+)\/(list-labels|checklist)$/.exec(path);
    if (!copy || copy[1] === fixtureIds.source) return undefined;
    if (method === "PUT" && copy[2] === "list-labels") {
      if (options.listLabels === "fail") return errorResponse(503);
      const updated = server.update(copy[1]!, (current) => ({
        labels: [...current.labels, { id: fixtureIds.listLabel, name: "Client" }]
      }));
      return jsonResponse({
        taskId: copy[1],
        taskVersion: updated.version,
        labels: updated.labels.map((label) => ({
          ...label,
          normalizedName: label.name.toLocaleLowerCase()
        }))
      });
    }
    if (method === "PATCH" && copy[2] === "checklist") {
      const { command } = body as { command: { items: Array<{ id: string; title: string }> } };
      const updated = server.update(copy[1]!, () => ({
        checklistProgress: { completed: 0, total: command.items.length }
      }));
      return jsonResponse({
        taskVersion: updated.version,
        items: command.items.map((item) => ({ ...item, completed: false, version: 1 }))
      });
    }
    return undefined;
  };
}

describe("Tasks Duplicate", () => {
  const sourceWithDetails = () =>
    fixtureSourceTask({
      labels: [
        { id: fixtureIds.globalLabel, name: "Focus" },
        { id: fixtureIds.listLabel, name: "Client" }
      ],
      checklistProgress: { completed: 1, total: 2 }
    });

  async function duplicate(taskId = fixtureIds.source) {
    await act(async () => {
      await menu(card(taskId).task.title).duplicate.onSelect();
    });
  }

  it("copies the task, its List, and its global label locally, then the rest online", async () => {
    await mount([sourceWithDetails()]);
    duplicateDetailRoutes();

    await duplicate();
    await until(() =>
      expect(
        requests.some(({ method, path }) => method === "PATCH" && /checklist$/.test(path))
      ).toBe(true)
    );
    await settled();

    expect(trace()).toMatchInlineSnapshot(`
      {
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
              "<listLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<new:1>",
            "labelIds": [
              "<globalLabel>",
              "<listLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "queued": [],
        "requests": [
          {
            "body": {
              "expectedTaskVersion": 3,
              "idempotencyKey": "<new:3>",
              "labelIds": [
                "<listLabel>",
              ],
              "listId": "<list>",
            },
            "method": "PUT",
            "path": "/api/task-system/tasks/<new:1>/list-labels",
          },
          {
            "body": null,
            "method": "GET",
            "path": "/api/task-system/tasks/<source>/checklist",
          },
          {
            "body": {
              "command": {
                "expectedItemCount": 0,
                "idempotencyKey": "<new:4>",
                "items": [
                  {
                    "id": "<new:5>",
                    "title": "Outline",
                  },
                ],
                "kind": "add_many",
              },
              "expectedTaskVersion": 4,
            },
            "method": "PATCH",
            "path": "/api/task-system/tasks/<new:1>/checklist",
          },
        ],
        "status": "Duplicated Draft the brief.",
        "uploaded": [
          {
            "baseRevision": null,
            "clientId": "<new:2>",
            "clientSequence": "1",
            "kind": "create",
            "schemaVersion": 1,
            "task": {
              "backlogWeekStart": null,
              "dueDate": "2026-07-30",
              "dueTime": "09:30",
              "id": "<new:1>",
              "notes": "Keep it short",
              "plannedDate": "2026-07-28",
              "plannedMinutes": 45,
              "plannedStartMinutes": null,
              "positionKey": "0000000000000000000000000512000000000000",
              "priority": "high",
              "title": "Draft the brief",
            },
            "taskId": "<new:1>",
          },
          {
            "baseRevision": "0",
            "clientId": "<new:2>",
            "clientSequence": "2",
            "expectedListVersion": 3,
            "kind": "assign-list",
            "listId": "<list>",
            "previousListId": null,
            "schemaVersion": 1,
            "taskId": "<new:1>",
          },
          {
            "baseRevision": "0",
            "clientId": "<new:2>",
            "clientSequence": "3",
            "kind": "set-labels",
            "labels": [
              {
                "id": "<globalLabel>",
                "name": "Focus",
              },
            ],
            "previousLabelIds": [],
            "schemaVersion": 1,
            "taskId": "<new:1>",
          },
        ],
      }
    `);
  });

  it("copies locally while offline and says which details need a connection", async () => {
    await mount([sourceWithDetails()]);
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });

    await duplicate();
    await untilNotified("tasks-task-duplicate-details");
    await settled({ queued: true });

    expect(trace()).toMatchInlineSnapshot(`
      {
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
              "<listLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<new:1>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [
          {
            "description": "Its checklist and List labels can be copied only while online. The original task was not changed.",
            "id": "tasks-task-duplicate-details",
            "kind": "warning",
            "title": "Task duplicated with fewer details",
          },
        ],
        "queued": [
          {
            "baseRevision": null,
            "clientId": "<new:2>",
            "clientSequence": "1",
            "kind": "create",
            "schemaVersion": 1,
            "task": {
              "backlogWeekStart": null,
              "dueDate": "2026-07-30",
              "dueTime": "09:30",
              "id": "<new:1>",
              "notes": "Keep it short",
              "plannedDate": "2026-07-28",
              "plannedMinutes": 45,
              "plannedStartMinutes": null,
              "positionKey": "0000000000000000000000000512000000000000",
              "priority": "high",
              "title": "Draft the brief",
            },
            "taskId": "<new:1>",
          },
          {
            "baseRevision": "0",
            "clientId": "<new:2>",
            "clientSequence": "2",
            "expectedListVersion": 3,
            "kind": "assign-list",
            "listId": "<list>",
            "previousListId": null,
            "schemaVersion": 1,
            "taskId": "<new:1>",
          },
          {
            "baseRevision": "0",
            "clientId": "<new:2>",
            "clientSequence": "3",
            "kind": "set-labels",
            "labels": [
              {
                "id": "<globalLabel>",
                "name": "Focus",
              },
            ],
            "previousLabelIds": [],
            "schemaVersion": 1,
            "taskId": "<new:1>",
          },
        ],
        "requests": [],
        "status": "Duplicated Draft the brief.",
        "uploaded": [],
      }
    `);
  });

  it("leaves out a label the catalog does not know and reports it", async () => {
    await mount([
      fixtureSourceTask({
        labels: [
          { id: fixtureIds.globalLabel, name: "Focus" },
          { id: fixtureIds.unknownLabel, name: "Gone" }
        ],
        checklistProgress: null
      })
    ]);

    await duplicate();
    await untilNotified("tasks-task-duplicate-details");
    await settled();

    expect(trace()).toMatchInlineSnapshot(`
      {
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
              "<unknownLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<new:1>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [
          {
            "description": "Its labels could not be copied. The original task was not changed.",
            "id": "tasks-task-duplicate-details",
            "kind": "warning",
            "title": "Task duplicated with fewer details",
          },
        ],
        "queued": [],
        "requests": [],
        "status": "Duplicated Draft the brief.",
        "uploaded": [
          {
            "baseRevision": null,
            "clientId": "<new:2>",
            "clientSequence": "1",
            "kind": "create",
            "schemaVersion": 1,
            "task": {
              "backlogWeekStart": null,
              "dueDate": "2026-07-30",
              "dueTime": "09:30",
              "id": "<new:1>",
              "notes": "Keep it short",
              "plannedDate": "2026-07-28",
              "plannedMinutes": 45,
              "plannedStartMinutes": null,
              "positionKey": "0000000000000000000000000512000000000000",
              "priority": "high",
              "title": "Draft the brief",
            },
            "taskId": "<new:1>",
          },
          {
            "baseRevision": "0",
            "clientId": "<new:2>",
            "clientSequence": "2",
            "expectedListVersion": 3,
            "kind": "assign-list",
            "listId": "<list>",
            "previousListId": null,
            "schemaVersion": 1,
            "taskId": "<new:1>",
          },
          {
            "baseRevision": "0",
            "clientId": "<new:2>",
            "clientSequence": "3",
            "kind": "set-labels",
            "labels": [
              {
                "id": "<globalLabel>",
                "name": "Focus",
              },
            ],
            "previousLabelIds": [],
            "schemaVersion": 1,
            "taskId": "<new:1>",
          },
        ],
      }
    `);
  });

  it("offers to retry a List the catalog does not know, on the same copy", async () => {
    await mount([fixtureSourceTask({ listId: fixtureIds.unknownList, checklistProgress: null })]);

    await duplicate();
    await untilNotified("tasks-task-duplicate");
    await settled();

    expect(trace()).toMatchInlineSnapshot(`
      {
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<unknownList>",
            "title": "Draft the brief",
          },
          {
            "id": "<new:1>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": null,
            "title": "Draft the brief",
          },
        ],
        "notifications": [
          {
            "action": "Retry",
            "description": "Its List could not be copied. The original task was not changed.",
            "id": "tasks-task-duplicate",
            "kind": "action",
            "title": "Task duplicated with fewer details",
          },
        ],
        "queued": [],
        "requests": [],
        "status": "Duplicated Draft the brief.",
        "uploaded": [
          {
            "baseRevision": null,
            "clientId": "<new:2>",
            "clientSequence": "1",
            "kind": "create",
            "schemaVersion": 1,
            "task": {
              "backlogWeekStart": null,
              "dueDate": "2026-07-30",
              "dueTime": "09:30",
              "id": "<new:1>",
              "notes": "Keep it short",
              "plannedDate": "2026-07-28",
              "plannedMinutes": 45,
              "plannedStartMinutes": null,
              "positionKey": "0000000000000000000000000512000000000000",
              "priority": "high",
              "title": "Draft the brief",
            },
            "taskId": "<new:1>",
          },
          {
            "baseRevision": "0",
            "clientId": "<new:2>",
            "clientSequence": "2",
            "kind": "set-labels",
            "labels": [
              {
                "id": "<globalLabel>",
                "name": "Focus",
              },
            ],
            "previousLabelIds": [],
            "schemaVersion": 1,
            "taskId": "<new:1>",
          },
        ],
      }
    `);
  });

  it("reports the details the server could not copy", async () => {
    await mount([
      fixtureSourceTask({
        labels: [{ id: fixtureIds.listLabel, name: "Client" }],
        checklistProgress: null
      })
    ]);
    duplicateDetailRoutes({ listLabels: "fail" });

    await duplicate();
    await untilNotified("tasks-task-duplicate-details");
    await settled();

    expect(trace()).toMatchInlineSnapshot(`
      {
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<listLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<new:1>",
            "labelIds": [],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [
          {
            "description": "Its List labels could not be copied. The original task was not changed.",
            "id": "tasks-task-duplicate-details",
            "kind": "warning",
            "title": "Task duplicated with fewer details",
          },
        ],
        "queued": [],
        "requests": [
          {
            "body": {
              "expectedTaskVersion": 2,
              "idempotencyKey": "<new:3>",
              "labelIds": [
                "<listLabel>",
              ],
              "listId": "<list>",
            },
            "method": "PUT",
            "path": "/api/task-system/tasks/<new:1>/list-labels",
          },
        ],
        "status": "Duplicated Draft the brief.",
        "uploaded": [
          {
            "baseRevision": null,
            "clientId": "<new:2>",
            "clientSequence": "1",
            "kind": "create",
            "schemaVersion": 1,
            "task": {
              "backlogWeekStart": null,
              "dueDate": "2026-07-30",
              "dueTime": "09:30",
              "id": "<new:1>",
              "notes": "Keep it short",
              "plannedDate": "2026-07-28",
              "plannedMinutes": 45,
              "plannedStartMinutes": null,
              "positionKey": "0000000000000000000000000512000000000000",
              "priority": "high",
              "title": "Draft the brief",
            },
            "taskId": "<new:1>",
          },
          {
            "baseRevision": "0",
            "clientId": "<new:2>",
            "clientSequence": "2",
            "expectedListVersion": 3,
            "kind": "assign-list",
            "listId": "<list>",
            "previousListId": null,
            "schemaVersion": 1,
            "taskId": "<new:1>",
          },
        ],
      }
    `);
  });

  it("writes nothing and says so when the device cannot store the copy", async () => {
    await mount([fixtureSourceTask({ checklistProgress: null })]);
    vi.spyOn(replica(), "write").mockRejectedValue(new Error("QuotaExceededError"));

    await duplicate();
    await untilNotified("tasks-task-duplicate");
    await settled();

    expect(trace()).toMatchInlineSnapshot(`
      {
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [
          {
            "description": "The original task was not changed. Try again.",
            "id": "tasks-task-duplicate",
            "kind": "error",
            "title": "Task wasn’t duplicated",
          },
        ],
        "queued": [],
        "requests": [],
        "status": "",
        "uploaded": [],
      }
    `);
  });
});

describe("Tasks Quick Add", () => {
  /** Every Quick Add field, with a global and a List label. */
  const completeValue = () =>
    quickAddValue({
      listId: fixtureIds.list,
      labelIds: [fixtureIds.globalLabel, fixtureIds.listLabel],
      plannedDestination: "2026-07-28",
      dueDate: "2026-07-31",
      dueTime: "16:00",
      priority: "medium",
      plannedMinutes: 30
    });

  async function quickAdd(value: QuickAddValue, attachments: TaskAttachmentDraft[] = []) {
    await act(async () => {
      injected.quickAddShell!.onActivate(null);
    });
    await until(() => expect(injected.quickAdd).not.toBeNull());
    let outcome: Awaited<ReturnType<typeof submitOutcome>> | undefined;
    await act(async () => {
      outcome = await submitOutcome(() =>
        Promise.resolve(injected.quickAdd!.onSubmit(value, quickAddKeys, attachments, null))
      );
    });
    return outcome!;
  }

  it("creates the task, its List, and its global label locally, then the rest once synced", async () => {
    await mount([fixtureSourceTask()]);
    route = (method, path) => listLabelsResponse(server, method, path);

    const outcome = await quickAdd(completeValue(), [fixtureAttachment()]);
    await until(() => expect(injected.attachmentUploads).toHaveLength(1));
    await settled();

    expect(trace({ outcome, alerts: alerts(), attachmentUploads: injected.attachmentUploads }))
      .toMatchInlineSnapshot(`
      {
        "alerts": [],
        "attachmentUploads": [
          {
            "acknowledged": true,
            "drafts": [
              "<attachment>",
            ],
            "ownedByUser": true,
            "taskId": "<new:1>",
          },
        ],
        "cards": [
          {
            "id": "<new:1>",
            "labelIds": [
              "<globalLabel>",
              "<listLabel>",
            ],
            "listId": "<list>",
            "title": "Call the printer",
          },
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "result": "created",
        },
        "queued": [],
        "requests": [
          {
            "body": {
              "expectedTaskVersion": 3,
              "idempotencyKey": "<labelAssignment>",
              "labelIds": [
                "<listLabel>",
              ],
              "listId": "<list>",
            },
            "method": "PUT",
            "path": "/api/task-system/tasks/<new:1>/list-labels",
          },
        ],
        "status": "",
        "uploaded": [
          {
            "baseRevision": null,
            "clientId": "<new:2>",
            "clientSequence": "1",
            "kind": "create",
            "schemaVersion": 1,
            "task": {
              "backlogWeekStart": null,
              "dueDate": "2026-07-31",
              "dueTime": "16:00",
              "id": "<new:1>",
              "notes": null,
              "plannedDate": "2026-07-28",
              "plannedMinutes": 30,
              "plannedStartMinutes": null,
              "positionKey": "0000000000000000000000000512000000000000",
              "priority": "medium",
              "title": "Call the printer",
            },
            "taskId": "<new:1>",
          },
          {
            "baseRevision": "0",
            "clientId": "<new:2>",
            "clientSequence": "2",
            "expectedListVersion": 3,
            "kind": "assign-list",
            "listId": "<list>",
            "previousListId": null,
            "schemaVersion": 1,
            "taskId": "<new:1>",
          },
          {
            "baseRevision": "0",
            "clientId": "<new:2>",
            "clientSequence": "3",
            "kind": "set-labels",
            "labels": [
              {
                "id": "<globalLabel>",
                "name": "Focus",
              },
            ],
            "previousLabelIds": [],
            "schemaVersion": 1,
            "taskId": "<new:1>",
          },
        ],
      }
    `);
  });

  it("saves the task, its List, and its global label on this device while offline", async () => {
    await mount([fixtureSourceTask()]);
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });

    const outcome = await quickAdd(
      quickAddValue({ listId: fixtureIds.list, labelIds: [fixtureIds.globalLabel] }),
      [fixtureAttachment()]
    );
    await until(() => expect(alerts()).not.toHaveLength(0));
    await settled({ queued: true });

    expect(trace({ outcome, alerts: alerts(), attachmentUploads: injected.attachmentUploads }))
      .toMatchInlineSnapshot(`
        {
          "alerts": [
            "The task was created, but one or more attachments could not be uploaded. Add the failed files again from task details.",
          ],
          "attachmentUploads": [],
          "cards": [
            {
              "id": "<new:1>",
              "labelIds": [
                "<globalLabel>",
              ],
              "listId": "<list>",
              "title": "Call the printer",
            },
            {
              "id": "<source>",
              "labelIds": [
                "<globalLabel>",
              ],
              "listId": "<list>",
              "title": "Draft the brief",
            },
          ],
          "notifications": [],
          "outcome": {
            "result": "created",
          },
          "queued": [
            {
              "baseRevision": null,
              "clientId": "<new:2>",
              "clientSequence": "1",
              "kind": "create",
              "schemaVersion": 1,
              "task": {
                "backlogWeekStart": null,
                "dueDate": null,
                "dueTime": null,
                "id": "<new:1>",
                "notes": null,
                "plannedDate": null,
                "plannedMinutes": null,
                "plannedStartMinutes": null,
                "positionKey": "0000000000000000000000001024000000000000",
                "priority": "none",
                "title": "Call the printer",
              },
              "taskId": "<new:1>",
            },
            {
              "baseRevision": "0",
              "clientId": "<new:2>",
              "clientSequence": "2",
              "expectedListVersion": 3,
              "kind": "assign-list",
              "listId": "<list>",
              "previousListId": null,
              "schemaVersion": 1,
              "taskId": "<new:1>",
            },
            {
              "baseRevision": "0",
              "clientId": "<new:2>",
              "clientSequence": "3",
              "kind": "set-labels",
              "labels": [
                {
                  "id": "<globalLabel>",
                  "name": "Focus",
                },
              ],
              "previousLabelIds": [],
              "schemaVersion": 1,
              "taskId": "<new:1>",
            },
          ],
          "requests": [],
          "status": "",
          "uploaded": [],
        }
      `);
  });

  it("offers to apply the List labels again when the server refuses them", async () => {
    await mount([fixtureSourceTask()]);
    route = (method, path) => listLabelsResponse(server, method, path, { fail: true });

    const outcome = await quickAdd(
      quickAddValue({ listId: fixtureIds.list, labelIds: [fixtureIds.listLabel] })
    );
    await settled();

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<new:1>",
            "labelIds": [],
            "listId": "<list>",
            "title": "Call the printer",
          },
        ],
        "notifications": [],
        "outcome": {
          "followUp": {
            "id": "quick-add-list-labels:<new:1>",
            "message": "Call the printer was created, but its List labels still need to be applied.",
          },
        },
        "queued": [],
        "requests": [
          {
            "body": {
              "expectedTaskVersion": 2,
              "idempotencyKey": "<labelAssignment>",
              "labelIds": [
                "<listLabel>",
              ],
              "listId": "<list>",
            },
            "method": "PUT",
            "path": "/api/task-system/tasks/<new:1>/list-labels",
          },
        ],
        "status": "",
        "uploaded": [
          {
            "baseRevision": null,
            "clientId": "<new:2>",
            "clientSequence": "1",
            "kind": "create",
            "schemaVersion": 1,
            "task": {
              "backlogWeekStart": null,
              "dueDate": null,
              "dueTime": null,
              "id": "<new:1>",
              "notes": null,
              "plannedDate": null,
              "plannedMinutes": null,
              "plannedStartMinutes": null,
              "positionKey": "0000000000000000000000001024000000000000",
              "priority": "none",
              "title": "Call the printer",
            },
            "taskId": "<new:1>",
          },
          {
            "baseRevision": "0",
            "clientId": "<new:2>",
            "clientSequence": "2",
            "expectedListVersion": 3,
            "kind": "assign-list",
            "listId": "<list>",
            "previousListId": null,
            "schemaVersion": 1,
            "taskId": "<new:1>",
          },
        ],
      }
    `);
  });

  it("refuses a List the device does not offer before writing anything", async () => {
    await mount([fixtureSourceTask()]);

    const outcome = await quickAdd(quickAddValue({ listId: fixtureIds.unknownList }));
    await settled();

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "error": "The selected List is no longer available.",
        },
        "queued": [],
        "requests": [],
        "status": "",
        "uploaded": [],
      }
    `);
  });

  it("writes nothing and says so when the device cannot store the task", async () => {
    await mount([fixtureSourceTask()]);
    vi.spyOn(replica(), "write").mockRejectedValue(new Error("QuotaExceededError"));

    const outcome = await quickAdd(quickAddValue({ labelIds: [fixtureIds.globalLabel] }));
    await settled();

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "error": "QuotaExceededError",
        },
        "queued": [],
        "requests": [],
        "status": "",
        "uploaded": [],
      }
    `);
  });
});

describe("Tasks placement", () => {
  type Outcome = { result: unknown } | { error: string };

  async function settle(run: () => Promise<unknown>): Promise<Outcome> {
    let outcome: Outcome = { result: undefined };
    await act(async () => {
      try {
        outcome = { result: await run() };
      } catch (error) {
        outcome = { error: error instanceof Error ? error.message : String(error) };
      }
    });
    return outcome;
  }

  /** Plans a task through its card's planned-date control. */
  function plan(taskId: string, destination: string | null) {
    const control = card(taskId).plannedDateControl as ReactElement<{
      onSelect: (destination: string | null) => Promise<void>;
    }>;
    expect(control, `planned-date control of ${taskId}`).toBeDefined();
    return settle(() => control.props.onSelect(destination));
  }

  it("plans a task for another day from its card and saves its place there", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask()]);

    const outcome = await plan(fixtureIds.source, "2026-07-29");
    await settled();

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [],
        "requests": [],
        "status": "",
        "uploaded": [
          {
            "afterId": "<other>",
            "backlogWeekStart": null,
            "baseRevision": "2",
            "beforeId": null,
            "clientId": "<new:1>",
            "clientSequence": "1",
            "kind": "place",
            "plannedDate": "2026-07-29",
            "positionKey": "0000000000000000000000002048000000000000",
            "previousBacklogWeekStart": null,
            "previousPlannedDate": "2026-07-28",
            "previousPositionKey": "0000000000000000000000001024000000000000",
            "schemaVersion": 1,
            "taskId": "<source>",
          },
        ],
      }
    `);
  });

  it("moves a task to Braindump on this device while offline", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask()]);
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });

    const outcome = await plan(fixtureIds.source, null);
    await settled({ queued: true });

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [
          {
            "afterId": null,
            "backlogWeekStart": null,
            "baseRevision": "2",
            "beforeId": null,
            "clientId": "<new:1>",
            "clientSequence": "1",
            "kind": "place",
            "plannedDate": null,
            "positionKey": "0000000000000000000000001024000000000000",
            "previousBacklogWeekStart": null,
            "previousPlannedDate": "2026-07-28",
            "previousPositionKey": "0000000000000000000000001024000000000000",
            "schemaVersion": 1,
            "taskId": "<source>",
          },
        ],
        "requests": [],
        "status": "",
        "uploaded": [],
      }
    `);
  });

  it("reorders a task within its planned day", async () => {
    // Same-day order is manual only in the unfiltered All view, which shows completed tasks too.
    await mount([fixtureSourceTask(), fixtureOtherTask({ plannedDate: "2026-07-28" })], {
      initialCompletion: "any"
    });
    const reorder = [...injected.sortableMoves.values()][0];
    expect(reorder, "the sortable list's move callback").toBeDefined();

    const outcome = await settle(() => reorder!(fixtureIds.other, fixtureIds.source));
    await settled();

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "notifications": [],
        "outcome": {
          "result": true,
        },
        "queued": [],
        "requests": [],
        "status": "Moved Book the venue within this view.",
        "uploaded": [
          {
            "afterId": null,
            "backlogWeekStart": null,
            "baseRevision": "2",
            "beforeId": "<source>",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "kind": "place",
            "plannedDate": "2026-07-28",
            "positionKey": "0000000000000000000000000512000000000000",
            "previousBacklogWeekStart": null,
            "previousPlannedDate": "2026-07-28",
            "previousPositionKey": "0000000000000000000000001024000000000000",
            "schemaVersion": 1,
            "taskId": "<other>",
          },
        ],
      }
    `);
  });

  it("keeps the task where it was and says so when the device cannot store the move", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask()]);
    vi.spyOn(replica(), "place").mockRejectedValue(new Error("QuotaExceededError"));

    const outcome = await plan(fixtureIds.source, "2026-07-29");
    await settled();

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "notifications": [],
        "outcome": {
          "error": "QuotaExceededError",
        },
        "queued": [],
        "requests": [],
        "status": "",
        "uploaded": [],
      }
    `);
  });
});

describe("Tasks List assignment", () => {
  type Outcome = { result: unknown } | { error: string };

  async function settle(run: () => Promise<unknown>): Promise<Outcome> {
    let outcome: Outcome = { result: undefined };
    await act(async () => {
      try {
        outcome = { result: await run() };
      } catch (error) {
        outcome = { error: error instanceof Error ? error.message : String(error) };
      }
    });
    return outcome;
  }

  /** The first element of a type in a rendered tree. */
  function findElement<Props>(node: ReactNode, type: unknown): ReactElement<Props> | undefined {
    for (const child of Children.toArray(node)) {
      if (!isValidElement<{ children?: ReactNode }>(child)) continue;
      if (child.type === type) return child as ReactElement<Props>;
      const nested = findElement<Props>(child.props.children, type);
      if (nested) return nested;
    }
    return undefined;
  }

  type ListSubmenuProps = { onSelect: (listId: string | null) => Promise<void> | void };

  /** Assigns one task's List through its action menu. */
  function assignList(title: string, listId: string | null) {
    const submenu = findElement<ListSubmenuProps>(
      menu(title).children,
      TaskListDropdownMenuSubmenu
    );
    expect(submenu, `List submenu of ${title}`).toBeDefined();
    return settle(async () => submenu!.props.onSelect(listId));
  }

  /** Selects tasks with Command-click, then assigns them through the context menu's List submenu. */
  async function assignSelected(taskIds: readonly string[], listId: string | null) {
    for (const taskId of taskIds) {
      await act(async () => {
        card(taskId).onEdit?.(card(taskId).task, {
          metaKey: true,
          ctrlKey: false,
          shiftKey: false,
          preventDefault() {}
        } as never);
      });
    }
    const title = card(taskIds[0]!).task.title;
    await act(async () => {
      injected.contextMenus.get(title)!.open();
    });
    const submenu = findElement<ListSubmenuProps>(
      injected.contextMenus.get(title)!.content,
      TaskListContextMenuSubmenu
    );
    expect(submenu, `context List submenu of ${title}`).toBeDefined();
    return settle(async () => submenu!.props.onSelect(listId));
  }

  it("moves a task to another List from its menu and saves it there", async () => {
    await mount([fixtureSourceTask()]);

    const outcome = await assignList("Draft the brief", fixtureIds.otherList);
    await settled();

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<otherList>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [],
        "requests": [],
        "status": "",
        "uploaded": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "expectedListVersion": 5,
            "kind": "assign-list",
            "listId": "<otherList>",
            "previousListId": "<list>",
            "schemaVersion": 1,
            "taskId": "<source>",
          },
        ],
      }
    `);
  });

  it("moves a task out of its List on this device while offline", async () => {
    await mount([fixtureSourceTask()]);
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });

    const outcome = await assignList("Draft the brief", null);
    await settled({ queued: true });

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": null,
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "kind": "assign-list",
            "listId": null,
            "previousListId": "<list>",
            "schemaVersion": 1,
            "taskId": "<source>",
          },
        ],
        "requests": [],
        "status": "",
        "uploaded": [],
      }
    `);
  });

  it("refuses a List the device does not offer before writing anything", async () => {
    await mount([fixtureSourceTask()]);

    const outcome = await assignList("Draft the brief", fixtureIds.unknownList);
    await settled();

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "error": "That List is no longer available.",
        },
        "queued": [],
        "requests": [],
        "status": "",
        "uploaded": [],
      }
    `);
  });

  it("keeps the List and says so when the device cannot store the change", async () => {
    await mount([fixtureSourceTask()]);
    vi.spyOn(replica(), "assignList").mockRejectedValue(new Error("QuotaExceededError"));

    const outcome = await assignList("Draft the brief", fixtureIds.otherList);
    await settled();

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "error": "QuotaExceededError",
        },
        "queued": [],
        "requests": [],
        "status": "",
        "uploaded": [],
      }
    `);
  });

  it("moves selected tasks to a List in one write", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask()], { finePointer: true });
    const write = vi.spyOn(replica(), "write");

    const outcome = await assignSelected(
      [fixtureIds.source, fixtureIds.other],
      fixtureIds.otherList
    );
    await settled();

    expect(trace({ outcome, alerts: alerts(), writes: write.mock.calls.length }))
      .toMatchInlineSnapshot(`
        {
          "alerts": [],
          "cards": [
            {
              "id": "<source>",
              "labelIds": [
                "<globalLabel>",
              ],
              "listId": "<otherList>",
              "title": "Draft the brief",
            },
            {
              "id": "<other>",
              "labelIds": [],
              "listId": "<otherList>",
              "title": "Book the venue",
            },
          ],
          "notifications": [],
          "outcome": {
            "result": undefined,
          },
          "queued": [],
          "requests": [],
          "status": "Moved 2 tasks to Home.",
          "uploaded": [
            {
              "baseRevision": "2",
              "clientId": "<new:1>",
              "clientSequence": "1",
              "expectedListVersion": 5,
              "kind": "assign-list",
              "listId": "<otherList>",
              "previousListId": "<list>",
              "schemaVersion": 1,
              "taskId": "<source>",
            },
            {
              "baseRevision": "2",
              "clientId": "<new:1>",
              "clientSequence": "2",
              "expectedListVersion": 5,
              "kind": "assign-list",
              "listId": "<otherList>",
              "previousListId": null,
              "schemaVersion": 1,
              "taskId": "<other>",
            },
          ],
          "writes": 1,
        }
      `);
  });

  it("keeps every selected task's List when the device cannot store the change", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask()], { finePointer: true });
    vi.spyOn(replica(), "write").mockRejectedValue(new Error("QuotaExceededError"));

    const outcome = await assignSelected(
      [fixtureIds.source, fixtureIds.other],
      fixtureIds.otherList
    );
    // The failure also starts a background reload, which keeps the message above the tasks.
    const alertsAfterCommand = alerts();
    await settled();

    expect(trace({ outcome, alertsAfterCommand, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [
          "QuotaExceededError No visible task assignment was kept.",
        ],
        "alertsAfterCommand": [
          "QuotaExceededError No visible task assignment was kept.",
        ],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [],
        "requests": [],
        "status": "2 tasks selected.",
        "uploaded": [],
      }
    `);
  });
});

describe("Tasks List assignment, status and canonical tasks", () => {
  type Outcome = { result: unknown } | { error: string };

  async function settle(run: () => Promise<unknown>): Promise<Outcome> {
    let outcome: Outcome = { result: undefined };
    await act(async () => {
      try {
        outcome = { result: await run() };
      } catch (error) {
        outcome = { error: error instanceof Error ? error.message : String(error) };
      }
    });
    return outcome;
  }

  function findElement<Props>(node: ReactNode, type: unknown): ReactElement<Props> | undefined {
    for (const child of Children.toArray(node)) {
      if (!isValidElement<{ children?: ReactNode }>(child)) continue;
      if (child.type === type) return child as ReactElement<Props>;
      const nested = findElement<Props>(child.props.children, type);
      if (nested) return nested;
    }
    return undefined;
  }

  type ListSubmenuProps = { onSelect: (listId: string | null) => Promise<void> | void };

  function cardTask(taskId: string): PlannerTask {
    return card(taskId).task as unknown as PlannerTask;
  }

  /** The status the task's card shows, by name. */
  function cardStatus(taskId: string): string | null {
    return cardTask(taskId).status?.name ?? null;
  }

  it("clears the old List's status after an offline move to another List", async () => {
    // The page loads the source's status from its Work List workflow.
    route = (method, path) =>
      method === "POST" && path === "/api/task-system/statuses/tasks"
        ? jsonResponse({
            selections: [
              {
                taskId: fixtureIds.source,
                taskVersion: 4,
                status: DEFAULT_PLANNER_TASK_STATUSES[1],
                catalog: { statuses: DEFAULT_PLANNER_TASK_STATUSES }
              }
            ]
          })
        : undefined;
    // The replica row holds it too, as a status set on this device does.
    await mount([
      fixtureSourceTask({
        status: DEFAULT_PLANNER_TASK_STATUSES[1],
        statusOptions: DEFAULT_PLANNER_TASK_STATUSES
      })
    ]);
    await until(() => expect(cardStatus(fixtureIds.source)).toBe("To Do"));
    // Offline, no status refresh follows the move. The move clears the status on the replica row
    // as well as in the command's result, since it belongs to Work's workflow, so the page's next
    // replica projection shows none until a sync brings the server's row.
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });

    const submenu = findElement<ListSubmenuProps>(
      menu("Draft the brief").children,
      TaskListDropdownMenuSubmenu
    );
    const outcome = await settle(async () => submenu!.props.onSelect(fixtureIds.otherList));
    await settled({ queued: true });

    expect({
      outcome,
      listId: cardTask(fixtureIds.source).listId ?? null,
      status: cardStatus(fixtureIds.source)
    }).toMatchInlineSnapshot(`
      {
        "listId": "00000000-0000-4000-8000-0000000000b2",
        "outcome": {
          "result": undefined,
        },
        "status": null,
      }
    `);
  });

  /**
   * Selects two replica tasks and, between them, a task the Task Library lists that the replica
   * never holds, then moves the selection to Home through the context menu. `assign` answers
   * the organization route that moves the task the replica does not hold.
   */
  async function moveMixedSelection(assign: (listId: string | null) => Response) {
    const canonical = fixtureOtherTask({
      id: fixtureIds.serverTask,
      title: "Archive the old brief",
      plannedDate: "2026-07-28",
      version: 6
    });
    // The server's row for it, which its pages list and the organization route changes.
    const pageOnly = [canonical];
    route = (method, path, body) => {
      if (method !== "PUT" || path !== "/api/task-system/organization/assign") return undefined;
      const { listId } = body as { listId: string | null };
      const response = assign(listId);
      if (response.ok) {
        pageOnly[0] = { ...pageOnly[0]!, listId, version: pageOnly[0]!.version + 1 };
      }
      return response;
    };
    await mount([fixtureSourceTask(), fixtureOtherTask()], { finePointer: true, pageOnly });
    // The first replica projection lists only replica tasks; the next server page, here on
    // focus, lists the task the replica does not hold again.
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await until(() => expect(visibleCards()).toContain(fixtureIds.serverTask));
    const write = vi.spyOn(replica(), "write");
    for (const taskId of [fixtureIds.source, fixtureIds.serverTask, fixtureIds.other]) {
      await act(async () => {
        card(taskId).onEdit?.(card(taskId).task, {
          metaKey: true,
          ctrlKey: false,
          shiftKey: false,
          preventDefault() {}
        } as never);
      });
    }
    await act(async () => {
      injected.contextMenus.get("Draft the brief")!.open();
    });
    const submenu = findElement<ListSubmenuProps>(
      injected.contextMenus.get("Draft the brief")!.content,
      TaskListContextMenuSubmenu
    );

    const outcome = await settle(async () => submenu!.props.onSelect(fixtureIds.otherList));
    await settled();
    return { outcome, writes: write.mock.calls.length };
  }

  it("moves a task the device does not hold through the server before the others", async () => {
    const { outcome, writes } = await moveMixedSelection((listId) =>
      jsonResponse({
        tasks: [
          {
            ...fixtureOtherTask({
              id: fixtureIds.serverTask,
              title: "Archive the old brief",
              plannedDate: "2026-07-28",
              version: 7
            }),
            listId,
            sortKey: 1024
          }
        ]
      })
    );

    expect(trace({ outcome, alerts: alerts(), writes })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<otherList>",
            "title": "Draft the brief",
          },
          {
            "id": "<other>",
            "labelIds": [],
            "listId": "<otherList>",
            "title": "Book the venue",
          },
          {
            "id": "<serverTask>",
            "labelIds": [],
            "listId": "<otherList>",
            "title": "Archive the old brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [],
        "requests": [
          {
            "body": {
              "expectedListVersion": 5,
              "expectedVersions": {
                "00000000-0000-4000-8000-000000000104": 6,
              },
              "listId": "<otherList>",
              "mutationId": "<new:2>",
              "taskIds": [
                "<serverTask>",
              ],
            },
            "method": "PUT",
            "path": "/api/task-system/organization/assign",
          },
        ],
        "status": "Moved 3 tasks to Home.",
        "uploaded": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "expectedListVersion": 5,
            "kind": "assign-list",
            "listId": "<otherList>",
            "previousListId": "<list>",
            "schemaVersion": 1,
            "taskId": "<source>",
          },
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "2",
            "expectedListVersion": 5,
            "kind": "assign-list",
            "listId": "<otherList>",
            "previousListId": null,
            "schemaVersion": 1,
            "taskId": "<other>",
          },
        ],
        "writes": 1,
      }
    `);
  });

  it("leaves every task in place when the server cannot move the task it holds", async () => {
    const { outcome, writes } = await moveMixedSelection(
      () =>
        new Response(JSON.stringify({ error: "The List changed. Refresh and try again." }), {
          status: 409,
          headers: { "content-type": "application/json" }
        })
    );

    // The organization route runs before any replica write, so its failure writes nothing.
    expect(trace({ outcome, alerts: alerts(), writes })).toMatchInlineSnapshot(`
      {
        "alerts": [
          "This item changed elsewhere. The latest version is being loaded. Review it and try again.",
        ],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
          {
            "id": "<serverTask>",
            "labelIds": [],
            "listId": null,
            "title": "Archive the old brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [],
        "requests": [
          {
            "body": {
              "expectedListVersion": 5,
              "expectedVersions": {
                "00000000-0000-4000-8000-000000000104": 6,
              },
              "listId": "<otherList>",
              "mutationId": "<new:1>",
              "taskIds": [
                "<serverTask>",
              ],
            },
            "method": "PUT",
            "path": "/api/task-system/organization/assign",
          },
        ],
        "status": "",
        "uploaded": [],
        "writes": 0,
      }
    `);
  });
});

describe("Tasks label assignment", () => {
  type Outcome = { result: unknown } | { error: string };

  async function settle(run: () => Promise<unknown>): Promise<Outcome> {
    let outcome: Outcome = { result: undefined };
    await act(async () => {
      try {
        outcome = { result: await run() };
      } catch (error) {
        outcome = { error: error instanceof Error ? error.message : String(error) };
      }
    });
    return outcome;
  }

  /** A label from the catalog the page loads. */
  function catalogLabel(name: string): TaskLabelOption {
    const label = [...fixtureGlobalLabels, ...fixtureListLabels].find(
      (candidate) => candidate.name === name
    );
    expect(label, name).toBeDefined();
    return label as TaskLabelOption;
  }

  /** The first element of a type in a rendered tree whose children are the given text. */
  function findItem<Props>(
    node: ReactNode,
    type: unknown,
    text: string
  ): ReactElement<Props> | undefined {
    for (const child of Children.toArray(node)) {
      if (!isValidElement<{ children?: ReactNode }>(child)) continue;
      if (child.type === type && child.props.children === text) {
        return child as ReactElement<Props>;
      }
      const nested = findItem<Props>(child.props.children, type, text);
      if (nested) return nested;
    }
    return undefined;
  }

  /** Toggles a label through the task card's label control. */
  function toggle(taskId: string, name: string, selected: boolean) {
    const control = card(taskId).labelControl as ReactElement<{
      onToggle: (option: { id: string }, selected: boolean) => Promise<void>;
    }>;
    expect(control, `label control of ${taskId}`).toBeDefined();
    return settle(() => control.props.onToggle({ id: catalogLabel(name).id }, selected));
  }

  /** Opens the task's details and sets its labels through the label editor there. */
  async function setDetailsLabels(taskId: string, names: readonly string[]) {
    await act(async () => {
      // A plain click, without a selection modifier.
      card(taskId).onEdit?.(card(taskId).task, {
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        preventDefault() {}
      } as never);
    });
    await until(() => expect(injected.inspector?.task.id).toBe(taskId));
    const labels = names.map(catalogLabel);
    return settle(async () => {
      const saved = await injected.inspector!.onSetLabels!(injected.inspector!.task, labels);
      return { version: saved.version, labelIds: saved.labelIds, labels: saved.labels };
    });
  }

  /** Selects tasks with Command-click and opens the first one's context menu. */
  async function selectAndOpenMenu(taskIds: readonly string[]) {
    for (const taskId of taskIds) {
      await act(async () => {
        card(taskId).onEdit?.(card(taskId).task, {
          metaKey: true,
          ctrlKey: false,
          shiftKey: false,
          preventDefault() {}
        } as never);
      });
    }
    const title = card(taskIds[0]!).task.title;
    await act(async () => {
      injected.contextMenus.get(title)!.open();
    });
    return injected.contextMenus.get(title)!.content;
  }

  it("adds a global label from the card on this device while offline", async () => {
    await mount([fixtureSourceTask()]);
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });

    const outcome = await toggle(fixtureIds.source, "Errand", true);
    await settled({ queued: true });

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
              "<otherGlobalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "kind": "set-labels",
            "labels": [
              {
                "id": "<globalLabel>",
                "name": "Focus",
              },
              {
                "id": "<otherGlobalLabel>",
                "name": "Errand",
              },
            ],
            "previousLabelIds": [
              "<globalLabel>",
            ],
            "schemaVersion": 1,
            "taskId": "<source>",
          },
        ],
        "requests": [],
        "status": "Applied Errand to Draft the brief.",
        "uploaded": [],
      }
    `);
  });

  it("adds a List label from the card through the server while online", async () => {
    await mount([fixtureSourceTask()]);
    route = (method, path, body) => assignListLabelsResponse(server, method, path, body);

    const outcome = await toggle(fixtureIds.source, "Client", true);
    await settled();

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
              "<listLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [],
        "requests": [
          {
            "body": {
              "expectedTaskVersion": 4,
              "idempotencyKey": "<new:1>",
              "labelIds": [
                "<listLabel>",
              ],
              "listId": "<list>",
            },
            "method": "PUT",
            "path": "/api/task-system/tasks/<source>/list-labels",
          },
        ],
        "status": "Applied Client to Draft the brief.",
        "uploaded": [],
      }
    `);
  });

  it("refuses a label from another List before writing anything", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask({ listId: fixtureIds.otherList })]);

    const outcome = await toggle(fixtureIds.other, "Client", true);
    await settled();

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<other>",
            "labelIds": [],
            "listId": "<otherList>",
            "title": "Book the venue",
          },
        ],
        "notifications": [],
        "outcome": {
          "error": "That label belongs to a different List.",
        },
        "queued": [],
        "requests": [],
        "status": "",
        "uploaded": [],
      }
    `);
  });

  it("keeps the label and says so when the device cannot store the change", async () => {
    await mount([fixtureSourceTask()]);
    vi.spyOn(replica(), "setLabels").mockRejectedValue(new Error("QuotaExceededError"));

    const outcome = await toggle(fixtureIds.source, "Focus", false);
    await settled();

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "error": "QuotaExceededError",
        },
        "queued": [],
        "requests": [],
        "status": "",
        "uploaded": [],
      }
    `);
  });

  it("sets global labels from the details on this device", async () => {
    await mount([fixtureSourceTask()]);

    const outcome = await setDetailsLabels(fixtureIds.source, ["Focus", "Errand"]);
    await settled();

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
              "<otherGlobalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "result": {
            "labelIds": [
              "<globalLabel>",
              "<otherGlobalLabel>",
            ],
            "labels": [
              "Focus",
              "Errand",
            ],
            "version": 4,
          },
        },
        "queued": [],
        "requests": [],
        "status": "",
        "uploaded": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "kind": "set-labels",
            "labels": [
              {
                "id": "<globalLabel>",
                "name": "Focus",
              },
              {
                "id": "<otherGlobalLabel>",
                "name": "Errand",
              },
            ],
            "previousLabelIds": [
              "<globalLabel>",
            ],
            "schemaVersion": 1,
            "taskId": "<source>",
          },
        ],
      }
    `);
  });

  it("sets a List label from the details through the server", async () => {
    await mount([fixtureSourceTask()]);
    route = (method, path, body) => assignListLabelsResponse(server, method, path, body);

    const outcome = await setDetailsLabels(fixtureIds.source, ["Focus", "Client"]);
    await settled();

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
              "<listLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "result": {
            "labelIds": [
              "<globalLabel>",
              "<listLabel>",
            ],
            "labels": [
              "Focus",
              "Client",
            ],
            "version": 5,
          },
        },
        "queued": [],
        "requests": [
          {
            "body": {
              "expectedTaskVersion": 4,
              "idempotencyKey": "<new:1>",
              "labelIds": [
                "<listLabel>",
              ],
              "listId": "<list>",
            },
            "method": "PUT",
            "path": "/api/task-system/tasks/<source>/list-labels",
          },
        ],
        "status": "",
        "uploaded": [],
      }
    `);
  });

  it("toggles a label on every selected task from the context menu", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask()], { finePointer: true });
    const content = await selectAndOpenMenu([fixtureIds.source, fixtureIds.other]);
    const item = findItem<{ onCheckedChange: (checked: boolean) => void }>(
      content,
      ContextMenuCheckboxItem,
      "Errand"
    );
    expect(item, "Errand in the context menu").toBeDefined();

    const outcome = await settle(async () => item!.props.onCheckedChange(true));
    await settled();

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
              "<otherGlobalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<other>",
            "labelIds": [
              "<otherGlobalLabel>",
            ],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [],
        "requests": [],
        "status": "Applied Errand to 2 tasks.",
        "uploaded": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "kind": "set-labels",
            "labels": [
              {
                "id": "<globalLabel>",
                "name": "Focus",
              },
              {
                "id": "<otherGlobalLabel>",
                "name": "Errand",
              },
            ],
            "previousLabelIds": [
              "<globalLabel>",
            ],
            "schemaVersion": 1,
            "taskId": "<source>",
          },
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "2",
            "kind": "set-labels",
            "labels": [
              {
                "id": "<otherGlobalLabel>",
                "name": "Errand",
              },
            ],
            "previousLabelIds": [],
            "schemaVersion": 1,
            "taskId": "<other>",
          },
        ],
      }
    `);
  });

  it("adds a label to every selected task in one write from the toolbar", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask()], { finePointer: true });
    await selectAndOpenMenu([fixtureIds.source, fixtureIds.other]);
    const write = vi.spyOn(replica(), "write");
    const addLabel = injected.selects.get("Add label to selected tasks");
    expect(addLabel, "toolbar label select").toBeDefined();

    const outcome = await settle(async () => addLabel!(fixtureIds.otherGlobalLabel));
    await settled();

    expect(trace({ outcome, alerts: alerts(), writes: write.mock.calls.length }))
      .toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
              "<otherGlobalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<other>",
            "labelIds": [
              "<otherGlobalLabel>",
            ],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [],
        "requests": [],
        "status": "Added Errand to 2 tasks.",
        "uploaded": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "kind": "set-labels",
            "labels": [
              {
                "id": "<globalLabel>",
                "name": "Focus",
              },
              {
                "id": "<otherGlobalLabel>",
                "name": "Errand",
              },
            ],
            "previousLabelIds": [
              "<globalLabel>",
            ],
            "schemaVersion": 1,
            "taskId": "<source>",
          },
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "2",
            "kind": "set-labels",
            "labels": [
              {
                "id": "<otherGlobalLabel>",
                "name": "Errand",
              },
            ],
            "previousLabelIds": [],
            "schemaVersion": 1,
            "taskId": "<other>",
          },
        ],
        "writes": 1,
      }
    `);
  });
});

describe("Tasks field patches", () => {
  type Outcome = { result: unknown } | { error: string };

  async function settle(run: () => Promise<unknown>): Promise<Outcome> {
    let outcome: Outcome = { result: undefined };
    await act(async () => {
      try {
        outcome = { result: await run() };
      } catch (error) {
        outcome = { error: error instanceof Error ? error.message : String(error) };
      }
    });
    return outcome;
  }

  /** Opens the task's details with a plain click and returns the details view's props. */
  async function details(taskId: string) {
    await act(async () => {
      card(taskId).onEdit?.(card(taskId).task, {
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        preventDefault() {}
      } as never);
    });
    await until(() => expect(injected.inspector?.task.id).toBe(taskId));
    return injected.inspector!;
  }

  async function goOffline() {
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
  }

  it("renames a task from its details and saves the title", async () => {
    await mount([fixtureSourceTask()]);
    const inspector = await details(fixtureIds.source);

    const outcome = await settle(() =>
      inspector.onUpdate(inspector.task, { title: "Draft the final brief" })
    );
    await settled();

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the final brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [],
        "requests": [],
        "status": "",
        "uploaded": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "expected": {
              "title": "Draft the brief",
            },
            "kind": "patch",
            "schemaVersion": 1,
            "taskId": "<source>",
            "values": {
              "title": "Draft the final brief",
            },
          },
        ],
      }
    `);
  });

  it("clears a task's notes and duration on this device while offline", async () => {
    await mount([fixtureSourceTask()]);
    const inspector = await details(fixtureIds.source);
    await goOffline();

    const notes = await settle(() => inspector.onUpdate(inspector.task, { notes: null }));
    const duration = await settle(() =>
      inspector.onUpdate(injected.inspector!.task, { plannedMinutes: null })
    );
    await settled({ queued: true });

    expect(trace({ outcome: { notes, duration }, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "duration": {
            "result": undefined,
          },
          "notes": {
            "result": undefined,
          },
        },
        "queued": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "expected": {
              "notes": "Keep it short",
            },
            "kind": "patch",
            "schemaVersion": 1,
            "taskId": "<source>",
            "values": {
              "notes": null,
            },
          },
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "2",
            "expected": {
              "plannedMinutes": 45,
            },
            "kind": "patch",
            "schemaVersion": 1,
            "taskId": "<source>",
            "values": {
              "plannedMinutes": null,
            },
          },
        ],
        "requests": [],
        "status": "",
        "uploaded": [],
      }
    `);
  });

  it("keeps the fields when the device cannot store the change", async () => {
    await mount([fixtureSourceTask()]);
    const inspector = await details(fixtureIds.source);
    await goOffline();
    vi.spyOn(replica(), "patch").mockRejectedValue(new Error("QuotaExceededError"));

    const outcome = await settle(() => inspector.onUpdate(inspector.task, { priority: "low" }));
    await settled({ queued: true });

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "error": "QuotaExceededError",
        },
        "queued": [],
        "requests": [],
        "status": "",
        "uploaded": [],
      }
    `);
  });

  it("sets a due date and time, then clears the date and its time", async () => {
    await mount([fixtureSourceTask()]);
    const inspector = await details(fixtureIds.source);
    await goOffline();

    const set = await settle(() => inspector.onSetDue(inspector.task, "2026-08-02", "14:00"));
    // A time without a date is not kept.
    const cleared = await settle(() => inspector.onSetDue(injected.inspector!.task, null, "14:00"));
    await settled({ queued: true });

    expect(trace({ outcome: { set, cleared }, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "cleared": {
            "result": undefined,
          },
          "set": {
            "result": undefined,
          },
        },
        "queued": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "expected": {
              "dueDate": "2026-07-30",
              "dueTime": "09:30",
            },
            "kind": "patch",
            "schemaVersion": 1,
            "taskId": "<source>",
            "values": {
              "dueDate": "2026-08-02",
              "dueTime": "14:00",
            },
          },
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "2",
            "expected": {
              "dueDate": "2026-08-02",
              "dueTime": "14:00",
            },
            "kind": "patch",
            "schemaVersion": 1,
            "taskId": "<source>",
            "values": {
              "dueDate": null,
              "dueTime": null,
            },
          },
        ],
        "requests": [],
        "status": "",
        "uploaded": [],
      }
    `);
  });

  it("sets a scheduled time and refuses one for a task with no day", async () => {
    await mount([fixtureSourceTask()]);
    const inspector = await details(fixtureIds.source);
    await goOffline();

    const scheduled = await settle(() => inspector.onSetScheduledTime(inspector.task, 540));
    const unplanned = await settle(() =>
      inspector.onSetScheduledTime({ ...injected.inspector!.task, plannedDate: null }, 600)
    );
    await settled({ queued: true });

    expect(trace({ outcome: { scheduled, unplanned }, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "scheduled": {
            "result": undefined,
          },
          "unplanned": {
            "error": "Plan this task for a day before setting its scheduled time.",
          },
        },
        "queued": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "expected": {
              "plannedStartMinutes": undefined,
            },
            "kind": "patch",
            "schemaVersion": 1,
            "taskId": "<source>",
            "values": {
              "plannedStartMinutes": 540,
            },
          },
        ],
        "requests": [],
        "status": "",
        "uploaded": [],
      }
    `);
  });
});

describe("Tasks status", () => {
  const todo = {
    id: "00000000-0000-4000-8000-0000000000e1",
    name: "To do",
    colorToken: "stone" as const,
    category: "not_started" as const,
    isDefault: true,
    position: 0
  };
  const inProgress = {
    ...todo,
    id: "00000000-0000-4000-8000-0000000000e2",
    name: "Doing",
    category: "in_progress" as const,
    isDefault: false,
    position: 1
  };
  const statuses = [
    todo,
    inProgress,
    {
      ...todo,
      id: "00000000-0000-4000-8000-0000000000e3",
      name: "Done",
      category: "complete" as const,
      isDefault: false,
      position: 2
    }
  ];

  /** Chooses a status through the card's Status picker and returns how its callback settled. */
  async function choose(taskId: string, status: (typeof statuses)[number]) {
    const picker = card(taskId).statusControl as ReactElement<{
      onSelect: (status: (typeof statuses)[number]) => Promise<void>;
    }>;
    expect(picker, `Status picker of ${taskId}`).toBeTruthy();
    let outcome: { result: "chosen" } | { error: string } = { result: "chosen" };
    await act(async () => {
      try {
        await picker.props.onSelect(status);
      } catch (error) {
        outcome = { error: error instanceof Error ? error.message : String(error) };
      }
    });
    return outcome;
  }

  function seed() {
    return [fixtureSourceTask({ status: todo, statusOptions: statuses }), fixtureOtherTask()];
  }

  it("chooses a status online while the server does not advertise set-status", async () => {
    await mount(seed());
    route = (method, path) => {
      if (method !== "PUT" || path !== `/api/task-system/tasks/${fixtureIds.source}/status`) {
        return undefined;
      }
      const updated = server.update(fixtureIds.source, () => ({ status: inProgress }));
      return jsonResponse({
        selection: {
          taskId: fixtureIds.source,
          taskVersion: updated.version,
          catalog: { statuses },
          status: inProgress
        }
      });
    };

    const outcome = await choose(fixtureIds.source, inProgress);
    await settled();

    expect(outcome).toEqual({ result: "chosen" });
    expect((card(fixtureIds.source).task as unknown as PlannerTask).status).toMatchObject({
      id: inProgress.id
    });
    expect(trace()).toMatchInlineSnapshot(`
      {
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "notifications": [],
        "queued": [],
        "requests": [
          {
            "body": {
              "expectedTaskVersion": 4,
              "idempotencyKey": "<new:1>",
              "statusId": "<new:2>",
            },
            "method": "PUT",
            "path": "/api/task-system/tasks/<source>/status",
          },
        ],
        "status": "Draft the brief moved to Doing.",
        "uploaded": [],
      }
    `);
  });

  it("needs a connection offline while the server does not advertise set-status", async () => {
    await mount(seed());
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });

    const outcome = await choose(fixtureIds.source, inProgress);
    await settled({ queued: true });

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "notifications": [],
        "outcome": {
          "error": "Connect to the internet to change status.",
        },
        "queued": [],
        "requests": [],
        "status": "",
        "uploaded": [],
      }
    `);
  });
  it("chooses a status online while another change to the task waits to sync", async () => {
    await mount(seed());
    // The task's rename is queued, and every upload fails. `Retry-After` keeps later syncs waiting
    // after the first failure: the default wait ends within a second, so on a slow run the page
    // would sync again and report another failure.
    server.fetch.mockImplementation(
      async () => new Response("unavailable", { status: 503, headers: { "retry-after": "600" } })
    );
    await act(async () => {
      await replica().patch(fixtureIds.source, { title: "Draft the final brief" });
    });
    await settled({ queued: true });
    expect(replica().getSnapshot().pendingCount).toBe(1);
    route = (method, path) => {
      if (method !== "PUT" || path !== `/api/task-system/tasks/${fixtureIds.source}/status`) {
        return undefined;
      }
      const updated = server.update(fixtureIds.source, () => ({ status: inProgress }));
      return jsonResponse({
        selection: {
          taskId: fixtureIds.source,
          taskVersion: updated.version,
          catalog: { statuses },
          status: inProgress
        }
      });
    };

    const outcome = await choose(fixtureIds.source, inProgress);
    await settled({ queued: true });

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the final brief",
          },
          {
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "notifications": [],
        "outcome": {
          "result": "chosen",
        },
        "queued": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "expected": {
              "title": "Draft the brief",
            },
            "kind": "patch",
            "schemaVersion": 1,
            "taskId": "<source>",
            "values": {
              "title": "Draft the final brief",
            },
          },
        ],
        "requests": [
          {
            "body": {
              "expectedTaskVersion": 4,
              "idempotencyKey": "<new:2>",
              "statusId": "<new:3>",
            },
            "method": "PUT",
            "path": "/api/task-system/tasks/<source>/status",
          },
        ],
        "status": "Draft the final brief moved to Doing.",
        "uploaded": [],
      }
    `);
  });
});

describe("Tasks completion", () => {
  type Outcome = { result: unknown } | { error: string };

  async function settle(run: () => Promise<unknown>): Promise<Outcome> {
    let outcome: Outcome = { result: undefined };
    await act(async () => {
      try {
        outcome = { result: await run() };
      } catch (error) {
        outcome = { error: error instanceof Error ? error.message : String(error) };
      }
    });
    return outcome;
  }

  async function goOffline() {
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
  }

  /**
   * Toggles the task's completion from its card, as its checkbox does. A failure shows its
   * message above the tasks, and the background reload that follows keeps it.
   */
  async function toggle(taskId: string) {
    await act(async () => {
      await card(taskId).onToggle?.(card(taskId).task, { x: 0, y: 0 });
    });
  }

  /** The tasks the replica shows completed. */
  function completedRows(): string[] {
    return replica()
      .getSnapshot()
      .tasks.filter((task) => task.completed)
      .map(({ id }) => id);
  }

  function completedSource(overrides: Partial<SyncTask> = {}): SyncTask {
    return fixtureSourceTask({
      completedAt: "2026-07-28T07:45:00.000Z",
      ...overrides
    });
  }

  /** A task the Task Library lists that the replica never holds, such as an older checklist row. */
  const canonical = () =>
    fixtureOtherTask({
      id: fixtureIds.serverTask,
      title: "Archive the old brief",
      plannedDate: "2026-07-28",
      version: 6
    });

  /** Mounts with `canonical` listed by the server's pages, and waits until its card shows. */
  async function mountWithCanonical() {
    await mount([fixtureSourceTask()], { pageOnly: [canonical()] });
    // The first replica projection lists only replica tasks; the next server page, here on
    // focus, lists the task the replica does not hold again.
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await until(() => expect(visibleCards()).toContain(fixtureIds.serverTask));
    await settled();
    requests.length = 0;
  }

  it("marks a task complete from its card and saves it", async () => {
    await mount([fixtureSourceTask()], { initialCompletion: "any" });

    await toggle(fixtureIds.source);
    await settled();

    expect(trace({ completed: completedRows(), alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "completed": [
          "<source>",
        ],
        "notifications": [],
        "queued": [],
        "requests": [],
        "status": "Draft the brief marked complete.",
        "uploaded": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "completed": true,
            "kind": "set-completion",
            "schemaVersion": 1,
            "taskId": "<source>",
          },
        ],
      }
    `);
  });

  it("reopens a completed task on this device while offline", async () => {
    await mount([completedSource()], { initialCompletion: "any" });
    await goOffline();

    await toggle(fixtureIds.source);
    await settled({ queued: true });

    expect(trace({ completed: completedRows(), alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "completed": [],
        "notifications": [],
        "queued": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "completed": false,
            "kind": "set-completion",
            "schemaVersion": 1,
            "taskId": "<source>",
          },
        ],
        "requests": [],
        "status": "Draft the brief marked incomplete.",
        "uploaded": [],
      }
    `);
  });

  it("keeps the task open and says so when the device cannot store the change", async () => {
    await mount([fixtureSourceTask()], { initialCompletion: "any" });
    await goOffline();
    const write = vi
      .spyOn(replica(), "setCompletion")
      .mockRejectedValue(new Error("QuotaExceededError"));

    await toggle(fixtureIds.source);
    await settled({ queued: true });

    expect(trace({ completed: completedRows(), alerts: alerts(), writes: write.mock.calls.length }))
      .toMatchInlineSnapshot(`
        {
          "alerts": [
            "QuotaExceededError",
          ],
          "cards": [
            {
              "id": "<source>",
              "labelIds": [
                "<globalLabel>",
              ],
              "listId": "<list>",
              "title": "Draft the brief",
            },
          ],
          "completed": [],
          "notifications": [],
          "queued": [],
          "requests": [],
          "status": "",
          "uploaded": [],
          "writes": 1,
        }
      `);
  });

  it("needs a connection to complete a task the device does not hold", async () => {
    await mountWithCanonical();
    await goOffline();

    await toggle(fixtureIds.serverTask);
    await settled({ queued: true });

    expect(trace({ completed: completedRows(), alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [
          "Checklist tasks need a connection to change completion.",
        ],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<serverTask>",
            "labelIds": [],
            "listId": null,
            "title": "Archive the old brief",
          },
        ],
        "completed": [],
        "notifications": [],
        "queued": [],
        "requests": [],
        "status": "",
        "uploaded": [],
      }
    `);
  });

  it("completes a task the device does not hold through the server", async () => {
    route = (method, path) =>
      method === "PATCH" && path === `/api/task-system/tasks/${fixtureIds.serverTask}`
        ? jsonResponse({
            task: { ...canonical(), completed: true, completedAt: instant, version: 7 }
          })
        : undefined;
    await mountWithCanonical();

    await toggle(fixtureIds.serverTask);
    await settled();

    expect(trace({ completed: completedRows(), alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<serverTask>",
            "labelIds": [],
            "listId": null,
            "title": "Archive the old brief",
          },
        ],
        "completed": [],
        "notifications": [],
        "queued": [],
        "requests": [
          {
            "body": {
              "action": "complete",
              "completed": true,
              "expectedVersion": 6,
              "mutationId": "<new:1>",
            },
            "method": "PATCH",
            "path": "/api/task-system/tasks/<serverTask>",
          },
        ],
        "status": "Archive the old brief marked complete.",
        "uploaded": [],
      }
    `);
  });

  it("completes a recurring task only online, but reopens one on this device", async () => {
    await mount(
      [
        fixtureSourceTask({ recurrenceStatus: "active" }),
        fixtureOtherTask({
          recurrenceStatus: "active",
          completedAt: "2026-07-28T07:45:00.000Z"
        })
      ],
      { initialCompletion: "any" }
    );
    await goOffline();

    // Completing one needs a connection: nothing is written or requested for it.
    await toggle(fixtureIds.source);
    await settled({ queued: true });
    // Reopening one the device holds is a local write.
    await toggle(fixtureIds.other);
    await settled({ queued: true });

    expect(trace({ completed: completedRows(), alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "completed": [],
        "notifications": [],
        "queued": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "completed": false,
            "kind": "set-completion",
            "schemaVersion": 1,
            "taskId": "<other>",
          },
        ],
        "requests": [],
        "status": "Book the venue marked incomplete.",
        "uploaded": [],
      }
    `);
  });

  it("still needs a connection to choose a status after completing a task offline", async () => {
    await mount([fixtureSourceTask()], { initialCompletion: "any" });
    await act(async () => {
      card(fixtureIds.source).onEdit?.(card(fixtureIds.source).task, {
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        preventDefault() {}
      } as never);
    });
    await until(() => expect(injected.inspector?.task.id).toBe(fixtureIds.source));
    await goOffline();

    await toggle(fixtureIds.source);
    await settled({ queued: true });
    // This server advertises no `set-status`, so any status choice needs a connection offline:
    // the case pins the queued `set-completion` that Status reads. "Status while the server
    // advertises set-status" shows the queued completion is what refuses the choice.
    const status = await settle(() =>
      injected.inspector!.onSetStatus(injected.inspector!.task, DEFAULT_PLANNER_TASK_STATUSES[1]!)
    );
    await settled({ queued: true });

    expect(trace({ completed: completedRows(), alerts: alerts(), outcome: { status } }))
      .toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [],
        "completed": [
          "<source>",
        ],
        "notifications": [],
        "outcome": {
          "status": {
            "error": "Connect to the internet to change status.",
          },
        },
        "queued": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "completed": true,
            "kind": "set-completion",
            "schemaVersion": 1,
            "taskId": "<source>",
          },
        ],
        "requests": [],
        "status": "Draft the brief marked complete.",
        "uploaded": [],
      }
    `);
  });
});

describe("Tasks Split", () => {
  const advertised = "v1, mutation:split-duration";

  type Outcome = { result: unknown } | { error: string };

  async function settle(run: () => Promise<unknown>): Promise<Outcome> {
    let outcome: Outcome = { result: undefined };
    await act(async () => {
      try {
        outcome = { result: await run() };
      } catch (error) {
        outcome = { error: error instanceof Error ? error.message : String(error) };
      }
    });
    return outcome;
  }

  async function split(original: number, created: number): Promise<Outcome> {
    await act(async () => {
      card(fixtureIds.source).onEdit?.(card(fixtureIds.source).task, {
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        preventDefault() {}
      } as never);
    });
    await until(() => expect(injected.inspector?.task.id).toBe(fixtureIds.source));
    const inspector = injected.inspector!;
    return settle(() => inspector.onSplitDuration!(inspector.task, original, created));
  }

  async function goOffline() {
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
  }

  /** Each visible card's estimate, in card order. */
  function estimates() {
    return visibleCards().map((id) => ({
      id,
      plannedMinutes: (card(id).task as unknown as PlannerTask).plannedMinutes
    }));
  }

  /** Answers the online split route with a failure, so a case shows the route was taken. */
  function failOnlineSplit() {
    route = (method, path) =>
      method === "POST" && path === `/api/task-system/tasks/${fixtureIds.source}/split-duration`
        ? errorResponse(503)
        : undefined;
  }

  it("saves a split on this device while the server advertises it, then uploads it", async () => {
    await mount([fixtureSourceTask()], { syncFeatures: advertised });

    const outcome = await split(30, 15);
    await settled();

    expect(trace({ outcome, estimates: estimates() })).toMatchInlineSnapshot(`
      {
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<new:1>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "estimates": [
          {
            "id": "<source>",
            "plannedMinutes": 30,
          },
          {
            "id": "<new:1>",
            "plannedMinutes": 15,
          },
        ],
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [],
        "requests": [],
        "status": "Split Draft the brief into 30 and 15 minutes.",
        "uploaded": [
          {
            "affectedTaskIds": [
              "<new:1>",
            ],
            "baseRevision": "2",
            "clientId": "<new:2>",
            "clientSequence": "1",
            "created": {
              "backlogWeekStart": null,
              "dueDate": "2026-07-30",
              "dueTime": "09:30",
              "labels": [
                {
                  "id": "<globalLabel>",
                  "name": "Focus",
                },
              ],
              "listId": "<list>",
              "notes": "Keep it short",
              "organizationSortKey": 2048,
              "plannedDate": "2026-07-28",
              "plannedStartMinutes": null,
              "positionKey": "0000000000000000000000002048000000000000",
              "priority": "high",
              "title": "Draft the brief",
            },
            "createdPlannedMinutes": 15,
            "createdTaskId": "<new:1>",
            "expectedPlannedMinutes": 45,
            "kind": "split-duration",
            "originalPlannedMinutes": 30,
            "schemaVersion": 1,
            "taskId": "<source>",
          },
        ],
      }
    `);
  });

  it("saves a split on this device while offline when the server advertises it", async () => {
    await mount([fixtureSourceTask()], { syncFeatures: advertised });
    await goOffline();

    const outcome = await split(30, 15);
    await settled({ queued: true });

    expect(trace({ outcome, estimates: estimates() })).toMatchInlineSnapshot(`
      {
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<new:1>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "estimates": [
          {
            "id": "<source>",
            "plannedMinutes": 30,
          },
          {
            "id": "<new:1>",
            "plannedMinutes": 15,
          },
        ],
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [
          {
            "affectedTaskIds": [
              "<new:1>",
            ],
            "baseRevision": "2",
            "clientId": "<new:2>",
            "clientSequence": "1",
            "created": {
              "backlogWeekStart": null,
              "dueDate": "2026-07-30",
              "dueTime": "09:30",
              "labels": [
                {
                  "id": "<globalLabel>",
                  "name": "Focus",
                },
              ],
              "listId": "<list>",
              "notes": "Keep it short",
              "organizationSortKey": 2048,
              "plannedDate": "2026-07-28",
              "plannedStartMinutes": null,
              "positionKey": "0000000000000000000000002048000000000000",
              "priority": "high",
              "title": "Draft the brief",
            },
            "createdPlannedMinutes": 15,
            "createdTaskId": "<new:1>",
            "expectedPlannedMinutes": 45,
            "kind": "split-duration",
            "originalPlannedMinutes": 30,
            "schemaVersion": 1,
            "taskId": "<source>",
          },
        ],
        "requests": [],
        "status": "Split Draft the brief into 30 and 15 minutes.",
        "uploaded": [],
      }
    `);
  });

  it("splits through the server route while the server does not advertise it", async () => {
    await mount([fixtureSourceTask()]);
    failOnlineSplit();

    const outcome = await split(30, 15);
    await settled();

    expect(trace({ outcome, estimates: estimates() })).toMatchInlineSnapshot(`
      {
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "estimates": [
          {
            "id": "<source>",
            "plannedMinutes": 45,
          },
        ],
        "notifications": [],
        "outcome": {
          "error": "unavailable",
        },
        "queued": [],
        "requests": [
          {
            "body": {
              "createdPlannedMinutes": 15,
              "createdTaskId": "<new:2>",
              "expectedVersion": 4,
              "idempotencyKey": "<new:1>",
              "originalPlannedMinutes": 30,
            },
            "method": "POST",
            "path": "/api/task-system/tasks/<source>/split-duration",
          },
        ],
        "status": "",
        "uploaded": [],
      }
    `);
  });

  it("splits through the server route while the server does not advertise it and the replica cannot open", async () => {
    await mount([fixtureSourceTask()]);
    failOnlineSplit();
    const initialize = vi
      .spyOn(replica(), "initialize")
      .mockRejectedValue(new Error("The replica could not open."));

    const outcome = await split(30, 15);
    await settled();

    // The split never opens the replica: its check reads the snapshot synchronously.
    expect(initialize).not.toHaveBeenCalled();
    // The POST is sent; its 503 answer, not the replica, is the outcome's error.
    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "error": "unavailable",
        },
        "queued": [],
        "requests": [
          {
            "body": {
              "createdPlannedMinutes": 15,
              "createdTaskId": "<new:2>",
              "expectedVersion": 4,
              "idempotencyKey": "<new:1>",
              "originalPlannedMinutes": 30,
            },
            "method": "POST",
            "path": "/api/task-system/tasks/<source>/split-duration",
          },
        ],
        "status": "",
        "uploaded": [],
      }
    `);
  });

  it("refuses a split offline while the server does not advertise it, changing nothing", async () => {
    await mount([fixtureSourceTask()]);
    await goOffline();

    const outcome = await split(30, 15);
    await settled({ queued: true });

    expect(trace({ outcome, estimates: estimates() })).toMatchInlineSnapshot(`
      {
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "estimates": [
          {
            "id": "<source>",
            "plannedMinutes": 45,
          },
        ],
        "notifications": [],
        "outcome": {
          "error": "Task splitting is unavailable while offline.",
        },
        "queued": [],
        "requests": [],
        "status": "",
        "uploaded": [],
      }
    `);
  });
});

describe("Tasks Group as checklist", () => {
  const advertised = "v1, mutation:group-as-checklist";
  const sameDay = () => [fixtureSourceTask(), fixtureOtherTask({ plannedDate: "2026-07-28" })];

  type Outcome = { result: unknown } | { error: string };

  async function settle(run: () => Promise<unknown>): Promise<Outcome> {
    let outcome: Outcome = { result: undefined };
    await act(async () => {
      try {
        outcome = { result: await run() };
      } catch (error) {
        outcome = { error: error instanceof Error ? error.message : String(error) };
      }
    });
    return outcome;
  }

  /** The source's context menu after Command-clicking both tasks. */
  async function selectBoth() {
    for (const taskId of [fixtureIds.source, fixtureIds.other]) {
      await act(async () => {
        card(taskId).onEdit?.(card(taskId).task, {
          metaKey: true,
          ctrlKey: false,
          shiftKey: false,
          preventDefault() {}
        } as never);
      });
    }
    const title = card(fixtureIds.source).task.title;
    await act(async () => {
      injected.contextMenus.get(title)!.open();
    });
    return injected.contextMenus.get(title)!;
  }

  /** Opens Group as checklist from the selection's context menu and submits a title. */
  async function group(
    title: string,
    menu?: Awaited<ReturnType<typeof selectBoth>>
  ): Promise<Outcome> {
    menu ??= await selectBoth();
    await act(async () => {
      menu.group!.onSelect();
    });
    await until(() => expect(injected.grouping?.open).toBe(true));
    const dialog = injected.grouping!;
    return settle(async () => dialog.onSubmit(title));
  }

  async function goOffline() {
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
  }

  /** What the grouping dialog shows once the command has ended. */
  function dialog() {
    return { open: injected.grouping?.open ?? false, error: injected.grouping?.error ?? null };
  }

  /** Answers the online group route with a failure, so a case shows the route was taken. */
  function failOnlineGroup() {
    route = (method, path) =>
      method === "POST" && path === "/api/task-system/tasks/group-as-checklist-tasks-v3"
        ? errorResponse(503)
        : undefined;
  }

  it("groups on this device while the server advertises it, then uploads the group", async () => {
    await mount(sameDay(), { syncFeatures: advertised, finePointer: true });

    const outcome = await group("Brief prep");
    await settled();

    // After the sync the page reloads, and the fake page lists every task, so the sources show
    // beside their parent. Offline, the list comes from the replica and shows the parent alone.

    expect(trace({ outcome, dialog: dialog() })).toMatchInlineSnapshot(`
      {
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": null,
            "title": "Draft the brief",
          },
          {
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
          {
            "id": "<new:1>",
            "labelIds": [],
            "listId": null,
            "title": "Brief prep",
          },
        ],
        "dialog": {
          "error": null,
          "open": false,
        },
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [],
        "requests": [],
        "status": "Created Brief prep with 2 checklist items.",
        "uploaded": [
          {
            "affectedTaskIds": [
              "<source>",
              "<other>",
            ],
            "baseRevision": null,
            "clientId": "<new:2>",
            "clientSequence": "1",
            "kind": "group-as-checklist",
            "parent": {
              "backlogWeekStart": null,
              "listId": null,
              "organizationSortKey": 0,
              "plannedDate": "2026-07-28",
              "positionKey": "0000000000000000000000001024000000000000",
            },
            "schemaVersion": 1,
            "sources": [
              {
                "backlogWeekStart": null,
                "baseRevision": "2",
                "completed": false,
                "itemId": "<new:3>",
                "listId": "<list>",
                "plannedDate": "2026-07-28",
                "taskId": "<source>",
                "title": "Draft the brief",
              },
              {
                "backlogWeekStart": null,
                "baseRevision": "2",
                "completed": false,
                "itemId": "<new:4>",
                "listId": null,
                "plannedDate": "2026-07-28",
                "taskId": "<other>",
                "title": "Book the venue",
              },
            ],
            "taskId": "<new:1>",
            "title": "Brief prep",
          },
        ],
      }
    `);
  });

  // Offline without the advertisement, the item says why, as Split task does (#862).
  it("says Group as checklist needs a connection only while offline without the advertisement", async () => {
    await mount(sameDay(), { finePointer: true });
    const online = await selectBoth();
    expect(online.group).toMatchObject({ disabled: false, disabledReason: undefined });

    await goOffline();
    const offline = await selectBoth();
    expect(offline.group).toMatchObject({
      disabled: true,
      disabledReason: "Connect to the internet to group these tasks."
    });
  });

  // A checklist task cannot be grouped (ADR 0034), so connecting would not enable it.
  it("keeps Group as checklist plainly disabled offline for a selection with a checklist task", async () => {
    await mount(
      [
        fixtureSourceTask(),
        fixtureOtherTask({
          plannedDate: "2026-07-28",
          parentTaskId: "00000000-0000-4000-8000-000000000999"
        })
      ],
      { finePointer: true }
    );
    await goOffline();
    const menu = await selectBoth();
    expect(menu.group).toMatchObject({ disabled: true, disabledReason: undefined });
  });

  it("groups on this device while offline when the server advertises it", async () => {
    await mount(sameDay(), { syncFeatures: advertised, finePointer: true });
    await goOffline();

    const menu = await selectBoth();
    const groupingDisabled = menu.group?.disabled;
    expect(menu.group?.disabledReason).toBeUndefined();
    const outcome = await group("Brief prep", menu);
    await settled({ queued: true });

    expect(trace({ outcome, dialog: dialog(), groupingDisabled })).toMatchInlineSnapshot(`
      {
        "cards": [
          {
            "id": "<new:1>",
            "labelIds": [],
            "listId": null,
            "title": "Brief prep",
          },
        ],
        "dialog": {
          "error": null,
          "open": false,
        },
        "groupingDisabled": false,
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [
          {
            "affectedTaskIds": [
              "<source>",
              "<other>",
            ],
            "baseRevision": null,
            "clientId": "<new:4>",
            "clientSequence": "1",
            "kind": "group-as-checklist",
            "parent": {
              "backlogWeekStart": null,
              "listId": null,
              "organizationSortKey": 0,
              "plannedDate": "2026-07-28",
              "positionKey": "0000000000000000000000001024000000000000",
            },
            "schemaVersion": 1,
            "sources": [
              {
                "backlogWeekStart": null,
                "baseRevision": "2",
                "completed": false,
                "itemId": "<new:2>",
                "listId": "<list>",
                "plannedDate": "2026-07-28",
                "taskId": "<source>",
                "title": "Draft the brief",
              },
              {
                "backlogWeekStart": null,
                "baseRevision": "2",
                "completed": false,
                "itemId": "<new:3>",
                "listId": null,
                "plannedDate": "2026-07-28",
                "taskId": "<other>",
                "title": "Book the venue",
              },
            ],
            "taskId": "<new:1>",
            "title": "Brief prep",
          },
        ],
        "requests": [],
        "status": "Created Brief prep with 2 checklist items.",
        "uploaded": [],
      }
    `);
  });

  it("shows the rule a source breaks in the dialog and changes nothing", async () => {
    await mount(
      [
        fixtureSourceTask({
          checklistProgress: { completed: 0, total: 1 },
          // A checklist item created before task cards, as the server lists it.
          checklistItems: [
            {
              id: "00000000-0000-4000-8000-0000000000f1",
              taskId: null,
              title: "Outline",
              completed: false,
              version: 1
            }
          ]
        }),
        fixtureOtherTask({ plannedDate: "2026-07-28" })
      ],
      { syncFeatures: advertised, finePointer: true }
    );

    const outcome = await group("Brief prep");
    await settled();

    expect(trace({ outcome, dialog: dialog() })).toMatchInlineSnapshot(`
      {
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "dialog": {
          "error": "A task with checklist items cannot become a checklist task.",
          "open": true,
        },
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [],
        "requests": [],
        "status": "2 tasks selected.",
        "uploaded": [],
      }
    `);
  });

  it("groups through the server route while the server does not advertise it", async () => {
    await mount(sameDay(), { finePointer: true });
    failOnlineGroup();

    const outcome = await group("Brief prep");
    await settled();

    expect(trace({ outcome, dialog: dialog() })).toMatchInlineSnapshot(`
      {
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "dialog": {
          "error": "The tasks could not be grouped. Refresh and try again.",
          "open": true,
        },
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [],
        "requests": [
          {
            "body": {
              "expectedVersions": {
                "00000000-0000-4000-8000-0000000000a1": 4,
                "00000000-0000-4000-8000-0000000000a2": 2,
              },
              "idempotencyKey": "<new:1>",
              "parentTaskId": "<new:2>",
              "sourceTaskIds": [
                "<source>",
                "<other>",
              ],
              "title": "Brief prep",
            },
            "method": "POST",
            "path": "/api/task-system/tasks/group-as-checklist-tasks-v3",
          },
        ],
        "status": "2 tasks selected.",
        "uploaded": [],
      }
    `);
  });

  it("keeps grouping disabled offline while the server does not advertise it", async () => {
    await mount(sameDay(), { finePointer: true });
    await goOffline();

    const groupingDisabled = (await selectBoth()).group?.disabled;
    await settled({ queued: true });

    expect(trace({ groupingDisabled })).toMatchInlineSnapshot(`
      {
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "groupingDisabled": true,
        "notifications": [],
        "queued": [],
        "requests": [],
        "status": "2 tasks selected.",
        "uploaded": [],
      }
    `);
  });
});

describe("Tasks Status picker offline", () => {
  const [todo, doing] = DEFAULT_PLANNER_TASK_STATUSES;
  const globalCatalog = "d0000000-0000-4000-8000-00000000000d";

  type PickerProps = {
    offline?: boolean;
    onSelect: (status: NonNullable<PlannerTask["status"]>) => Promise<void>;
  };

  function picker(taskId: string): PickerProps {
    const control = card(taskId).statusControl as ReactElement<PickerProps> | undefined;
    expect(control, `Status picker of ${taskId}`).toBeTruthy();
    return control!.props;
  }

  async function goOffline() {
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
  }

  /** The inspector's check, which the page passes for the task and its checklist children. */
  function inspectorNeedsConnection(): boolean {
    const inspector = injected.inspector as unknown as {
      task: PlannerTask;
      statusChoiceNeedsConnection?: (task: PlannerTask) => boolean;
    };
    expect(inspector.statusChoiceNeedsConnection).toBeDefined();
    return inspector.statusChoiceNeedsConnection!(inspector.task);
  }

  /** The check the card's checklist controls receive for their checklist tasks. */
  function checklistNeedsConnection(taskId: string): boolean {
    const control = card(taskId).checklistExpandedContent as unknown as
      | {
          props: {
            task: PlannerTask;
            checklistTaskPersistence?: {
              statusChoiceNeedsConnection?: (task: PlannerTask) => boolean;
            };
          };
        }
      | null
      | undefined;
    const check = control?.props.checklistTaskPersistence?.statusChoiceNeedsConnection;
    expect(check, "the checklist controls' Status check").toBeDefined();
    return check!(control!.props.task);
  }

  type StatusMenuProps = { disabled?: boolean; options?: readonly unknown[] };

  function findStatusMenu(node: ReactNode, type: unknown): StatusMenuProps | undefined {
    for (const child of Children.toArray(node)) {
      if (!isValidElement<StatusMenuProps & { children?: ReactNode }>(child)) continue;
      if (child.type === type) return child.props;
      const nested = findStatusMenu(child.props.children, type);
      if (nested) return nested;
    }
    return undefined;
  }

  /** Whether the task's More actions menu, shown on narrow screens, disables its Status entry. */
  function actionsStatusDisabled(taskId: string): boolean {
    const status = findStatusMenu(menu(card(taskId).task.title).children, TaskStatusDropdownMenu);
    expect(status, "the More actions Status entry").toBeDefined();
    return status!.disabled === true;
  }

  /** Whether the task's context menu disables its Status entry. */
  async function contextStatusDisabled(taskId: string): Promise<boolean> {
    const title = card(taskId).task.title;
    await act(async () => {
      injected.contextMenus.get(title)!.open();
    });
    const status = findStatusMenu(injected.contextMenus.get(title)!.content, TaskStatusContextMenu);
    expect(status, "the context menu's Status entry").toBeDefined();
    return status!.disabled === true;
  }

  /**
   * The server starts advertising the Status kinds: the next sync learns the advertisement and
   * the one after it receives the global workflow, as `status-catalog` snapshots arrive.
   */
  async function advertiseStatuses() {
    const answer = server.fetch.getMockImplementation() as typeof fetch;
    let calls = 0;
    server.fetch.mockImplementation(async (input, init) => {
      calls += 1;
      const body = (await (await answer(input, init)).json()) as { cursor: string };
      const snapshot = {
        entityKind: "status-catalog",
        revision: body.cursor,
        entities: [
          {
            entityId: globalCatalog,
            revision: body.cursor,
            entity: {
              id: globalCatalog,
              listId: null,
              inherited: false,
              enabled: true,
              assignByDefault: true,
              version: 1,
              statuses: DEFAULT_PLANNER_TASK_STATUSES,
              createdAt: instant,
              updatedAt: instant
            }
          }
        ],
        next: null
      };
      return new Response(
        JSON.stringify(calls === 2 ? { ...body, entitySnapshots: [snapshot] } : body),
        {
          headers: {
            "content-type": "application/json",
            "x-uredan-sync-features": "v1, entity:status-catalog, mutation:set-status"
          }
        }
      );
    });
    for (let sync = 0; sync < 2; sync += 1) {
      await act(async () => {
        await replica().sync();
      });
    }
    expect(await replica().readProjectedEntities("status-catalog")).toHaveLength(1);
  }

  // A Braindump task showing To do, from the global workflow.
  const seed = () => [
    fixtureSourceTask(),
    fixtureOtherTask({
      listId: null,
      status: todo,
      statusOptions: DEFAULT_PLANNER_TASK_STATUSES,
      checklistProgress: { completed: 0, total: 1 }
    })
  ];

  it("needs a connection offline while the server does not advertise set-status", async () => {
    await mount(seed());
    expect(picker(fixtureIds.other).offline).toBe(false);
    await goOffline();
    await until(() => expect(picker(fixtureIds.other).offline).toBe(true));
    expect(checklistNeedsConnection(fixtureIds.other)).toBe(true);
    expect(actionsStatusDisabled(fixtureIds.other)).toBe(true);
    expect(await contextStatusDisabled(fixtureIds.other)).toBe(true);
  });

  it("stays available offline while set-status is advertised, until the status is unknown", async () => {
    await mount(seed());
    await advertiseStatuses();
    expect(picker(fixtureIds.other).offline).toBe(false);
    await goOffline();
    // The picker stays available offline, and the choice is queued on this device.
    await until(() => expect(picker(fixtureIds.other).offline).toBe(false));
    expect(checklistNeedsConnection(fixtureIds.other)).toBe(false);
    expect(actionsStatusDisabled(fixtureIds.other)).toBe(false);
    expect(await contextStatusDisabled(fixtureIds.other)).toBe(false);
    await act(async () => {
      card(fixtureIds.other).onEdit?.(card(fixtureIds.other).task, {
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        preventDefault() {}
      } as never);
    });
    await until(() => expect(injected.inspector?.task.id).toBe(fixtureIds.other));
    expect(inspectorNeedsConnection()).toBe(false);
    await act(async () => {
      await picker(fixtureIds.other).onSelect(doing!);
    });
    await settled({ queued: true });
    expect(queuedMutations(replica()).map(({ kind }) => kind)).toEqual(["set-status"]);

    // Completing the task offline leaves its status unknown until that syncs, so the details'
    // picker says it needs a connection before a choice is made.
    await act(async () => {
      await card(fixtureIds.other).onToggle?.(card(fixtureIds.other).task, { x: 0, y: 0 });
    });
    await settled({ queued: true });
    expect(queuedMutations(replica()).map(({ kind }) => kind)).toEqual([
      "set-status",
      "set-completion"
    ]);
    await until(() => expect(inspectorNeedsConnection()).toBe(true));
  });

  it("gives a capture its picker from the cached workflow while set-status is advertised", async () => {
    await mount(seed());
    await advertiseStatuses();
    await goOffline();
    await act(async () => {
      injected.quickAddShell!.onActivate(null);
    });
    await until(() => expect(injected.quickAdd).not.toBeNull());
    await act(async () => {
      await submitOutcome(() =>
        Promise.resolve(injected.quickAdd!.onSubmit(quickAddValue(), quickAddKeys, [], null))
      );
    });
    const captured = () =>
      [...injected.cards.values()].find(({ task }) => task.title === "Call the printer");
    await until(() => expect(captured()).toBeDefined());

    // The row has no options until its create syncs; the card's picker gets the global
    // workflow, showing its open default because Braindump assigns by default.
    const control = () =>
      captured()!.statusControl as
        | ReactElement<
            PickerProps & {
              value: PlannerTask["status"] | null;
              options: NonNullable<PlannerTask["statusOptions"]>;
            }
          >
        | undefined;
    await until(() => expect(control()).toBeTruthy());
    expect(control()!.props.options.map(({ id }) => id)).toEqual(
      DEFAULT_PLANNER_TASK_STATUSES.map(({ id }) => id)
    );
    expect(control()!.props.value?.id).toBe(todo!.id);
    expect(control()!.props.offline).toBe(false);

    await act(async () => {
      await control()!.props.onSelect(doing!);
    });
    await settled({ queued: true });
    expect(queuedMutations(replica()).at(-1)?.kind).toBe("set-status");
    await until(() => expect(control()!.props.value?.id).toBe(doing!.id));

    // Its More actions and context menus offer the same workflow. Opening the context menu
    // selects the task, which hides the card's own controls, so it comes last.
    const title = captured()!.task.title;
    expect(findStatusMenu(menu(title).children, TaskStatusDropdownMenu)?.options).toHaveLength(
      DEFAULT_PLANNER_TASK_STATUSES.length
    );
    await act(async () => {
      injected.contextMenus.get(title)!.open();
    });
    expect(
      findStatusMenu(injected.contextMenus.get(title)!.content, TaskStatusContextMenu)?.options
    ).toHaveLength(DEFAULT_PLANNER_TASK_STATUSES.length);
  });

  /** Captures a Braindump task through Quick Add and returns its laid-out card's task ID. */
  async function capture(title: string): Promise<string> {
    await act(async () => {
      injected.quickAddShell!.onActivate(null);
    });
    await until(() => expect(injected.quickAdd).not.toBeNull());
    await act(async () => {
      await submitOutcome(() =>
        Promise.resolve(
          injected.quickAdd!.onSubmit(quickAddValue({ title }), quickAddKeys, [], null)
        )
      );
    });
    // The recorded cards keep earlier entries, so the capture is the one the page lays out.
    const captured = () => {
      const laidOut = new Set(
        [...document.querySelectorAll<HTMLElement>("[data-task-selection-id]")].map(
          (element) => element.dataset.taskSelectionId
        )
      );
      return [...injected.cards.values()].find(
        ({ task }) => task.title === title && laidOut.has(task.id)
      );
    };
    await until(() => expect(captured()).toBeDefined());
    return captured()!.task.id;
  }

  /** Command-clicks each task, then chooses a Status from the first one's context menu. */
  async function chooseForSelection(taskIds: readonly string[], status: PlannerTaskStatus) {
    for (const taskId of taskIds) {
      await act(async () => {
        card(taskId).onEdit?.(card(taskId).task, {
          metaKey: true,
          ctrlKey: false,
          shiftKey: false,
          preventDefault() {}
        } as never);
      });
    }
    const title = card(taskIds[0]!).task.title;
    await act(async () => {
      injected.contextMenus.get(title)!.open();
    });
    const statusMenu = findStatusMenu(
      injected.contextMenus.get(title)!.content,
      TaskStatusContextMenu
    ) as { onSelect: (status: PlannerTaskStatus) => unknown } | undefined;
    expect(statusMenu, "the context menu's Status entry").toBeDefined();
    await act(async () => {
      await statusMenu!.onSelect(status);
    });
    await settled({ queued: true });
  }

  function queuedStatusTaskIds(): string[] {
    return queuedMutations(replica())
      .filter(({ kind }) => kind === "set-status")
      .map((mutation) => (mutation as { taskId: string }).taskId)
      .sort();
  }

  it("chooses a Status for a selection of captures, queuing it for each", async () => {
    await mount(seed(), { finePointer: true });
    await advertiseStatuses();
    await goOffline();
    const first = await capture("Call the printer");
    const second = await capture("Book the venue");
    await chooseForSelection([first, second], doing!);
    expect(queuedStatusTaskIds()).toEqual([first, second].sort());
  });

  it("chooses a Status for a capture and a synced task together", async () => {
    await mount(seed(), { finePointer: true });
    await advertiseStatuses();
    await goOffline();
    const captured = await capture("Call the printer");
    await chooseForSelection([fixtureIds.other, captured], doing!);
    expect(queuedStatusTaskIds()).toEqual([fixtureIds.other, captured].sort());
  });

  it("changes nothing when one selected task cannot take the Status", async () => {
    // The source task's List has Statuses off, so it has no Status to take.
    await mount(seed(), { finePointer: true });
    await advertiseStatuses();
    await goOffline();
    const captured = await capture("Call the printer");
    await chooseForSelection([fixtureIds.other, captured, fixtureIds.source], doing!);
    expect(queuedStatusTaskIds()).toEqual([]);
    // The page's error line, with its Try again action.
    expect(alerts().join(" ")).toContain(
      "That status is not available for every selected task, so nothing was changed."
    );
  });

  describe("recurring tasks in a selection", () => {
    // This harness lays out no completed task to select, so reopening one is covered on the
    // Planner and by the `selectionStatusChanges` cases.
    it("refuses a Complete status with an open recurring task, changing nothing", async () => {
      const complete = DEFAULT_PLANNER_TASK_STATUSES.find(
        ({ category }) => category === "complete"
      );
      const workflow = { listId: null, status: todo, statusOptions: DEFAULT_PLANNER_TASK_STATUSES };
      await mount(
        [
          fixtureSourceTask({ ...workflow, recurrenceStatus: "active" }),
          fixtureOtherTask(workflow)
        ],
        { finePointer: true }
      );
      await advertiseStatuses();
      await goOffline();
      const captured = await capture("Call the printer");
      await chooseForSelection([fixtureIds.other, captured, fixtureIds.source], complete!);
      expect(queuedStatusTaskIds()).toEqual([]);
      expect(alerts().join(" ")).toContain(
        "Recurring tasks are completed with their Complete action, so nothing was changed."
      );
    });
  });
});

describe("Tasks status while the server advertises set-status", () => {
  type Outcome = { result: unknown } | { error: string };
  const [created, , doing] = DEFAULT_PLANNER_TASK_STATUSES;

  async function settle(run: () => Promise<unknown>): Promise<Outcome> {
    let outcome: Outcome = { result: undefined };
    await act(async () => {
      try {
        outcome = { result: await run() };
      } catch (error) {
        outcome = { error: error instanceof Error ? error.message : String(error) };
      }
    });
    return outcome;
  }

  /**
   * Mounts the source task showing New with a server that advertises Status choices, then syncs
   * once more: the first answer carried the advertisement, this one the workflows. Then opens the
   * task's details and goes offline.
   */
  async function mountAdvertisedOffline() {
    await mount(
      [fixtureSourceTask({ status: created, statusOptions: DEFAULT_PLANNER_TASK_STATUSES })],
      { initialCompletion: "any", syncFeatures: fixtureStatusFeatures }
    );
    server.entitySnapshots = fixtureStatusCatalogSnapshots(DEFAULT_PLANNER_TASK_STATUSES);
    await act(async () => {
      await replica().sync();
    });
    expect(await replica().readProjectedEntities("status-catalog")).toHaveLength(2);
    await act(async () => {
      card(fixtureIds.source).onEdit?.(card(fixtureIds.source).task, {
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        preventDefault() {}
      } as never);
    });
    await until(() => expect(injected.inspector?.task.id).toBe(fixtureIds.source));
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
  }

  function chooseDoing() {
    return settle(() => injected.inspector!.onSetStatus(injected.inspector!.task, doing!));
  }

  function queuedKinds(): string[] {
    return replica()
      .getSnapshot()
      .queuedChanges.map(({ mutation }) => mutation.kind);
  }

  it("queues a status choice offline for an open task", async () => {
    await mountAdvertisedOffline();

    const status = await chooseDoing();
    await settled({ queued: true });

    expect({ status, queued: queuedKinds() }).toEqual({
      status: { result: undefined },
      queued: ["set-status"]
    });
  });

  it("needs a connection to choose a status after completing the task offline", async () => {
    await mountAdvertisedOffline();
    await act(async () => {
      await card(fixtureIds.source).onToggle?.(card(fixtureIds.source).task, { x: 0, y: 0 });
    });
    await settled({ queued: true });

    // The queued completion leaves the status the server shows unknown until it syncs.
    const status = await chooseDoing();
    await settled({ queued: true });

    expect({ status, queued: queuedKinds() }).toEqual({
      status: { error: "Connect to the internet to change status." },
      queued: ["set-completion"]
    });
  });
});

describe("Tasks command failures stay visible", () => {
  type Outcome = { result: unknown } | { error: string };

  async function settle(run: () => Promise<unknown>): Promise<Outcome> {
    let outcome: Outcome = { result: undefined };
    await act(async () => {
      try {
        outcome = { result: await run() };
      } catch (error) {
        outcome = { error: error instanceof Error ? error.message : String(error) };
      }
    });
    return outcome;
  }

  /** How many times the page has listed its tasks from the server. */
  function taskReloads(): number {
    return requests.filter(
      ({ method, path }) => method === "GET" && path === "/api/task-system/tasks"
    ).length;
  }

  /** The page's command failure, above the results, and whether the results still show. */
  function failureLine() {
    return {
      commandError:
        container.querySelector('[data-slot="task-library-command-error"]')?.textContent ?? null,
      results: injected.cards.size
    };
  }

  async function toggle(taskId: string) {
    await act(async () => {
      await card(taskId).onToggle?.(card(taskId).task, { x: 0, y: 0 });
    });
  }

  /** Fails the next completion on this device, as a full storage does. */
  async function failedCompletion() {
    await mount([fixtureSourceTask(), fixtureOtherTask()], { initialCompletion: "any" });
    vi.spyOn(replica(), "write").mockRejectedValueOnce(new Error("QuotaExceededError"));
    const reloads = taskReloads();
    await toggle(fixtureIds.source);
    await settled();
    return reloads;
  }

  it("keeps a bulk label failure above the tasks after the reload answers", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask()], { finePointer: true });
    for (const taskId of [fixtureIds.source, fixtureIds.other]) {
      await act(async () => {
        card(taskId).onEdit?.(card(taskId).task, {
          metaKey: true,
          ctrlKey: false,
          shiftKey: false,
          preventDefault() {}
        } as never);
      });
    }
    vi.spyOn(replica(), "write").mockRejectedValue(new Error("QuotaExceededError"));
    const addLabel = injected.selects.get("Add label to selected tasks");
    expect(addLabel, "toolbar label select").toBeDefined();
    const reloads = taskReloads();

    const outcome = await settle(async () => addLabel!(fixtureIds.otherGlobalLabel));
    await settled();

    expect(taskReloads()).toBeGreaterThan(reloads);
    expect(trace({ outcome, failure: failureLine() })).toMatchInlineSnapshot(`
      {
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "failure": {
          "commandError": "QuotaExceededError Some server changes may have completed; refreshing authoritative task labels.",
          "results": 2,
        },
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [],
        "requests": [],
        "status": "2 tasks selected.",
        "uploaded": [],
      }
    `);
  });

  it("keeps a completion failure above the tasks after the reload answers", async () => {
    const reloads = await failedCompletion();

    expect(taskReloads()).toBeGreaterThan(reloads);
    expect(failureLine()).toEqual({ commandError: "QuotaExceededError", results: 2 });
  });

  it("clears the failure when the next command succeeds", async () => {
    await failedCompletion();

    await toggle(fixtureIds.source);
    await settled();

    expect(failureLine()).toEqual({ commandError: null, results: 2 });
    expect(
      replica()
        .getSnapshot()
        .tasks.find(({ id }) => id === fixtureIds.source)
    ).toMatchObject({ completed: true });
  });

  it("clears the failure when the view changes", async () => {
    await failedCompletion();
    const navigation = container.querySelector('[data-slot="task-library-navigation"]')!;
    const views = [...navigation.querySelectorAll("button")];
    const important = views.find((button) => button.textContent?.startsWith("Important"));
    expect(
      important,
      `Important in ${views.map((button) => button.textContent).join(" | ")}`
    ).toBeDefined();

    await act(async () => {
      important!.click();
    });
    await settled();

    expect(failureLine().commandError).toBeNull();
  });

  it("clears the failure when a search changes the results", async () => {
    await failedCompletion();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Filters"]')!.click();
    });
    // Opening the filters changes nothing yet, so the message stays.
    expect(failureLine().commandError).toBe("QuotaExceededError");
    const search = container.querySelector<HTMLInputElement>('input[placeholder^="Search tasks"]');
    expect(search, "search field").not.toBeNull();

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        search,
        "brief"
      );
      search!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      search!.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settled();

    expect(failureLine().commandError).toBeNull();
  });

  type ServedList = { id: string; name: string; version: number };

  /**
   * Serves the active List catalog from `served`, which starts as the fixture catalog and takes a
   * List edit as the server does: renamed in place, so it keeps the server's order.
   */
  function serveLists() {
    const tracked = globalThis.fetch;
    const state = { served: null as ServedList[] | null };
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "https://app.uredan.test");
      const method = init?.method ?? "GET";
      if (
        url.pathname === "/api/task-system/lists" &&
        url.searchParams.get("archived") !== "true"
      ) {
        state.served ??= ((await catalogResponse(url)!.json()) as { lists: ServedList[] }).lists;
        requests.push({ method, path: url.pathname, body: undefined });
        return jsonResponse({ lists: state.served });
      }
      const edit = /^\/api\/task-system\/lists\/([^/]+)$/.exec(url.pathname);
      if (method === "PATCH" && edit && state.served) {
        const update = parseRequestBody(init) as { name: string };
        state.served = state.served.map((list) =>
          list.id === edit[1] ? { ...list, name: update.name, version: list.version + 1 } : list
        );
        return jsonResponse({ list: state.served.find(({ id }) => id === edit[1]) });
      }
      return tracked(input, init);
    });
    return {
      rename(listId: string, name: string) {
        state.served = state.served!.map((list) =>
          list.id === listId ? { ...list, name, version: list.version + 1 } : list
        );
      }
    };
  }

  /** The Lists the navigation names. */
  function navigationNames(): string[] {
    const navigation = container.querySelector('[data-slot="task-library-navigation"]')!;
    return [...navigation.querySelectorAll("button")].map((button) => button.textContent ?? "");
  }

  async function openView(name: string) {
    const navigation = container.querySelector('[data-slot="task-library-navigation"]')!;
    const view = [...navigation.querySelectorAll("button")].find((button) =>
      button.textContent?.startsWith(name)
    );
    expect(view, `${name} in ${navigationNames().join(" | ")}`).toBeDefined();
    await act(async () => {
      view!.click();
    });
    await settled();
  }

  /** A full device storage fails the next completion. */
  async function failNextCompletion(taskId: string) {
    vi.spyOn(replica(), "write").mockRejectedValueOnce(new Error("QuotaExceededError"));
    await toggle(taskId);
    await settled();
  }

  // The reload a failure starts also refreshes the List catalog. A catalog that differs from this
  // device's copy is not a different view, so the message stays.
  it("keeps a completion failure when the reload brings a List renamed elsewhere", async () => {
    const lists = serveLists();
    await mount([fixtureSourceTask(), fixtureOtherTask()], { initialCompletion: "any" });
    lists.rename(fixtureIds.list, "Client work");

    await failNextCompletion(fixtureIds.source);

    expect(navigationNames().some((name) => name.startsWith("Client work"))).toBe(true);
    expect(failureLine()).toEqual({ commandError: "QuotaExceededError", results: 2 });
  });

  // A List edit on this device moves the List to the end of the local copy; the reload restores
  // the server's order.
  it("keeps a completion failure after a List is renamed on this device", async () => {
    serveLists();
    await mount([fixtureSourceTask(), fixtureOtherTask()], { initialCompletion: "any" });
    await openView("Work");
    await act(async () => {
      const trigger = container.querySelector<HTMLElement>(
        '[aria-label="More task view actions"]'
      )!;
      trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      trigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      trigger.click();
    });
    const editList = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
      item.textContent?.includes("Edit List")
    );
    expect(editList, "Edit List").toBeDefined();
    await act(async () => {
      editList!.click();
    });
    const form = document.querySelector<HTMLFormElement>('form[aria-label="Edit Work"]');
    expect(form, "Edit List form").not.toBeNull();
    const name = form!.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        name,
        "Client work"
      );
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settled();
    expect(navigationNames().map((entry) => entry.replace(/\d+$/, ""))).toEqual(
      expect.arrayContaining(["Home", "Client work"])
    );
    const { results } = failureLine();

    await failNextCompletion(fixtureIds.source);

    expect(failureLine()).toEqual({ commandError: "QuotaExceededError", results });
  });

  it("announces the same failure again when it repeats", async () => {
    await failedCompletion();
    const first = container.querySelector('[data-slot="task-library-command-error"]');

    await failNextCompletion(fixtureIds.source);

    const second = container.querySelector('[data-slot="task-library-command-error"]');
    expect(second?.textContent).toBe("QuotaExceededError");
    expect(second?.getAttribute("role")).toBe("alert");
    // A new alert element is announced; the earlier one is gone.
    expect(second).not.toBe(first);
    expect(first?.isConnected).toBe(false);
  });

  it("replaces Archived with Try again when its catalog fails with none saved", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask()], { initialCompletion: "any" });
    // No catalog saved on this device, and the catalog refresh fails.
    vi.spyOn(replica(), "loadTaskMetadataCatalog").mockResolvedValue(null);
    const tracked = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "https://app.uredan.test");
      if (/^\/api\/task-system\/(lists|labels)(\/|$)/.test(url.pathname)) {
        return errorResponse(503);
      }
      return tracked(input, init);
    });

    await openView("Archived");

    const retry = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Try again"
    );
    expect({
      commandError: failureLine().commandError,
      retry: retry !== undefined,
      emptyState: container.textContent?.includes("No archived items") ?? false
    }).toEqual({ commandError: null, retry: true, emptyState: false });
  });
});

describe("Tasks bulk completion failures", () => {
  /** Selects the tasks, then presses E on the first, as a keyboard user completes a selection. */
  async function toggleSelection(taskIds: string[]) {
    for (const taskId of taskIds) {
      await act(async () => {
        card(taskId).onEdit?.(card(taskId).task, {
          metaKey: true,
          ctrlKey: false,
          shiftKey: false,
          preventDefault() {}
        } as never);
      });
    }
    const trigger = container.querySelector<HTMLElement>(
      `[data-task-selection-id="${taskIds[0]}"]`
    );
    expect(trigger, "the task's menu trigger").not.toBeNull();
    // This file's ContextMenuTrigger keeps the rendered element but not the real one's data-slot.
    trigger!.setAttribute("data-slot", "context-menu-trigger");
    await act(async () => {
      trigger!.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true }));
    });
    await settled();
  }

  /** Each command failure the page mounts, as assistive technology announces it. */
  function watchFailures() {
    const selector = '[data-slot="task-library-command-error"]';
    const mounted: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          for (const alert of [
            ...(node.matches(selector) ? [node] : []),
            ...node.querySelectorAll(selector)
          ]) {
            mounted.push(alert.textContent ?? "");
          }
        }
      }
    });
    observer.observe(container, { childList: true, subtree: true });
    return {
      stop() {
        observer.disconnect();
        return mounted;
      }
    };
  }

  function completedTaskIds(): string[] {
    return replica()
      .getSnapshot()
      .tasks.filter(({ completed }) => completed)
      .map(({ id }) => id);
  }

  it("reports a failure across the selection once", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask()], {
      finePointer: true,
      initialCompletion: "any"
    });
    vi.spyOn(replica(), "write").mockRejectedValue(new Error("QuotaExceededError"));
    const failures = watchFailures();

    await toggleSelection([fixtureIds.source, fixtureIds.other]);

    expect({ announced: failures.stop(), completed: completedTaskIds() }).toEqual({
      announced: ["2 of 2 tasks could not be marked complete: QuotaExceededError"],
      completed: []
    });
  });

  it("keeps an earlier failure when a later task in the selection is saved", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask()], {
      finePointer: true,
      initialCompletion: "any"
    });
    vi.spyOn(replica(), "write").mockRejectedValueOnce(new Error("QuotaExceededError"));
    const failures = watchFailures();

    await toggleSelection([fixtureIds.source, fixtureIds.other]);

    expect({
      announced: failures.stop(),
      shown: container.querySelector('[data-slot="task-library-command-error"]')?.textContent,
      completed: completedTaskIds().length
    }).toEqual({
      announced: ["1 of 2 tasks could not be marked complete: QuotaExceededError"],
      shown: "1 of 2 tasks could not be marked complete: QuotaExceededError",
      completed: 1
    });
  });
});

describe("Tasks List labels while the server advertises set-list-labels", () => {
  type Outcome = { result: unknown } | { error: string };

  async function settle(run: () => Promise<unknown>): Promise<Outcome> {
    let outcome: Outcome = { result: undefined };
    await act(async () => {
      try {
        outcome = { result: await run() };
      } catch (error) {
        outcome = { error: error instanceof Error ? error.message : String(error) };
      }
    });
    return outcome;
  }

  /**
   * Mounts the source task with a server that advertises `features`. With the label cache, syncs
   * once more: the first answer carried the advertisement, this one the labels. A PUT to the
   * List-label route, which no case here expects while the change can be queued, is answered as
   * the server would.
   */
  async function mountAdvertised(features: string, options: { finePointer?: boolean } = {}) {
    await mount([fixtureSourceTask()], { syncFeatures: features, ...options });
    if (features === fixtureListLabelFeatures) {
      server.entitySnapshots = fixtureLabelSnapshots();
      await act(async () => {
        await replica().sync();
      });
      expect(await replica().readProjectedEntities("label")).toHaveLength(3);
    } else {
      expect(await replica().readProjectedEntities("label")).toBeNull();
    }
    route = (method, path, body) => assignListLabelsResponse(server, method, path, body);
    requests.length = 0;
    server.uploads.length = 0;
  }

  async function goOffline() {
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
  }

  /** Adds the List label Client through the task card's label control. */
  function toggleClient() {
    const control = card(fixtureIds.source).labelControl as ReactElement<{
      onToggle: (option: { id: string }, selected: boolean) => Promise<void>;
    }>;
    expect(control, "label control of the source task").toBeDefined();
    return settle(() => control.props.onToggle({ id: fixtureIds.listLabel }, true));
  }

  it("queues a List label from the card and syncs it, without the online PUT", async () => {
    await mountAdvertised(fixtureListLabelFeatures);

    const outcome = await toggleClient();
    await settled();

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
              "<listLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [],
        "requests": [],
        "status": "Applied Client to Draft the brief.",
        "uploaded": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "kind": "set-list-labels",
            "labels": [
              {
                "id": "<listLabel>",
                "name": "Client",
              },
            ],
            "listId": "<list>",
            "previousLabelIds": [],
            "schemaVersion": 1,
            "taskId": "<source>",
          },
        ],
      }
    `);
  });

  it("queues a List label from the card offline", async () => {
    await mountAdvertised(fixtureListLabelFeatures);
    await goOffline();

    const outcome = await toggleClient();
    await settled({ queued: true });

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
              "<listLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "kind": "set-list-labels",
            "labels": [
              {
                "id": "<listLabel>",
                "name": "Client",
              },
            ],
            "listId": "<list>",
            "previousLabelIds": [],
            "schemaVersion": 1,
            "taskId": "<source>",
          },
        ],
        "requests": [],
        "status": "Applied Client to Draft the brief.",
        "uploaded": [],
      }
    `);
  });

  it("queues the details label editor's List labels offline", async () => {
    await mountAdvertised(fixtureListLabelFeatures);
    await act(async () => {
      // A plain click, without a selection modifier.
      card(fixtureIds.source).onEdit?.(card(fixtureIds.source).task, {
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        preventDefault() {}
      } as never);
    });
    await until(() => expect(injected.inspector?.task.id).toBe(fixtureIds.source));
    await goOffline();
    const labels = [fixtureGlobalLabels[0]!, fixtureListLabels[0]!] as TaskLabelOption[];

    const outcome = await settle(async () => {
      const saved = await injected.inspector!.onSetLabels!(injected.inspector!.task, labels);
      return { labelIds: saved.labelIds, labels: saved.labels };
    });
    await settled({ queued: true });

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
              "<listLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "result": {
            "labelIds": [
              "<globalLabel>",
              "<listLabel>",
            ],
            "labels": [
              "Focus",
              "Client",
            ],
          },
        },
        "queued": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "kind": "set-list-labels",
            "labels": [
              {
                "id": "<listLabel>",
                "name": "Client",
              },
            ],
            "listId": "<list>",
            "previousLabelIds": [],
            "schemaVersion": 1,
            "taskId": "<source>",
          },
        ],
        "requests": [],
        "status": "",
        "uploaded": [],
      }
    `);
  });

  it("keeps the online PUT while the kind is advertised but the labels are not cached", async () => {
    await mountAdvertised(fixtureListLabelKindOnly);

    const outcome = await toggleClient();
    await settled();

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
              "<listLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [],
        "requests": [
          {
            "body": {
              "expectedTaskVersion": 4,
              "idempotencyKey": "<new:1>",
              "labelIds": [
                "<listLabel>",
              ],
              "listId": "<list>",
            },
            "method": "PUT",
            "path": "/api/task-system/tasks/<source>/list-labels",
          },
        ],
        "status": "Applied Client to Draft the brief.",
        "uploaded": [],
      }
    `);
  });

  it("needs a connection offline while the labels are not cached", async () => {
    await mountAdvertised(fixtureListLabelKindOnly);
    await goOffline();

    const outcome = await toggleClient();
    await settled({ queued: true });

    expect(trace({ outcome, alerts: alerts() })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "outcome": {
          "error": "Connect to the internet to change List labels.",
        },
        "queued": [],
        "requests": [],
        "status": "",
        "uploaded": [],
      }
    `);
  });
  /**
   * The Labels pickers disable the List's labels only while `assignTaskListLabels` would need a
   * connection (`listLabelsNeedConnection`): the card's, and the details label editor's, which
   * takes the page's check.
   */
  function cardListLabelsOffline() {
    const control = card(fixtureIds.source).labelControl as ReactElement<{
      listLabelsOffline?: boolean;
    }>;
    expect(control, "label control of the source task").toBeDefined();
    return control.props.listLabelsOffline;
  }

  async function openDetails() {
    await act(async () => {
      // A plain click, without a selection modifier.
      card(fixtureIds.source).onEdit?.(card(fixtureIds.source).task, {
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        preventDefault() {}
      } as never);
    });
    await until(() => expect(injected.inspector?.task.id).toBe(fixtureIds.source));
  }

  function listLabelsOffline() {
    const inspector = injected.inspector as unknown as {
      task: PlannerTask;
      listLabelsNeedConnection?: (task: PlannerTask) => boolean;
    };
    expect(inspector.listLabelsNeedConnection, "the details' check").toBeDefined();
    return {
      card: cardListLabelsOffline(),
      details: inspector.listLabelsNeedConnection!(inspector.task),
      actions: actionsListLabelOffline()
    };
  }

  /** The List label Client in a menu, found by its text. */
  function menuItem(
    node: ReactNode,
    type: unknown
  ): ReactElement<{ disabled?: boolean }> | undefined {
    for (const child of Children.toArray(node)) {
      if (!isValidElement<{ children?: ReactNode }>(child)) continue;
      if (child.type === type && child.props.children === "Client") {
        return child as ReactElement<{ disabled?: boolean }>;
      }
      const nested = menuItem(child.props.children, type);
      if (nested) return nested;
    }
    return undefined;
  }

  /** Whether the task's context menu, which runs the command for each selected task, does. */
  async function contextMenuListLabelOffline(): Promise<boolean> {
    const title = card(fixtureIds.source).task.title;
    await act(async () => {
      injected.contextMenus.get(title)!.open();
    });
    const item = menuItem(injected.contextMenus.get(title)!.content, ContextMenuCheckboxItem);
    expect(item, "Client in the context menu").toBeDefined();
    return item!.props.disabled === true;
  }

  /** Whether More actions, the narrow layout's menu, does. */
  function actionsListLabelOffline(): boolean {
    const item = menuItem(
      menu(card(fixtureIds.source).task.title).children,
      DropdownMenuCheckboxItem
    );
    expect(item, "Client in More actions").toBeDefined();
    return item!.props.disabled === true;
  }

  it("keeps the List's labels available offline once the labels are cached", async () => {
    await mountAdvertised(fixtureListLabelFeatures);
    await settled();
    await openDetails();
    expect(listLabelsOffline()).toEqual({ card: false, details: false, actions: false });
    await goOffline();
    await settled({ queued: true });
    expect(listLabelsOffline()).toEqual({ card: false, details: false, actions: false });
  });

  it("disables the List's labels offline while the labels are not cached", async () => {
    await mountAdvertised(fixtureListLabelKindOnly);
    await settled();
    await openDetails();
    expect(listLabelsOffline()).toEqual({ card: false, details: false, actions: false });
    await goOffline();
    await settled({ queued: true });
    expect(listLabelsOffline()).toEqual({ card: true, details: true, actions: true });
  });

  it("disables the List's labels offline before set-list-labels is advertised, as before", async () => {
    await mount([fixtureSourceTask()]);
    await settled();
    await openDetails();
    expect(listLabelsOffline()).toEqual({ card: false, details: false, actions: false });
    await goOffline();
    await settled({ queued: true });
    expect(listLabelsOffline()).toEqual({ card: true, details: true, actions: true });
  });

  it("keeps the context menu's List labels available offline once the labels are cached", async () => {
    await mountAdvertised(fixtureListLabelFeatures, { finePointer: true });
    await settled();
    expect(await contextMenuListLabelOffline()).toBe(false);
    await goOffline();
    await settled({ queued: true });
    expect(await contextMenuListLabelOffline()).toBe(false);
  });

  it("disables the context menu's List labels offline while the labels are not cached", async () => {
    await mountAdvertised(fixtureListLabelKindOnly, { finePointer: true });
    await settled();
    expect(await contextMenuListLabelOffline()).toBe(false);
    await goOffline();
    await settled({ queued: true });
    expect(await contextMenuListLabelOffline()).toBe(true);
  });

  it("disables the context menu's List labels offline before set-list-labels is advertised, as before", async () => {
    await mount([fixtureSourceTask()], { finePointer: true });
    await settled();
    expect(await contextMenuListLabelOffline()).toBe(false);
    await goOffline();
    await settled({ queued: true });
    expect(await contextMenuListLabelOffline()).toBe(true);
  });
});

describe("Tasks Quick Add when the List's version is unknown", () => {
  // The protocol cannot assign a List without its version, so the capture leaves the List out,
  // and the List labels, which need it, go with it. The follow-up names both, and its Retry
  // applies the List and then the List labels to the same task, never dropping the labels. Retry
  // reads the version again: the newer of this page's Lists, as they are then, and the replica's
  // catalog, which another page or tab may have refreshed.
  const listLabelRequests = () =>
    requests.filter(({ method, path }) => method === "PUT" && path.endsWith("/list-labels"));
  const uploadedKinds = () => server.uploads.map(({ kind }) => kind);

  /** Runs a case while the server's Lists answer without the fixture List's version. */
  async function withoutListVersion(run: () => Promise<void>) {
    const list = fixtureLists[0] as { version?: number };
    const version = list.version;
    delete list.version;
    try {
      await run();
    } finally {
      list.version = version;
    }
  }

  /** Opens the List's view, which reloads the Lists and writes them to the replica's catalog. */
  async function openWorkView() {
    const navigation = container.querySelector('[data-slot="task-library-navigation"]')!;
    const view = [...navigation.querySelectorAll("button")].find((button) =>
      button.textContent?.startsWith("Work")
    );
    expect(view, "Work in the navigation").toBeDefined();
    await act(async () => {
      view!.click();
    });
    await settled();
  }

  /**
   * Renames the open List on this page. The server answers with `version`, which the page shows;
   * the replica's catalog keeps what it had, since only a Lists reload writes it.
   */
  async function renameWorkList(version: number) {
    route = (method, path) =>
      method === "PATCH" && path === `/api/task-system/lists/${fixtureIds.list}`
        ? jsonResponse({ list: { ...fixtureLists[0], name: "Client work", version } })
        : undefined;
    await act(async () => {
      const trigger = container.querySelector<HTMLElement>(
        '[aria-label="More task view actions"]'
      )!;
      trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      trigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      trigger.click();
    });
    const editList = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
      item.textContent?.includes("Edit List")
    );
    expect(editList, "Edit List").toBeDefined();
    await act(async () => {
      editList!.click();
    });
    const form = document.querySelector<HTMLFormElement>('form[aria-label="Edit Work"]');
    expect(form, "Edit List form").not.toBeNull();
    const name = form!.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        name,
        "Client work"
      );
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settled();
    expect(
      requests.filter(({ method, path }) => method === "PATCH" && path.includes("/lists/"))
    ).toHaveLength(1);
  }

  /** Another page or tab writes the List's version to the replica's catalog. */
  async function refreshCatalog(version: number) {
    await act(async () => {
      await replica().updateTaskMetadataCatalog({
        lists: [{ id: fixtureIds.list, name: "Work", icon: "briefcase", colorToken: null, version }]
      });
    });
  }

  /** Captures a task in the List while nothing on this device knows its version. */
  async function captureWithoutListVersion() {
    requests.length = 0;
    server.uploads.length = 0;
    await act(async () => {
      injected.quickAddShell!.onActivate(null);
    });
    await until(() => expect(injected.quickAdd).not.toBeNull());
    let followUp: { message: string; retry: () => Promise<void> } | undefined;
    await act(async () => {
      const result = await Promise.resolve(
        injected.quickAdd!.onSubmit(
          quickAddValue({ listId: fixtureIds.list, labelIds: [] }),
          quickAddKeys,
          [],
          null
        )
      );
      followUp = result ? result.followUp : undefined;
    });
    await settled();
    expect(followUp?.message).toBe(
      "Call the printer was created, but its List still needs to be applied."
    );
    expect(uploadedKinds()).toEqual(["create"]);
    return followUp!;
  }

  async function retryAssigns(followUp: { retry: () => Promise<void> }, version: number) {
    await act(async () => {
      await followUp.retry();
    });
    await settled();
    expect(uploadedKinds()).toEqual(["create", "assign-list"]);
    expect(server.uploads.at(-1)).toMatchObject({
      kind: "assign-list",
      listId: fixtureIds.list,
      expectedListVersion: version
    });
  }

  it("Retry uses the version a List edit on this page returned over an older catalog", async () => {
    await withoutListVersion(async () => {
      await mount([fixtureSourceTask()]);
      await openWorkView();
      const followUp = await captureWithoutListVersion();

      await refreshCatalog(3);
      await renameWorkList(4);

      await retryAssigns(followUp, 4);
    });
  });

  it("Retry uses a newer version from the catalog over a List edit on this page", async () => {
    await withoutListVersion(async () => {
      await mount([fixtureSourceTask()]);
      await openWorkView();
      const followUp = await captureWithoutListVersion();

      await renameWorkList(4);
      await refreshCatalog(5);

      await retryAssigns(followUp, 5);
    });
  });

  it("names the List labels with the List, and Retry applies the List, then the List labels", async () => {
    const list = fixtureLists[0] as { version?: number };
    const version = list.version;
    delete list.version;
    try {
      await mount([fixtureSourceTask()]);
      route = (method, path) => listLabelsResponse(server, method, path);
      requests.length = 0;
      server.uploads.length = 0;

      await act(async () => {
        injected.quickAddShell!.onActivate(null);
      });
      await until(() => expect(injected.quickAdd).not.toBeNull());
      let followUp: { message: string; retry: () => Promise<void> } | undefined;
      await act(async () => {
        const result = await Promise.resolve(
          injected.quickAdd!.onSubmit(
            quickAddValue({
              listId: fixtureIds.list,
              labelIds: [fixtureIds.globalLabel, fixtureIds.listLabel]
            }),
            quickAddKeys,
            [],
            null
          )
        );
        followUp = result ? result.followUp : undefined;
      });
      await settled();

      expect(followUp?.message).toBe(
        "Call the printer was created, but its List and List labels still need to be applied."
      );
      expect(uploadedKinds()).toEqual(["create", "set-labels"]);
      expect(listLabelRequests()).toEqual([]);

      // The catalog learns the List's version, and Retry finishes the same task.
      list.version = version;
      await act(async () => {
        await replica().updateTaskMetadataCatalog({
          lists: [
            { id: fixtureIds.list, name: "Work", icon: "briefcase", colorToken: null, version: 3 }
          ]
        });
      });
      await act(async () => {
        await followUp!.retry();
      });
      await settled();

      expect(uploadedKinds()).toEqual(["create", "set-labels", "assign-list"]);
      expect(listLabelRequests()).toHaveLength(1);
      expect(listLabelRequests()[0]!.body).toMatchObject({
        listId: fixtureIds.list,
        labelIds: [fixtureIds.listLabel]
      });
    } finally {
      list.version = version;
    }
  });
});

describe("Tasks Quick Add and Duplicate with List labels while the server advertises set-list-labels", () => {
  // Track C, C4 (ADR 0026, 2026-11-08 amendment): a capture queues its List labels with its
  // create while it can, and otherwise keeps the request after the create.
  const listLabelValue = () =>
    quickAddValue({
      listId: fixtureIds.list,
      labelIds: [fixtureIds.globalLabel, fixtureIds.listLabel]
    });

  async function mountAdvertised(
    features: string,
    labelSnapshots = fixtureLabelSnapshots(),
    source = fixtureSourceTask()
  ) {
    await mount([source], { syncFeatures: features });
    if (features === fixtureListLabelFeatures) {
      server.entitySnapshots = labelSnapshots;
      await act(async () => {
        await replica().sync();
      });
      expect(await replica().readProjectedEntities("label")).toHaveLength(3);
    }
    route = (method, path) => listLabelsResponse(server, method, path);
    requests.length = 0;
    server.uploads.length = 0;
  }

  async function quickAdd(value: QuickAddValue) {
    await act(async () => {
      injected.quickAddShell!.onActivate(null);
    });
    await until(() => expect(injected.quickAdd).not.toBeNull());
    let outcome: Awaited<ReturnType<typeof submitOutcome>> | undefined;
    await act(async () => {
      outcome = await submitOutcome(() =>
        Promise.resolve(injected.quickAdd!.onSubmit(value, quickAddKeys, [], null))
      );
    });
    return outcome!;
  }

  const uploadedKinds = () => server.uploads.map(({ kind }) => kind);
  const visibleTasks = () => visibleCards().map((id) => card(id).task as unknown as PlannerTask);
  const listLabelRequests = () =>
    requests.filter(({ method, path }) => method === "PUT" && path.endsWith("/list-labels"));

  it("queues the List label with the create, and the server receives it after the List", async () => {
    await mountAdvertised(fixtureListLabelFeatures);

    const outcome = await quickAdd(listLabelValue());
    await settled();

    expect(outcome).toEqual({ result: "created" });
    expect(listLabelRequests()).toEqual([]);
    expect(uploadedKinds()).toEqual(["create", "assign-list", "set-labels", "set-list-labels"]);
    expect(server.uploads.at(-1)).toMatchObject({
      kind: "set-list-labels",
      listId: fixtureIds.list,
      labels: [{ id: fixtureIds.listLabel, name: "Client" }],
      previousLabelIds: []
    });
    expect(visibleTasks().find(({ title }) => title === "Call the printer")?.labelIds).toEqual([
      fixtureIds.globalLabel,
      fixtureIds.listLabel
    ]);
  });

  it("creates nothing when the cache holds the List label as archived", async () => {
    const archived = fixtureLabelSnapshots() as {
      entities: { entityId: string; entity: { archivedAt: string | null } }[];
    }[];
    for (const { entityId, entity } of archived[0]!.entities) {
      if (entityId === fixtureIds.listLabel) entity.archivedAt = instant;
    }
    await mountAdvertised(fixtureListLabelFeatures, archived);

    const outcome = await quickAdd(listLabelValue());
    await settled();

    // The submit fails, so the composer keeps its text (QuickAddPanel's RejectedSubmit story).
    expect(outcome).toEqual({ error: "Restore the archived label before assigning it." });
    expect(alerts()).toEqual(["Restore the archived label before assigning it."]);
    expect(replica().getSnapshot().queuedChanges).toEqual([]);
    expect(uploadedKinds()).toEqual([]);
    expect(listLabelRequests()).toEqual([]);
    expect(visibleTasks().map(({ title }) => title)).toEqual(["Draft the brief"]);
  });

  it("keeps the request after the create while the label cache is not served", async () => {
    await mountAdvertised(fixtureListLabelKindOnly);

    const outcome = await quickAdd(listLabelValue());
    await settled();

    expect(outcome).toEqual({ result: "created" });
    expect(uploadedKinds()).toEqual(["create", "assign-list", "set-labels"]);
    expect(listLabelRequests()).toHaveLength(1);
  });

  it("duplicates offline with the source's List label, saying nothing needs a connection", async () => {
    await mountAdvertised(
      fixtureListLabelFeatures,
      fixtureLabelSnapshots(),
      fixtureSourceTask({
        labels: [
          { id: fixtureIds.globalLabel, name: "Focus" },
          { id: fixtureIds.listLabel, name: "Client" }
        ],
        checklistProgress: null
      })
    );
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });

    await act(async () => {
      await menu("Draft the brief").duplicate.onSelect();
    });
    await settled({ queued: true });

    const copy = visibleTasks().find(({ id }) => id !== fixtureIds.source);
    expect(copy?.labelIds).toEqual([fixtureIds.globalLabel, fixtureIds.listLabel]);
    expect(
      replica()
        .getSnapshot()
        .queuedChanges.map(({ mutation }) => mutation.kind)
    ).toEqual(["create", "assign-list", "set-labels", "set-list-labels"]);
    expect(commandNotifications().map(({ id }) => id)).not.toContain(
      "tasks-task-duplicate-details"
    );
  });
});

describe("Tasks composers' List labels offline while the server advertises set-list-labels", () => {
  // Track C, C4 (ADR 0026, 2026-11-08 amendment): Quick Add and the Tasks view composer disable a
  // List's labels only while a capture could not save them (`captureListLabelsNeedConnection`).
  async function mountAdvertised(features: string) {
    await mount([fixtureSourceTask()], { syncFeatures: features });
    if (features === fixtureListLabelFeatures) {
      server.entitySnapshots = fixtureLabelSnapshots();
      await act(async () => {
        await replica().sync();
      });
      expect(await replica().readProjectedEntities("label")).toHaveLength(3);
    }
    route = (method, path) => listLabelsResponse(server, method, path);
    requests.length = 0;
    server.uploads.length = 0;
  }

  async function openQuickAdd() {
    await act(async () => {
      injected.quickAddShell!.onActivate(null);
    });
    await until(() => expect(injected.quickAdd).not.toBeNull());
    expect(injected.composer, "the Tasks view composer").not.toBeNull();
  }

  async function goOffline() {
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
  }

  const listLabelsOffline = () => ({
    quickAdd: injected.quickAdd!.listLabelsOffline ?? false,
    composer: injected.composer!.listLabelsOffline ?? false
  });

  it("keeps the List's labels available offline once the labels are cached", async () => {
    await mountAdvertised(fixtureListLabelFeatures);
    await openQuickAdd();
    expect(listLabelsOffline()).toEqual({ quickAdd: false, composer: false });
    await goOffline();
    await settled({ queued: true });
    expect(listLabelsOffline()).toEqual({ quickAdd: false, composer: false });
  });

  it("disables the List's labels offline while the labels are not cached", async () => {
    await mountAdvertised(fixtureListLabelKindOnly);
    await openQuickAdd();
    expect(listLabelsOffline()).toEqual({ quickAdd: false, composer: false });
    await goOffline();
    await settled({ queued: true });
    expect(listLabelsOffline()).toEqual({ quickAdd: true, composer: true });
  });

  it("disables the List's labels offline before set-list-labels is advertised, as before", async () => {
    await mount([fixtureSourceTask()]);
    await openQuickAdd();
    expect(listLabelsOffline()).toEqual({ quickAdd: false, composer: false });
    await goOffline();
    await settled({ queued: true });
    expect(listLabelsOffline()).toEqual({ quickAdd: true, composer: true });
  });

  it("saves an offline capture's List label with its create", async () => {
    await mountAdvertised(fixtureListLabelFeatures);
    await openQuickAdd();
    await goOffline();
    await settled({ queued: true });

    let outcome: Awaited<ReturnType<typeof submitOutcome>> | undefined;
    await act(async () => {
      outcome = await submitOutcome(() =>
        Promise.resolve(
          injected.quickAdd!.onSubmit(
            quickAddValue({
              listId: fixtureIds.list,
              labelIds: [fixtureIds.globalLabel, fixtureIds.listLabel]
            }),
            quickAddKeys,
            [],
            null
          )
        )
      );
    });

    expect(outcome).toEqual({ result: "created" });
    expect(
      replica()
        .getSnapshot()
        .queuedChanges.map(({ mutation }) => mutation.kind)
    ).toEqual(["create", "assign-list", "set-labels", "set-list-labels"]);
    expect(
      requests.filter(({ method, path }) => method === "PUT" && path.endsWith("/list-labels"))
    ).toEqual([]);
  });
});

describe("Tasks Move to Trash", () => {
  /** Opens the task's details with a plain click and returns the details view's props. */
  async function details(taskId: string) {
    await act(async () => {
      card(taskId).onEdit?.(card(taskId).task, {
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        preventDefault() {}
      } as never);
    });
    await until(() => expect(injected.inspector?.task.id).toBe(taskId));
    return injected.inspector!;
  }

  async function goOffline() {
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
  }

  /**
   * Moves the task to Trash from its details, as a person does. The details view shows a failure
   * the command throws in its own error line, so it is returned here.
   */
  async function moveToTrash(taskId: string): Promise<string | null> {
    const inspector = await details(taskId);
    let failure: string | null = null;
    await act(async () => {
      try {
        await inspector.onDelete!(inspector.task);
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
      }
    });
    return failure;
  }

  /** Whether the task details dialog is still open. */
  function detailsOpen(): boolean {
    return document.querySelector("[data-task-details-dialog]") !== null;
  }

  /**
   * The server's pages leave out a task once its `delete` has synced, as the server's views leave
   * out a task in Trash. The fake sync server keeps the row, which nothing here reads.
   */
  function pagesLeaveOutTrashed() {
    const list = server.list.bind(server);
    server.list = () =>
      list().filter(
        ({ id }) => !server.uploads.some(({ kind, taskId }) => kind === "delete" && taskId === id)
      );
  }

  /** A task the Task Library lists that the replica does not hold yet. */
  const canonical = () =>
    fixtureOtherTask({
      id: fixtureIds.serverTask,
      title: "Archive the old brief",
      plannedDate: "2026-07-28",
      version: 6
    });

  /**
   * Mounts with `canonical` listed by the server's pages, and waits until its card shows. The
   * pages stop listing it once the server moves it to Trash.
   */
  let canonicalListed: SyncTask[];
  async function mountWithCanonical(answer?: () => Response) {
    canonicalListed = [canonical()];
    route = (method, path, body) => {
      if (method !== "PATCH" || path !== `/api/task-system/tasks/${fixtureIds.serverTask}`) {
        return undefined;
      }
      // As the browser does offline; this harness answers its routes either way.
      if (!online) throw new TypeError("Failed to fetch");
      if (answer) return answer();
      if ((body as { action?: string }).action === "trash") canonicalListed.splice(0);
      return jsonResponse({ task: { ...canonical(), version: 7 } });
    };
    await mount([fixtureSourceTask()], { pageOnly: canonicalListed });
    // The first replica projection lists only replica tasks; the next server page, here on
    // focus, lists the task the replica does not hold again.
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await until(() => expect(visibleCards()).toContain(fixtureIds.serverTask));
    await settled();
    requests.length = 0;
  }

  it("moves a task to Trash from its details and saves it", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask()]);
    pagesLeaveOutTrashed();

    const failure = await moveToTrash(fixtureIds.source);
    await settled();

    expect(trace({ alerts: alerts(), detailsOpen: detailsOpen(), failure })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "detailsOpen": false,
        "failure": null,
        "notifications": [
          {
            "action": "Undo",
            "description": "Undo restores its previous placement.",
            "id": "tasks-task-trash-undo",
            "kind": "action",
            "title": "Moved “Draft the brief” to Trash",
          },
        ],
        "queued": [],
        "requests": [],
        "status": "Moved Draft the brief to Trash.",
        "uploaded": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "kind": "delete",
            "schemaVersion": 1,
            "taskId": "<source>",
          },
        ],
      }
    `);
  });

  it("moves a task to Trash on this device while offline", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask()]);
    await goOffline();

    const failure = await moveToTrash(fixtureIds.source);
    await settled({ queued: true });

    expect(trace({ alerts: alerts(), detailsOpen: detailsOpen(), failure })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "detailsOpen": false,
        "failure": null,
        "notifications": [
          {
            "action": "Undo",
            "description": "Undo restores its previous placement.",
            "id": "tasks-task-trash-undo",
            "kind": "action",
            "title": "Moved “Draft the brief” to Trash",
          },
        ],
        "queued": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "kind": "delete",
            "schemaVersion": 1,
            "taskId": "<source>",
          },
        ],
        "requests": [],
        "status": "Moved Draft the brief to Trash.",
        "uploaded": [],
      }
    `);
  });

  it("keeps the task and says so when the device cannot store the move", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask()]);
    await goOffline();
    const write = vi.spyOn(replica(), "delete").mockRejectedValue(new Error("QuotaExceededError"));

    const failure = await moveToTrash(fixtureIds.source);
    await settled({ queued: true });

    expect(
      trace({
        alerts: alerts(),
        detailsOpen: detailsOpen(),
        failure,
        writes: write.mock.calls.length
      })
    ).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "detailsOpen": true,
        "failure": "QuotaExceededError",
        "notifications": [],
        "queued": [],
        "requests": [],
        "status": "",
        "uploaded": [],
        "writes": 1,
      }
    `);
  });

  it("moves a task the device does not hold to Trash through the server", async () => {
    await mountWithCanonical();

    const failure = await moveToTrash(fixtureIds.serverTask);
    await settled();

    expect(trace({ alerts: alerts(), detailsOpen: detailsOpen(), failure })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "detailsOpen": false,
        "failure": null,
        "notifications": [
          {
            "action": "Undo",
            "description": "Undo restores its previous placement.",
            "id": "tasks-task-trash-undo",
            "kind": "action",
            "title": "Moved “Archive the old brief” to Trash",
          },
        ],
        "queued": [],
        "requests": [
          {
            "body": {
              "action": "trash",
              "expectedVersion": 6,
              "mutationId": "<new:1>",
            },
            "method": "PATCH",
            "path": "/api/task-system/tasks/<serverTask>",
          },
        ],
        "status": "Moved Archive the old brief to Trash.",
        "uploaded": [],
      }
    `);
  });

  it("needs a connection to move a task the device does not hold to Trash", async () => {
    await mountWithCanonical();
    await goOffline();

    const failure = await moveToTrash(fixtureIds.serverTask);
    await settled({ queued: true });

    expect(trace({ alerts: alerts(), detailsOpen: detailsOpen(), failure })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<serverTask>",
            "labelIds": [],
            "listId": null,
            "title": "Archive the old brief",
          },
        ],
        "detailsOpen": true,
        "failure": "Moving this task to Trash needs a connection. Try again when you’re online.",
        "notifications": [],
        "queued": [],
        "requests": [],
        "status": "",
        "uploaded": [],
      }
    `);
  });

  it("shows a server failure in the details for a task the device does not hold", async () => {
    await mountWithCanonical(
      () =>
        new Response(JSON.stringify({ error: "Server unavailable" }), {
          status: 500,
          headers: { "content-type": "application/json" }
        })
    );

    const failure = await moveToTrash(fixtureIds.serverTask);
    await settled();

    expect(trace({ alerts: alerts(), detailsOpen: detailsOpen(), failure })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<serverTask>",
            "labelIds": [],
            "listId": null,
            "title": "Archive the old brief",
          },
        ],
        "detailsOpen": true,
        "failure": "Server unavailable",
        "notifications": [],
        "queued": [],
        "requests": [
          {
            "body": {
              "action": "trash",
              "expectedVersion": 6,
              "mutationId": "<new:1>",
            },
            "method": "PATCH",
            "path": "/api/task-system/tasks/<serverTask>",
          },
        ],
        "status": "",
        "uploaded": [],
      }
    `);
  });

  it("shows a version conflict in the details for a task the device does not hold", async () => {
    await mountWithCanonical(
      () =>
        new Response(JSON.stringify({ error: "The task changed. Refresh and try again." }), {
          status: 409,
          headers: { "content-type": "application/json" }
        })
    );

    const failure = await moveToTrash(fixtureIds.serverTask);
    await settled();

    expect(trace({ alerts: alerts(), detailsOpen: detailsOpen(), failure })).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "cards": [
          {
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "id": "<serverTask>",
            "labelIds": [],
            "listId": null,
            "title": "Archive the old brief",
          },
        ],
        "detailsOpen": true,
        "failure": "This item changed elsewhere. The latest version is being loaded. Review it and try again.",
        "notifications": [],
        "queued": [],
        "requests": [
          {
            "body": {
              "action": "trash",
              "expectedVersion": 6,
              "mutationId": "<new:1>",
            },
            "method": "PATCH",
            "path": "/api/task-system/tasks/<serverTask>",
          },
        ],
        "status": "",
        "uploaded": [],
      }
    `);
  });
});
