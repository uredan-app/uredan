// @vitest-environment happy-dom

/**
 * Characterization of the Planner's task commands (LF-38). Each case records what a command does
 * today, through the callback the Planner card calls, so moving the command into
 * `task-commands/` can be checked against unchanged expectations.
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  QuickAddPanelProps,
  QuickAddValue,
  TaskAttachmentDraft,
  TaskGroupingDialogProps,
  TaskLabelOption
} from "@uredan/ui";

// Each case mounts the whole Planner over IndexedDB; a loaded runner needs the headroom.
vi.setConfig({ testTimeout: 180_000, hookTimeout: 60_000 });
import { DEFAULT_PLANNER_TASK_STATUSES, type PlannerTaskStatus } from "@/lib/planner";
import type { UpdateTaskInput } from "./planner-types";
import type {
  PlannerReplica,
  PlannerReplicaOptions,
  PlannerReplicaTaskMetadataList
} from "@/lib/planner-replica";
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
import type { SortableTaskProps } from "./planner/planner-runtime";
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
  isCommandRequest,
  fixtureLists,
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

const injected = vi.hoisted(() => ({
  replicaOptions: {} as Partial<PlannerReplicaOptions>,
  replicas: [] as PlannerReplica[],
  /** Runs on each replica the page creates, before the page uses it. */
  onReplica: null as ((replica: PlannerReplica) => void) | null,
  cards: new Map<string, SortableTaskProps>(),
  quickAddShell: null as { onActivate: (trigger: HTMLButtonElement | null) => void } | null,
  quickAdd: null as QuickAddPanelProps | null,
  grouping: null as TaskGroupingDialogProps | null,
  finePointer: false,
  owner: "",
  acknowledged: ((_taskId: string) => false) as (taskId: string) => boolean,
  attachmentUploads: [] as RecordedAttachmentUpload[],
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
  timeline: null as {
    onCorrectCompletedTiming?: (
      taskId: string,
      startMinutes: number,
      durationMinutes: number
    ) => Promise<void> | void;
  } | null
}));

vi.mock("@/lib/planner-replica", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/planner-replica")>();
  return {
    ...actual,
    createPlannerReplica(input: PlannerReplicaOptions) {
      const replica = actual.createPlannerReplica({ ...input, ...injected.replicaOptions });
      injected.replicas.push(replica);
      injected.onReplica?.(replica);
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
  useProductShellQuickAdd: (options: {
    onActivate: (trigger: HTMLButtonElement | null) => void;
  }) => {
    injected.quickAddShell = options;
  },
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
// The Quick Add panel is a seam too: its submit callback is the Planner's Quick Add command.
vi.mock("@uredan/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/ui")>()),
  QuickAddPopup: ({ children }: { children: ReactNode }) => children,
  QuickAddPanel: (props: QuickAddPanelProps) => {
    injected.quickAdd = props;
    return null;
  },
  // The day plan's Timeline is the seam for correcting a completed task's timing.
  DayTimeline: (props: NonNullable<typeof injected.timeline>) => {
    injected.timeline = props;
    return null;
  },
  // Its submit callback is the Planner's Group as checklist command.
  TaskGroupingDialog: (props: TaskGroupingDialogProps) => {
    injected.grouping = props;
    return null;
  }
}));
// Off unless a case selects several tasks, which needs a desktop pointer.
vi.mock("@/hooks/use-desktop-fine-pointer", () => ({
  useDesktopFinePointer: () => injected.finePointer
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
// The card is the seam: its callbacks are the Planner's command entry points. Everything the
// Planner does after a callback (replica writes, sync, requests, notices) stays real.
vi.mock("./planner/planner-runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./planner/planner-runtime")>();
  return {
    ...actual,
    SortableTask: (props: SortableTaskProps) => {
      injected.cards.set(props.task.id, props);
      // A selection is ordered by these elements; only a case with layout gives them rects.
      return (
        <div data-characterized-task={props.task.id} data-task-selection-id={props.task.id}>
          {props.task.title}
        </div>
      );
    }
  };
});

// The details view is the seam for its label editor: its callbacks are the Planner's commands.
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
let owner: string;
let requests: RecordedRequest[];
let server: FakeTaskServer;
/** Answers a command request, or returns undefined to fall through to the catalog. */
let route: (method: string, path: string, body: unknown) => Response | undefined;
let notices: ReturnType<typeof recordNotifications>;

function replica(): PlannerReplica {
  return injected.replicas[0]!;
}

function card(taskId: string): SortableTaskProps {
  const props = injected.cards.get(taskId);
  expect(props, `Planner card ${taskId}`).toBeDefined();
  return props!;
}

function announcement(): string {
  return container.querySelector("[data-planner-action-announcement]")?.textContent ?? "";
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
  {
    syncFeatures,
    finePointer = false,
    awaitLists = true,
    ...props
  }: {
    aiTaskSuggestionsEnabled?: boolean;
    /** The sync features the server advertises, such as a `mutation:` kind. */
    syncFeatures?: string;
    /** A desktop pointer, which selecting several tasks needs. */
    finePointer?: boolean;
    /** Wait for the Lists and labels before returning. A case that holds the Lists passes false. */
    awaitLists?: boolean;
  } = {}
) {
  injected.cards.clear();
  injected.replicas = [];
  injected.quickAddShell = null;
  injected.quickAdd = null;
  injected.attachmentUploads = [];
  injected.inspector = null;
  injected.timeline = null;
  injected.grouping = null;
  injected.finePointer = finePointer;
  server = new FakeTaskServer(seed, { features: syncFeatures });
  // A distinct owner per case keeps a replica left open by a failed case out of the next one.
  owner = `owner-${crypto.randomUUID()}`;
  injected.owner = owner;
  const fakeServer = server;
  injected.acknowledged = (taskId) => fakeServer.tasks.has(taskId);
  injected.replicaOptions = options(`planner-commands-${crypto.randomUUID()}`, {
    ownerId: owner,
    initialTasks: seed,
    fetch: tracked(server.fetch),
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
        {...props}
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
  if (awaitLists) {
    await until(() => {
      const props = card(fixtureIds.source);
      expect(props.labelsLoading).toBe(false);
      expect(props.listOptions.map(({ id }) => id)).toContain(fixtureIds.list);
      expect(props.labelsById.has(fixtureIds.listLabel)).toBe(true);
    });
  }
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
  return notices.records.filter(({ id }) => id !== "planner-sync-status");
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
    announcement: announcement(),
    cards: visibleCards().map((id) => {
      const props = card(id);
      return {
        id,
        title: props.task.title,
        listId: props.task.listId ?? null,
        labelIds: props.task.labelIds ?? [],
        durationPending: props.durationPending ?? false
      };
    }),
    queued: queuedMutations(replica()),
    uploaded: server.uploads,
    requests: requests.filter(isCommandRequest),
    notifications: commandNotifications(),
    ...extra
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
  server = new FakeTaskServer([]);
  route = () => undefined;
  injected.onReplica = null;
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

describe("Planner Duplicate", () => {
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
      await card(taskId).onDuplicate(card(taskId).task);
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
        "announcement": "Duplicated Draft the brief in Tuesday, July 28, 2026.",
        "cards": [
          {
            "durationPending": false,
            "id": "<new:1>",
            "labelIds": [
              "<globalLabel>",
              "<listLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "durationPending": false,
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
    await untilNotified("planner-task-duplicate-details");
    await settled({ queued: true });

    expect(trace()).toMatchInlineSnapshot(`
      {
        "announcement": "Duplicated Draft the brief in Tuesday, July 28, 2026.",
        "cards": [
          {
            "durationPending": false,
            "id": "<new:1>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "durationPending": false,
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
              "<listLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [
          {
            "description": "Its checklist and List labels can be copied only while online. The original task was not changed.",
            "id": "planner-task-duplicate-details",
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
    await untilNotified("planner-task-duplicate-details");
    await settled();

    expect(trace()).toMatchInlineSnapshot(`
      {
        "announcement": "Duplicated Draft the brief in Tuesday, July 28, 2026.",
        "cards": [
          {
            "durationPending": false,
            "id": "<new:1>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "durationPending": false,
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
              "<unknownLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [
          {
            "description": "Its labels could not be copied. The original task was not changed.",
            "id": "planner-task-duplicate-details",
            "kind": "warning",
            "title": "Task duplicated with fewer details",
          },
        ],
        "queued": [],
        "requests": [],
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

  it("leaves out a List the catalog does not know and reports it", async () => {
    await mount([fixtureSourceTask({ listId: fixtureIds.unknownList, checklistProgress: null })]);

    await duplicate();
    await untilNotified("planner-task-duplicate-details");
    await settled();

    expect(trace()).toMatchInlineSnapshot(`
      {
        "announcement": "Duplicated Draft the brief in Tuesday, July 28, 2026.",
        "cards": [
          {
            "durationPending": false,
            "id": "<new:1>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": null,
            "title": "Draft the brief",
          },
          {
            "durationPending": false,
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<unknownList>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [
          {
            "description": "Its List could not be copied. The original task was not changed.",
            "id": "planner-task-duplicate-details",
            "kind": "warning",
            "title": "Task duplicated with fewer details",
          },
        ],
        "queued": [],
        "requests": [],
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
    await untilNotified("planner-task-duplicate-details");
    await settled();

    expect(trace()).toMatchInlineSnapshot(`
      {
        "announcement": "Duplicated Draft the brief in Tuesday, July 28, 2026.",
        "cards": [
          {
            "durationPending": false,
            "id": "<new:1>",
            "labelIds": [],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "durationPending": false,
            "id": "<source>",
            "labelIds": [
              "<listLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [
          {
            "description": "Its List labels could not be copied. The original task was not changed.",
            "id": "planner-task-duplicate-details",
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

  it("shows duration progress on a copy whose duration the server will estimate", async () => {
    await mount([fixtureSourceTask({ plannedMinutes: null, checklistProgress: null })], {
      aiTaskSuggestionsEnabled: true
    });

    await duplicate();
    await settled();

    expect(trace()).toMatchInlineSnapshot(`
      {
        "announcement": "Duplicated Draft the brief in Tuesday, July 28, 2026.",
        "cards": [
          {
            "durationPending": true,
            "id": "<new:1>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "durationPending": false,
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "queued": [],
        "requests": [],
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
              "plannedMinutes": null,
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

  it("shows each copy at once and saves copies of a day in the order they are shown", async () => {
    await mount([fixtureSourceTask({ checklistProgress: null })]);
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
    const target = replica();
    const write = target.write.bind(target);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const writes = vi.spyOn(target, "write").mockImplementationOnce((async (
      ...args: Parameters<PlannerReplica["write"]>
    ) => {
      await held;
      return write(...args);
    }) as PlannerReplica["write"]);

    let first!: Promise<void>;
    let second!: Promise<void>;
    await act(async () => {
      first = Promise.resolve(card(fixtureIds.source).onDuplicate(card(fixtureIds.source).task));
    });
    await act(async () => {
      second = Promise.resolve(card(fixtureIds.source).onDuplicate(card(fixtureIds.source).task));
    });

    // Both copies show while the first copy's write is held, and the second copy waits for it.
    const shown = visibleCards();
    expect(shown).toHaveLength(3);
    expect(shown.at(-1)).toBe(fixtureIds.source);
    expect(writes).toHaveBeenCalledTimes(1);

    release();
    await act(async () => {
      await first;
      await second;
    });
    await settled({ queued: true });

    expect(writes).toHaveBeenCalledTimes(2);
    expect(visibleCards()).toEqual(shown);
    expect(
      replica()
        .getSnapshot()
        .tasks.filter(({ plannedDate }) => plannedDate === "2026-07-28")
        .toSorted((left, right) => left.sortKey - right.sortKey)
        .map(({ id }) => id)
    ).toEqual(shown);
  });

  it("writes nothing and says so when the device cannot store the copy", async () => {
    await mount([fixtureSourceTask({ checklistProgress: null })]);
    vi.spyOn(replica(), "write").mockRejectedValue(new Error("QuotaExceededError"));

    await duplicate();
    await untilNotified("planner-task-duplicate");
    await settled();

    expect(trace()).toMatchInlineSnapshot(`
      {
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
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
            "id": "planner-task-duplicate",
            "kind": "error",
            "title": "Task wasn’t duplicated",
          },
        ],
        "queued": [],
        "requests": [],
        "uploaded": [],
      }
    `);
  });
});

describe("Planner Quick Add", () => {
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

    expect(trace({ outcome, attachmentUploads: injected.attachmentUploads }))
      .toMatchInlineSnapshot(`
      {
        "announcement": "Created Call the printer in Tuesday, July 28, 2026.",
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
            "durationPending": false,
            "id": "<new:1>",
            "labelIds": [
              "<globalLabel>",
              "<listLabel>",
            ],
            "listId": "<list>",
            "title": "Call the printer",
          },
          {
            "durationPending": false,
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
    await untilNotified("planner-notice");
    await settled({ queued: true });

    expect(trace({ outcome, attachmentUploads: injected.attachmentUploads }))
      .toMatchInlineSnapshot(`
      {
        "announcement": "Created Call the printer in Braindump.",
        "attachmentUploads": [],
        "cards": [
          {
            "durationPending": false,
            "id": "<new:1>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Call the printer",
          },
          {
            "durationPending": false,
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
            "id": "planner-notice",
            "kind": "message",
            "title": "The task was created, but one or more attachments could not be uploaded. Add the failed files again from task details.",
          },
        ],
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

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "announcement": "Created Call the printer in Braindump.",
        "cards": [
          {
            "durationPending": false,
            "id": "<new:1>",
            "labelIds": [],
            "listId": "<list>",
            "title": "Call the printer",
          },
          {
            "durationPending": false,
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

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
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
          "error": "Task creation failed",
        },
        "queued": [],
        "requests": [],
        "uploaded": [],
      }
    `);
  });

  it("writes nothing and says so when the device cannot store the task", async () => {
    await mount([fixtureSourceTask()]);
    vi.spyOn(replica(), "write").mockRejectedValue(new Error("QuotaExceededError"));

    const outcome = await quickAdd(quickAddValue({ labelIds: [fixtureIds.globalLabel] }));
    await settled();

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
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
          "error": "Task creation failed",
        },
        "queued": [],
        "requests": [],
        "uploaded": [],
      }
    `);
  });
});

describe("Planner placement", () => {
  /** Moves a task through its card and returns what the card's callback settled with. */
  async function move(taskId: string, destination: string | null) {
    let outcome: { result: "moved" } | { error: string } = { result: "moved" };
    await act(async () => {
      try {
        await card(taskId).onMove(card(taskId).task, destination);
      } catch (error) {
        outcome = { error: error instanceof Error ? error.message : String(error) };
      }
    });
    return outcome;
  }

  it("moves a task to another day and saves its place there", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask()]);

    await move(fixtureIds.source, "2026-07-29");
    await settled();

    expect(trace()).toMatchInlineSnapshot(`
      {
        "announcement": "Moved Draft the brief to Wednesday, July 29, 2026.",
        "cards": [
          {
            "durationPending": false,
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
          {
            "durationPending": false,
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "notifications": [],
        "queued": [],
        "requests": [],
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

    await move(fixtureIds.source, null);
    await settled({ queued: true });

    expect(trace()).toMatchInlineSnapshot(`
      {
        "announcement": "Moved Draft the brief to Braindump.",
        "cards": [
          {
            "durationPending": false,
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "durationPending": false,
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "notifications": [],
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
        "uploaded": [],
      }
    `);
  });

  it("keeps the task where it was and says so when the device cannot store the move", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask()]);
    vi.spyOn(replica(), "write").mockRejectedValue(new Error("QuotaExceededError"));

    const outcome = await move(fixtureIds.source, "2026-07-29");
    await untilNotified("planner-task-placement");
    await settled();

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "durationPending": false,
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "notifications": [
          {
            "description": "The task was not moved. Newer planner changes were kept.",
            "id": "planner-task-placement",
            "kind": "error",
            "title": "Task wasn’t moved",
          },
        ],
        "outcome": {
          "error": "The task was not moved.",
        },
        "queued": [],
        "requests": [],
        "uploaded": [],
      }
    `);
  });
});

describe("Planner List assignment", () => {
  /** Assigns a task's List through its card and returns what the card's callback settled with. */
  async function assignList(taskId: string, listId: string | null) {
    let outcome: { result: "assigned" } | { error: string } = { result: "assigned" };
    await act(async () => {
      try {
        await card(taskId).onAssignList(card(taskId).task, listId);
      } catch (error) {
        outcome = { error: error instanceof Error ? error.message : String(error) };
      }
    });
    return outcome;
  }

  it("moves a task to another List and saves it there", async () => {
    await mount([fixtureSourceTask()]);

    const outcome = await assignList(fixtureIds.source, fixtureIds.otherList);
    await settled();

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "announcement": "Moved Draft the brief to Home.",
        "cards": [
          {
            "durationPending": false,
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
          "result": "assigned",
        },
        "queued": [],
        "requests": [],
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

  it("clears the old List's status after an offline move to another List", async () => {
    // The replica row holds the Work List's status, as a status set on this device does. The move
    // clears it on the row as well as in the command's result, since it belongs to Work's
    // workflow; a sync brings the server's row with the new List's status.
    await mount([
      fixtureSourceTask({
        status: DEFAULT_PLANNER_TASK_STATUSES[1],
        statusOptions: DEFAULT_PLANNER_TASK_STATUSES
      })
    ]);
    const statusOf = () => (card(fixtureIds.source).task as PlannerTask).status?.name ?? null;
    const before = statusOf();
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });

    const outcome = await assignList(fixtureIds.source, fixtureIds.otherList);
    await settled({ queued: true });

    expect({
      outcome,
      before,
      listId: card(fixtureIds.source).task.listId ?? null,
      after: statusOf()
    }).toMatchInlineSnapshot(`
      {
        "after": null,
        "before": "To Do",
        "listId": "00000000-0000-4000-8000-0000000000b2",
        "outcome": {
          "result": "assigned",
        },
      }
    `);
  });

  it("moves a task out of its List on this device while offline", async () => {
    await mount([fixtureSourceTask()]);
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });

    const outcome = await assignList(fixtureIds.source, null);
    await settled({ queued: true });

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "announcement": "Moved Draft the brief to Braindump.",
        "cards": [
          {
            "durationPending": false,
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
          "result": "assigned",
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
        "uploaded": [],
      }
    `);
  });

  it("refuses a List the device does not offer before writing anything", async () => {
    await mount([fixtureSourceTask()]);

    const outcome = await assignList(fixtureIds.source, fixtureIds.unknownList);
    await untilNotified("planner-notice");
    await settled();

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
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
            "id": "planner-notice",
            "kind": "message",
            "title": "That List is no longer available. Refresh and try again.",
          },
        ],
        "outcome": {
          "error": "The target List is unavailable.",
        },
        "queued": [],
        "requests": [],
        "uploaded": [],
      }
    `);
  });

  it("keeps the List and says so when the device cannot store the change", async () => {
    await mount([fixtureSourceTask()]);
    vi.spyOn(replica(), "assignList").mockRejectedValue(new Error("QuotaExceededError"));

    const outcome = await assignList(fixtureIds.source, fixtureIds.otherList);
    await settled();

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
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
        "uploaded": [],
      }
    `);
  });
});

describe("Planner label assignment", () => {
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

  /** A label as the card offers it. */
  function offered(taskId: string, name: string): TaskLabelOption {
    const label = card(taskId).labelOptions.find((option) => option.name === name);
    expect(label, `${name} on ${taskId}`).toBeDefined();
    return label!;
  }

  /** Toggles a label through the task's card. */
  function toggle(taskId: string, name: string, selected: boolean) {
    const label = offered(taskId, name);
    return settle(async () => card(taskId).onToggleLabel(card(taskId).task, label, selected));
  }

  /**
   * Opens the task's details and sets its labels through the label editor there. The details view
   * applies the task this returns to the card itself; its mock does not, so a label that only the
   * server saved shows in the outcome, not on the card.
   */
  async function setDetailsLabels(taskId: string, names: readonly string[]) {
    await act(async () => {
      card(taskId).onEdit(card(taskId).task);
    });
    await until(() => expect(injected.inspector?.task.id).toBe(taskId));
    const labels = names.map((name) => offered(taskId, name));
    const outcome = await settle(async () => {
      const saved = await injected.inspector!.onSetLabels!(injected.inspector!.task, labels);
      return { version: saved.version, labelIds: saved.labelIds, labels: saved.labels };
    });
    return outcome;
  }

  it("adds a global label on this device while offline", async () => {
    await mount([fixtureSourceTask()]);
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });

    const outcome = await toggle(fixtureIds.source, "Errand", true);
    await settled({ queued: true });

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "announcement": "Applied Errand to Draft the brief.",
        "cards": [
          {
            "durationPending": false,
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
        "uploaded": [],
      }
    `);
  });

  it("adds a List label through the server while online", async () => {
    await mount([fixtureSourceTask()]);
    route = (method, path, body) => assignListLabelsResponse(server, method, path, body);

    const outcome = await toggle(fixtureIds.source, "Client", true);
    await settled();

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "announcement": "Applied Client to Draft the brief.",
        "cards": [
          {
            "durationPending": false,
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
        "uploaded": [],
      }
    `);
  });

  it("refuses a label from another List before writing anything", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask({ listId: fixtureIds.otherList })]);
    const client = offered(fixtureIds.source, "Client");

    const outcome = await settle(async () =>
      card(fixtureIds.other).onToggleLabel(card(fixtureIds.other).task, client, true)
    );
    await settled();

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "durationPending": false,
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
        "uploaded": [],
      }
    `);
  });

  it("keeps the label and says so when the device cannot store the change", async () => {
    await mount([fixtureSourceTask()]);
    vi.spyOn(replica(), "setLabels").mockRejectedValue(new Error("QuotaExceededError"));

    const outcome = await toggle(fixtureIds.source, "Focus", false);
    await settled();

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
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
        "uploaded": [],
      }
    `);
  });

  it("sets global labels from the details on this device", async () => {
    await mount([fixtureSourceTask()]);

    const outcome = await setDetailsLabels(fixtureIds.source, ["Focus", "Errand"]);
    await settled();

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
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

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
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
        "uploaded": [],
      }
    `);
  });
});

describe("Planner field patches", () => {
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

  /** Opens the task's details and returns the details view's props. */
  async function details(taskId: string) {
    await act(async () => {
      card(taskId).onEdit(card(taskId).task);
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

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "announcement": "Saved changes to Draft the final brief.",
        "cards": [
          {
            "durationPending": false,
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

    expect(trace({ outcome: { notes, duration } })).toMatchInlineSnapshot(`
      {
        "announcement": "Saved changes to Draft the brief.",
        "cards": [
          {
            "durationPending": false,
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

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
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

    expect(trace({ outcome: { set, cleared } })).toMatchInlineSnapshot(`
      {
        "announcement": "Due date cleared for Draft the brief.",
        "cards": [
          {
            "durationPending": false,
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

    expect(trace({ outcome: { scheduled, unplanned } })).toMatchInlineSnapshot(`
      {
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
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
        "uploaded": [],
      }
    `);
  });
});

describe("Planner status", () => {
  const todo = {
    id: "00000000-0000-4000-8000-0000000000e1",
    name: "To do",
    colorToken: "stone" as const,
    category: "not_started" as const,
    isDefault: true,
    position: 0
  };
  const doing = { ...todo, id: "00000000-0000-4000-8000-0000000000e2", name: "Doing" };
  const statuses = [
    todo,
    { ...doing, category: "in_progress" as const, isDefault: false, position: 1 },
    {
      ...todo,
      id: "00000000-0000-4000-8000-0000000000e3",
      name: "Done",
      category: "complete" as const,
      position: 2
    }
  ];
  const inProgress = statuses[1]!;

  /** Chooses a status through the card and returns what its callback settled with. */
  async function choose(taskId: string, status: (typeof statuses)[number]) {
    let outcome: { result: "chosen" } | { error: string } = { result: "chosen" };
    await act(async () => {
      try {
        await card(taskId).onSetStatus(card(taskId).task, status);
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
    expect(card(fixtureIds.source).task.status).toMatchObject({ id: inProgress.id });
    expect(trace()).toMatchInlineSnapshot(`
      {
        "announcement": "Draft the brief moved to Doing.",
        "cards": [
          {
            "durationPending": false,
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "durationPending": false,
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
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "durationPending": false,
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
        "announcement": "Draft the final brief moved to Doing.",
        "cards": [
          {
            "durationPending": false,
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the final brief",
          },
          {
            "durationPending": false,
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
        "uploaded": [],
      }
    `);
  });
});

describe("Planner completion", () => {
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

  /** Toggles the task's completion from its card, as its checkbox does. */
  async function toggle(taskId: string) {
    await act(async () => {
      card(taskId).onToggle(card(taskId).task, { x: 0, y: 0 });
    });
  }

  /**
   * The tasks the replica shows completed. A completed task leaves the day's open cards for its
   * "Completed" section, which starts open only on past days.
   */
  function completedRows(): string[] {
    return replica()
      .getSnapshot()
      .tasks.filter((task) => task.completed)
      .map(({ id }) => id);
  }

  /**
   * The source task, completed yesterday at 09:45 in Zagreb after 45 minutes from 09:00. A past
   * day shows its completed tasks, so its card renders.
   */
  function completedSource(overrides: Partial<SyncTask> = {}): SyncTask {
    return fixtureSourceTask({
      plannedDate: "2026-07-27",
      completedAt: "2026-07-27T07:45:00.000Z",
      plannedStartMinutes: 540,
      ...overrides
    });
  }

  it("marks a task complete from its card and saves it", async () => {
    await mount([fixtureSourceTask()]);

    await toggle(fixtureIds.source);
    await settled();

    expect(trace({ completed: completedRows() })).toMatchInlineSnapshot(`
      {
        "announcement": "Draft the brief marked complete.",
        "cards": [],
        "completed": [
          "<source>",
        ],
        "notifications": [],
        "queued": [],
        "requests": [],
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
    await mount([completedSource()]);
    await goOffline();

    await toggle(fixtureIds.source);
    await settled({ queued: true });

    expect(trace({ completed: completedRows() })).toMatchInlineSnapshot(`
      {
        "announcement": "Draft the brief marked incomplete.",
        "cards": [
          {
            "durationPending": false,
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
        "uploaded": [],
      }
    `);
  });

  it("keeps the task open and says so when the device cannot store the change", async () => {
    await mount([fixtureSourceTask()]);
    await goOffline();
    vi.spyOn(replica(), "setCompletion").mockRejectedValue(new Error("QuotaExceededError"));

    await toggle(fixtureIds.source);
    await untilNotified("planner-task-toggle");
    await settled({ queued: true });

    expect(trace({ completed: completedRows() })).toMatchInlineSnapshot(`
      {
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
        ],
        "completed": [],
        "notifications": [
          {
            "description": "Your latest planner changes were kept. Try again.",
            "id": "planner-task-toggle",
            "kind": "error",
            "title": "Task wasn’t changed",
          },
        ],
        "queued": [],
        "requests": [],
        "uploaded": [],
      }
    `);
  });

  it("reopens a recurring task through the server, not on this device", async () => {
    const recurring = completedSource({ recurrenceStatus: "active" });
    route = (method, path) =>
      method === "PATCH" && path === `/api/task-system/tasks/${fixtureIds.source}`
        ? jsonResponse({
            task: server.update(fixtureIds.source, () => ({ completedAt: null }))
          })
        : undefined;
    await mount([recurring]);

    await toggle(fixtureIds.source);
    await settled();

    expect(trace({ completed: completedRows() })).toMatchInlineSnapshot(`
      {
        "announcement": "Draft the brief marked incomplete.",
        "cards": [
          {
            "durationPending": false,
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
        "requests": [
          {
            "body": {
              "action": "complete",
              "completed": false,
              "expectedVersion": 4,
              "mutationId": "<new:1>",
            },
            "method": "PATCH",
            "path": "/api/task-system/tasks/<source>",
          },
        ],
        "uploaded": [],
      }
    `);
  });

  it("corrects a completed task's Timeline timing on this device, and only a completed task's", async () => {
    // The day plan reads the working hours and planning increment it lays the Timeline out with.
    route = (method, path) =>
      method === "GET" && path === "/api/preferences/working-hours"
        ? jsonResponse({ workingHours: { startMinutes: 540, endMinutes: 1020 } })
        : method === "GET" && path === "/api/preferences/planning-increment"
          ? jsonResponse({ planningIncrementMinutes: 5 })
          : undefined;
    await mount([completedSource(), fixtureOtherTask({ plannedDate: "2026-07-27" })]);
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-plan-day="2026-07-27"]')!.click();
    });
    await until(() => expect(injected.timeline?.onCorrectCompletedTiming).toBeDefined());
    await goOffline();

    // An open task has no completed timing to correct, so nothing is written.
    const open = await settle(async () =>
      injected.timeline!.onCorrectCompletedTiming!(fixtureIds.other, 600, 30)
    );
    // 10:00 for 30 minutes ends at 10:30 in Zagreb, 08:30 UTC.
    const corrected = await settle(async () =>
      injected.timeline!.onCorrectCompletedTiming!(fixtureIds.source, 600, 30)
    );
    await settled({ queued: true });

    expect(trace({ outcome: { open, corrected } })).toMatchInlineSnapshot(`
      {
        "announcement": "Draft the brief corrected to 10:00 for 30 minutes.",
        "cards": [],
        "notifications": [],
        "outcome": {
          "corrected": {
            "result": undefined,
          },
          "open": {
            "result": undefined,
          },
        },
        "queued": [
          {
            "baseRevision": "2",
            "clientId": "<new:1>",
            "clientSequence": "1",
            "completedAt": "2026-07-27T08:30:00.000Z",
            "kind": "correct-completed-timeline",
            "plannedMinutes": 30,
            "plannedStartMinutes": 600,
            "previousCompletedAt": "2026-07-27T07:45:00.000Z",
            "previousPlannedMinutes": 45,
            "previousPlannedStartMinutes": 540,
            "schemaVersion": 1,
            "taskId": "<source>",
          },
        ],
        "requests": [],
        "uploaded": [],
      }
    `);
  });

  it("still needs a connection to choose a status after completing a task offline", async () => {
    await mount([fixtureSourceTask()]);
    await act(async () => {
      card(fixtureIds.source).onEdit(card(fixtureIds.source).task);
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

    expect(trace({ completed: completedRows(), outcome: { status } })).toMatchInlineSnapshot(`
      {
        "announcement": "Draft the brief marked complete.",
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
        "uploaded": [],
      }
    `);
  });
});

describe("Planner Split", () => {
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
      card(fixtureIds.source).onEdit(card(fixtureIds.source).task);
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
    return visibleCards().map((id) => ({ id, plannedMinutes: card(id).task.plannedMinutes }));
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
        "announcement": "Split Draft the brief into 30 and 15 minutes.",
        "cards": [
          {
            "durationPending": false,
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "durationPending": false,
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
        "announcement": "Split Draft the brief into 30 and 15 minutes.",
        "cards": [
          {
            "durationPending": false,
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "durationPending": false,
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
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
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
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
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
        "uploaded": [],
      }
    `);
  });
});

describe("Planner Group as checklist", () => {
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

  /**
   * Command-clicks both tasks, opens Group as checklist from a card, and submits a title. The
   * Planner orders a selection by its laid-out cards, so the cards get rects here.
   */
  async function group(title: string): Promise<Outcome> {
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([
      new DOMRect(0, 0, 1, 1)
    ] as unknown as DOMRectList);
    for (const taskId of [fixtureIds.source, fixtureIds.other]) {
      await act(async () => {
        card(taskId).onEdit(card(taskId).task, {
          metaKey: true,
          ctrlKey: false,
          shiftKey: false,
          preventDefault() {}
        } as never);
      });
    }
    await act(async () => {
      card(fixtureIds.source).onGroupSelection();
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

    expect(trace({ outcome, dialog: dialog() })).toMatchInlineSnapshot(`
      {
        "announcement": "Created Brief prep with 2 checklist items.",
        "cards": [
          {
            "durationPending": false,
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

  // Offline without the advertisement, the menu item says why, as Split task does (#862). The
  // card turns these into the item's state and reason through `groupMenuState` with its
  // selection (`planner-task-item-grouping.test.tsx`).
  it("says Group as checklist needs a connection only while offline without the advertisement", async () => {
    await mount(sameDay(), { finePointer: true });
    expect(card(fixtureIds.source)).toMatchObject({
      groupingUnavailable: false,
      groupingNeedsConnection: false
    });

    await goOffline();
    await until(() => expect(card(fixtureIds.source).groupingNeedsConnection).toBe(true));
    expect(card(fixtureIds.source).groupingUnavailable).toBe(false);
  });

  it("groups on this device while offline when the server advertises it", async () => {
    await mount(sameDay(), { syncFeatures: advertised, finePointer: true });
    await goOffline();

    const { groupingUnavailable, groupingNeedsConnection } = card(fixtureIds.source);
    const groupingDisabled = groupingUnavailable || groupingNeedsConnection;
    expect(groupingNeedsConnection).toBe(false);
    const outcome = await group("Brief prep");
    await settled({ queued: true });

    expect(trace({ outcome, dialog: dialog(), groupingDisabled })).toMatchInlineSnapshot(`
      {
        "announcement": "Created Brief prep with 2 checklist items.",
        "cards": [
          {
            "durationPending": false,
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
        "announcement": "2 tasks selected.",
        "cards": [
          {
            "durationPending": false,
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "durationPending": false,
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
        "announcement": "2 tasks selected.",
        "cards": [
          {
            "durationPending": false,
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "durationPending": false,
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
        "uploaded": [],
      }
    `);
  });

  it("refuses to group offline while the server does not advertise it, changing nothing", async () => {
    await mount(sameDay(), { finePointer: true });
    await goOffline();

    const { groupingUnavailable, groupingNeedsConnection } = card(fixtureIds.source);
    const groupingDisabled = groupingUnavailable || groupingNeedsConnection;
    const outcome = await group("Brief prep");
    await settled({ queued: true });

    expect(trace({ outcome, dialog: dialog(), groupingDisabled })).toMatchInlineSnapshot(`
      {
        "announcement": "2 tasks selected.",
        "cards": [
          {
            "durationPending": false,
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "durationPending": false,
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "dialog": {
          "error": "Grouping tasks is unavailable while offline.",
          "open": true,
        },
        "groupingDisabled": true,
        "notifications": [],
        "outcome": {
          "result": undefined,
        },
        "queued": [],
        "requests": [],
        "uploaded": [],
      }
    `);
  });
});

describe("Planner Status picker offline", () => {
  const [todo, doing] = DEFAULT_PLANNER_TASK_STATUSES;
  const globalCatalog = "d0000000-0000-4000-8000-00000000000d";

  async function goOffline() {
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
  }

  /** The check the card's checklist controls receive for their checklist tasks. */
  function checklistNeedsConnection(taskId: string): boolean {
    const control = card(taskId).renderChecklistControl?.(false) as unknown as
      | {
          props: {
            checklistTaskPersistence?: {
              statusChoiceNeedsConnection?: (task: PlannerTask) => boolean;
            };
          };
        }
      | null
      | undefined;
    const check = control?.props.checklistTaskPersistence?.statusChoiceNeedsConnection;
    expect(check, "the checklist controls' Status check").toBeDefined();
    return check!(card(taskId).task);
  }

  /** The card's check for its own task, which its picker and context menu use. */
  function cardNeedsConnection(taskId: string): boolean {
    const props = card(taskId);
    return props.statusChoiceNeedsConnection(props.task);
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

  it("needs a connection offline only while the server does not advertise set-status", async () => {
    // A Braindump task showing To do, from the global workflow.
    await mount([
      fixtureSourceTask(),
      fixtureOtherTask({
        listId: null,
        status: todo,
        statusOptions: DEFAULT_PLANNER_TASK_STATUSES,
        checklistProgress: { completed: 0, total: 1 }
      })
    ]);
    expect(cardNeedsConnection(fixtureIds.other)).toBe(false);
    await goOffline();
    await until(() => expect(cardNeedsConnection(fixtureIds.other)).toBe(true));
    expect(checklistNeedsConnection(fixtureIds.other)).toBe(true);

    online = true;
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await settled();
    await advertiseStatuses();
    await goOffline();
    // The picker stays available offline, and the choice is queued on this device.
    await until(() => expect(cardNeedsConnection(fixtureIds.other)).toBe(false));
    expect(checklistNeedsConnection(fixtureIds.other)).toBe(false);
    await act(async () => {
      card(fixtureIds.other).onEdit(card(fixtureIds.other).task);
    });
    await until(() => expect(injected.inspector?.task.id).toBe(fixtureIds.other));
    expect(inspectorNeedsConnection()).toBe(false);
    await act(async () => {
      await card(fixtureIds.other).onSetStatus(card(fixtureIds.other).task, doing!);
    });
    await settled({ queued: true });
    expect(queuedMutations(replica()).map(({ kind }) => kind)).toEqual(["set-status"]);

    // Completing the task offline leaves its status unknown until that syncs, so the details'
    // picker says it needs a connection before a choice is made.
    await act(async () => {
      card(fixtureIds.other).onToggle(card(fixtureIds.other).task, { x: 0, y: 0 });
    });
    await settled({ queued: true });
    expect(queuedMutations(replica()).map(({ kind }) => kind)).toEqual([
      "set-status",
      "set-completion"
    ]);
    await until(() => expect(inspectorNeedsConnection()).toBe(true));
  });

  it("gives a capture its picker from the cached workflow while set-status is advertised", async () => {
    await mount([fixtureSourceTask()]);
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

    // The row has no options until its create syncs; the card's controls get the global
    // workflow, showing its open default because Braindump assigns by default.
    const props = captured()!;
    expect(props.task.statusOptions).toBeUndefined();
    const shown = props.statusPickerTask(props.task);
    expect(shown.statusOptions?.map(({ id }) => id)).toEqual(
      DEFAULT_PLANNER_TASK_STATUSES.map(({ id }) => id)
    );
    expect(shown.status?.id).toBe(todo!.id);
    expect(props.statusChoiceNeedsConnection(props.task)).toBe(false);

    await act(async () => {
      await props.onSetStatus(props.task, doing!);
    });
    await settled({ queued: true });
    expect(queuedMutations(replica()).at(-1)?.kind).toBe("set-status");
    await until(() =>
      expect(captured()!.statusPickerTask(captured()!.task).status?.id).toBe(doing!.id)
    );
  });

  /**
   * Captures a task for a visible day through Quick Add and returns its card's task ID. A task
   * without a List uses the global workflow, wherever it is planned.
   */
  async function capture(title: string): Promise<string> {
    await act(async () => {
      injected.quickAddShell!.onActivate(null);
    });
    await until(() => expect(injected.quickAdd).not.toBeNull());
    await act(async () => {
      await submitOutcome(() =>
        Promise.resolve(
          injected.quickAdd!.onSubmit(
            quickAddValue({ title, plannedDestination: "2026-07-28" }),
            quickAddKeys,
            [],
            null
          )
        )
      );
    });
    // The recorded cards keep earlier entries, so the capture is the one the page lays out.
    const card = () => {
      const laidOut = new Set(
        [...document.querySelectorAll<HTMLElement>("[data-task-selection-id]")].map(
          (element) => element.dataset.taskSelectionId
        )
      );
      return [...injected.cards.values()].find(
        ({ task }) => task.title === title && laidOut.has(task.id)
      );
    };
    await until(() => expect(card()).toBeDefined());
    return card()!.task.id;
  }

  /** Command-clicks each task, as laid-out cards, then chooses a Status from the selection. */
  async function chooseForSelection(taskIds: readonly string[], status: PlannerTaskStatus) {
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([
      new DOMRect(0, 0, 1, 1)
    ] as unknown as DOMRectList);
    for (const taskId of taskIds) {
      await act(async () => {
        card(taskId).onEdit(card(taskId).task, {
          metaKey: true,
          ctrlKey: false,
          shiftKey: false,
          preventDefault() {}
        } as never);
      });
    }
    await act(async () => {
      await card(taskIds[0]!).onSetSelectionStatus(status);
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
    await mount([fixtureSourceTask()], { finePointer: true });
    await advertiseStatuses();
    await goOffline();
    const first = await capture("Call the printer");
    const second = await capture("Book the venue");
    await chooseForSelection([first, second], doing!);
    expect(queuedStatusTaskIds()).toEqual([first, second].sort());
  });

  it("chooses a Status for a capture and a synced task together", async () => {
    await mount(
      [
        fixtureSourceTask(),
        fixtureOtherTask({
          listId: null,
          status: todo,
          statusOptions: DEFAULT_PLANNER_TASK_STATUSES
        })
      ],
      { finePointer: true }
    );
    await advertiseStatuses();
    await goOffline();
    const captured = await capture("Call the printer");
    await chooseForSelection([fixtureIds.other, captured], doing!);
    expect(queuedStatusTaskIds()).toEqual([fixtureIds.other, captured].sort());
  });

  it("changes nothing when one selected task cannot take the Status", async () => {
    // The source task's List has Statuses off, so it has no Status to take.
    await mount(
      [
        fixtureSourceTask(),
        fixtureOtherTask({
          listId: null,
          status: todo,
          statusOptions: DEFAULT_PLANNER_TASK_STATUSES
        })
      ],
      { finePointer: true }
    );
    await advertiseStatuses();
    await goOffline();
    const captured = await capture("Call the printer");
    notices.records.length = 0;
    await chooseForSelection([fixtureIds.other, captured, fixtureIds.source], doing!);
    expect(queuedStatusTaskIds()).toEqual([]);
    expect(commandNotifications().map(({ title }) => title)).toContain(
      "That status is not available for every selected task, so nothing was changed."
    );
  });

  describe("recurring tasks in a selection", () => {
    const complete = DEFAULT_PLANNER_TASK_STATUSES.find(({ category }) => category === "complete")!;
    const recurring = (overrides: Partial<SyncTask> = {}) =>
      fixtureSourceTask({
        listId: null,
        status: todo,
        statusOptions: DEFAULT_PLANNER_TASK_STATUSES,
        recurrenceStatus: "active",
        ...overrides
      });
    const other = () =>
      fixtureOtherTask({
        listId: null,
        status: todo,
        statusOptions: DEFAULT_PLANNER_TASK_STATUSES
      });

    it("refuses a Complete status with an open recurring task, changing nothing", async () => {
      await mount([recurring(), other()], { finePointer: true });
      await advertiseStatuses();
      await goOffline();
      const captured = await capture("Call the printer");
      await chooseForSelection([fixtureIds.other, captured, fixtureIds.source], complete);
      expect(queuedStatusTaskIds()).toEqual([]);
      expect(commandNotifications().map(({ title }) => title)).toContain(
        "Recurring tasks are completed with their Complete action, so nothing was changed."
      );
    });

    it("needs a connection to reopen a completed recurring task, changing nothing", async () => {
      // A synced task earlier the same day is laid out, and so chosen for, before the occurrence.
      await mount(
        [
          recurring({
            status: complete,
            plannedDate: "2026-07-27",
            plannedStartMinutes: 540,
            completedAt: "2026-07-27T07:45:00.000Z"
          }),
          fixtureOtherTask({
            listId: null,
            status: todo,
            statusOptions: DEFAULT_PLANNER_TASK_STATUSES,
            plannedDate: "2026-07-27",
            plannedStartMinutes: 480
          })
        ],
        { finePointer: true }
      );
      await advertiseStatuses();
      await goOffline();
      await chooseForSelection([fixtureIds.other, fixtureIds.source], doing!);
      expect(queuedStatusTaskIds()).toEqual([]);
      expect(commandNotifications().map(({ title }) => title)).toContain(
        "Connect to the internet to change status for every selected task."
      );
    });
  });
});

describe("Planner status while the server advertises set-status", () => {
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
      { syncFeatures: fixtureStatusFeatures }
    );
    server.entitySnapshots = fixtureStatusCatalogSnapshots(DEFAULT_PLANNER_TASK_STATUSES);
    await act(async () => {
      await replica().sync();
    });
    expect(await replica().readProjectedEntities("status-catalog")).toHaveLength(2);
    await act(async () => {
      card(fixtureIds.source).onEdit(card(fixtureIds.source).task);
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
      card(fixtureIds.source).onToggle(card(fixtureIds.source).task, { x: 0, y: 0 });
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

describe("Planner List labels while the server advertises set-list-labels", () => {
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
  async function mountAdvertised(features: string) {
    await mount([fixtureSourceTask()], { syncFeatures: features });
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

  function toggleClient() {
    const client = card(fixtureIds.source).labelOptions.find(({ name }) => name === "Client")!;
    return settle(async () =>
      card(fixtureIds.source).onToggleLabel(card(fixtureIds.source).task, client, true)
    );
  }

  it("queues a List label on this device and syncs it, without the online PUT", async () => {
    await mountAdvertised(fixtureListLabelFeatures);

    const outcome = await toggleClient();
    await settled();

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "announcement": "Applied Client to Draft the brief.",
        "cards": [
          {
            "durationPending": false,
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

  it("queues a List label offline", async () => {
    await mountAdvertised(fixtureListLabelFeatures);
    await goOffline();

    const outcome = await toggleClient();
    await settled({ queued: true });

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "announcement": "Applied Client to Draft the brief.",
        "cards": [
          {
            "durationPending": false,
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
        "uploaded": [],
      }
    `);
  });

  it("queues the details label editor's List labels offline", async () => {
    await mountAdvertised(fixtureListLabelFeatures);
    await act(async () => {
      card(fixtureIds.source).onEdit(card(fixtureIds.source).task);
    });
    await until(() => expect(injected.inspector?.task.id).toBe(fixtureIds.source));
    await goOffline();
    const labels = card(fixtureIds.source).labelOptions.filter(({ name }) =>
      ["Focus", "Client"].includes(name)
    );

    const outcome = await settle(async () => {
      const saved = await injected.inspector!.onSetLabels!(injected.inspector!.task, labels);
      return { labelIds: saved.labelIds, labels: saved.labels };
    });
    await settled({ queued: true });

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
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
        "uploaded": [],
      }
    `);
  });

  it("keeps the online PUT while the kind is advertised but the labels are not cached", async () => {
    await mountAdvertised(fixtureListLabelKindOnly);

    const outcome = await toggleClient();
    await settled();

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "announcement": "Applied Client to Draft the brief.",
        "cards": [
          {
            "durationPending": false,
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
        "uploaded": [],
      }
    `);
  });

  it("needs a connection offline while the labels are not cached", async () => {
    await mountAdvertised(fixtureListLabelKindOnly);
    await goOffline();

    const outcome = await toggleClient();
    await settled({ queued: true });

    expect(trace({ outcome })).toMatchInlineSnapshot(`
      {
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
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
    return card(fixtureIds.source).listLabelsOffline;
  }

  async function openDetails() {
    await act(async () => {
      card(fixtureIds.source).onEdit(card(fixtureIds.source).task);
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
      details: inspector.listLabelsNeedConnection!(inspector.task)
    };
  }

  it("keeps the List's labels available offline once the labels are cached", async () => {
    await mountAdvertised(fixtureListLabelFeatures);
    await settled();
    await openDetails();
    expect(listLabelsOffline()).toEqual({ card: false, details: false });
    await goOffline();
    await settled({ queued: true });
    expect(listLabelsOffline()).toEqual({ card: false, details: false });
  });

  it("disables the List's labels offline while the labels are not cached", async () => {
    await mountAdvertised(fixtureListLabelKindOnly);
    await settled();
    await openDetails();
    expect(listLabelsOffline()).toEqual({ card: false, details: false });
    await goOffline();
    await settled({ queued: true });
    expect(listLabelsOffline()).toEqual({ card: true, details: true });
  });

  it("disables the List's labels offline before set-list-labels is advertised, as before", async () => {
    await mount([fixtureSourceTask()]);
    await settled();
    await openDetails();
    expect(listLabelsOffline()).toEqual({ card: false, details: false });
    await goOffline();
    await settled({ queued: true });
    expect(listLabelsOffline()).toEqual({ card: true, details: true });
  });
});

describe("Planner Quick Add when the List's version is unknown", () => {
  // The protocol cannot assign a List without its version, so the capture leaves the List out,
  // and the List labels, which need it, go with it. The follow-up names both, and its Retry
  // applies the List labels only after the List. The Planner loads its Lists once per mount, so
  // Retry reads the version again: the newer of the page's Lists, as they are then, and the
  // replica's catalog, which another page or tab may have refreshed since.
  const listLabelRequests = () =>
    requests.filter(({ method, path }) => method === "PUT" && path.endsWith("/list-labels"));
  const uploadedKinds = () => server.uploads.map(({ kind }) => kind);

  it("names the List labels with the List, and Retry applies both once a catalog refresh knows the List", async () => {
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

      const message =
        "Call the printer was created, but its List and List labels still need to be applied.";
      expect(followUp?.message).toBe(message);
      expect(uploadedKinds()).toEqual(["create", "set-labels"]);
      expect(listLabelRequests()).toEqual([]);

      // Still no version: the retry names both again, and the List labels wait for the List.
      await act(async () => {
        await expect(followUp!.retry()).rejects.toThrow(message);
      });
      await settled();
      expect(listLabelRequests()).toEqual([]);
      expect(uploadedKinds()).toEqual(["create", "set-labels"]);

      // Another page refreshes the catalog after the capture; the page's own Lists stay as loaded.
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
      expect(server.uploads.at(-1)).toMatchObject({
        kind: "assign-list",
        listId: fixtureIds.list,
        expectedListVersion: 3
      });
      expect(listLabelRequests()).toHaveLength(1);
      expect(listLabelRequests()[0]!.body).toMatchObject({
        listId: fixtureIds.list,
        labelIds: [fixtureIds.listLabel]
      });
    } finally {
      list.version = version;
    }
  });

  it("Retry uses the page's Lists as they are then, which arrived after the capture", async () => {
    // This device saved the List from an earlier answer that lacked its version, so the page
    // offers it from there and the capture leaves it out. The page's own Lists answer only after
    // the capture, and saving them fails, so only the page knows the version when Retry runs.
    const saved = { id: fixtureIds.list, name: "Work", icon: "briefcase", colorToken: null };
    injected.onReplica = (created) => {
      const load = created.loadTaskMetadataCatalog.bind(created);
      const save = created.updateTaskMetadataCatalog.bind(created);
      vi.spyOn(created, "loadTaskMetadataCatalog").mockImplementation(async () => {
        const catalog = await load();
        return {
          schemaVersion: 1,
          savedAt: instant,
          globalLabels: [],
          listLabels: [],
          ...catalog,
          lists: [saved as PlannerReplicaTaskMetadataList]
        };
      });
      vi.spyOn(created, "updateTaskMetadataCatalog").mockImplementation((update) =>
        update.lists ? Promise.reject(new Error("QuotaExceededError")) : save(update)
      );
    };
    const page = globalThis.fetch;
    let releaseLists!: () => void;
    const listsHeld = new Promise<void>((resolve) => {
      releaseLists = resolve;
    });
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "https://app.uredan.test");
      if (url.pathname === "/api/task-system/lists") await listsHeld;
      return page(input, init);
    });
    await mount([fixtureSourceTask()], { awaitLists: false });
    // The page passes each List's version with its option, which the option type leaves out.
    const offered = () =>
      card(fixtureIds.source).listOptions.find(({ id }) => id === fixtureIds.list) as
        { id: string; version?: number } | undefined;
    await until(() => expect(offered()).toMatchObject({ id: fixtureIds.list }));
    expect(offered()?.version).toBeUndefined();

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
    expect(server.uploads.map(({ kind }) => kind)).toEqual(["create"]);

    await act(async () => {
      releaseLists();
    });
    await until(() => expect(offered()?.version).toBe(3));
    await settled();

    await act(async () => {
      await followUp!.retry();
    });
    await settled();

    expect(server.uploads.map(({ kind }) => kind)).toEqual(["create", "assign-list"]);
    expect(server.uploads.at(-1)).toMatchObject({
      kind: "assign-list",
      listId: fixtureIds.list,
      expectedListVersion: 3
    });
  });

  it("keeps the version the page loaded when the replica's catalog is older", async () => {
    await mount([fixtureSourceTask()]);
    route = (method, path) => listLabelsResponse(server, method, path);
    await act(async () => {
      await replica().updateTaskMetadataCatalog({
        lists: [
          { id: fixtureIds.list, name: "Work", icon: "briefcase", colorToken: null, version: 2 }
        ]
      });
    });
    requests.length = 0;
    server.uploads.length = 0;

    await act(async () => {
      injected.quickAddShell!.onActivate(null);
    });
    await until(() => expect(injected.quickAdd).not.toBeNull());
    let outcome: Awaited<ReturnType<typeof submitOutcome>> | undefined;
    await act(async () => {
      outcome = await submitOutcome(() =>
        Promise.resolve(
          injected.quickAdd!.onSubmit(
            quickAddValue({ listId: fixtureIds.list, labelIds: [] }),
            quickAddKeys,
            [],
            null
          )
        )
      );
    });
    await settled();

    expect(outcome).toEqual({ result: "created" });
    expect(server.uploads.find(({ kind }) => kind === "assign-list")).toMatchObject({
      listId: fixtureIds.list,
      expectedListVersion: 3
    });
  });
});

describe("Planner Quick Add with List labels while the server advertises set-list-labels", () => {
  // Track C, C4 (ADR 0026, 2026-11-08 amendment): a capture queues its List labels with its
  // create while it can, and otherwise keeps the request after the create.
  const listLabelValue = () =>
    quickAddValue({
      listId: fixtureIds.list,
      labelIds: [fixtureIds.globalLabel, fixtureIds.listLabel]
    });

  async function mountAdvertised(features: string, labelSnapshots = fixtureLabelSnapshots()) {
    await mount([fixtureSourceTask()], { syncFeatures: features });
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
  const visibleTasks = () => visibleCards().map((id) => card(id).task);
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

    // The submit fails, so the composer keeps its text (QuickAddPanel's RejectedSubmit story),
    // and the notice gives the reason.
    expect(outcome).toEqual({ error: "Task creation failed" });
    expect(commandNotifications().map(({ title }) => title)).toEqual([
      "Restore the archived label before assigning it."
    ]);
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
});

describe("Planner Quick Add's List labels offline while the server advertises set-list-labels", () => {
  // Track C, C4 (ADR 0026, 2026-11-08 amendment): the composer disables a List's labels only
  // while a capture could not save them (`captureListLabelsNeedConnection`).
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
  }

  async function goOffline() {
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
  }

  const composerListLabelsOffline = () => injected.quickAdd!.listLabelsOffline ?? false;

  it("keeps the List's labels available offline once the labels are cached", async () => {
    await mountAdvertised(fixtureListLabelFeatures);
    await openQuickAdd();
    expect(composerListLabelsOffline()).toBe(false);
    await goOffline();
    await settled({ queued: true });
    expect(composerListLabelsOffline()).toBe(false);
  });

  it("disables the List's labels offline while the labels are not cached", async () => {
    await mountAdvertised(fixtureListLabelKindOnly);
    await openQuickAdd();
    expect(composerListLabelsOffline()).toBe(false);
    await goOffline();
    await settled({ queued: true });
    expect(composerListLabelsOffline()).toBe(true);
  });

  it("disables the List's labels offline before set-list-labels is advertised, as before", async () => {
    await mount([fixtureSourceTask()]);
    await openQuickAdd();
    expect(composerListLabelsOffline()).toBe(false);
    await goOffline();
    await settled({ queued: true });
    expect(composerListLabelsOffline()).toBe(true);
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

describe("Planner Move to Trash", () => {
  async function goOffline() {
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
  }

  /**
   * Moves the task to Trash from its details, as a person does. The details view shows a failure
   * the command throws, so it is returned here.
   */
  async function moveToTrash(taskId: string): Promise<string | null> {
    await act(async () => {
      card(taskId).onEdit(card(taskId).task);
    });
    await until(() => expect(injected.inspector?.task.id).toBe(taskId));
    let failure: string | null = null;
    await act(async () => {
      try {
        await injected.inspector!.onDelete!(injected.inspector!.task);
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
      }
    });
    return failure;
  }

  it("moves a task to Trash from its details and saves it", async () => {
    await mount([fixtureSourceTask(), fixtureOtherTask()]);

    await moveToTrash(fixtureIds.source);
    await settled();

    expect(trace()).toMatchInlineSnapshot(`
      {
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "notifications": [
          {
            "action": "Undo",
            "description": "Undo restores its previous placement.",
            "id": "planner-task-trash-undo",
            "kind": "action",
            "title": "Moved Draft the brief to Trash",
          },
        ],
        "queued": [],
        "requests": [],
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

    await moveToTrash(fixtureIds.source);
    await settled({ queued: true });

    expect(trace()).toMatchInlineSnapshot(`
      {
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "notifications": [
          {
            "action": "Undo",
            "description": "Undo restores its previous placement.",
            "id": "planner-task-trash-undo",
            "kind": "action",
            "title": "Moved Draft the brief to Trash",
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

    expect(trace({ failure, writes: write.mock.calls.length })).toMatchInlineSnapshot(`
      {
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "durationPending": false,
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "failure": ""Draft the brief" was not moved to Trash. Other changes were kept.",
        "notifications": [],
        "queued": [],
        "requests": [],
        "uploaded": [],
        "writes": 1,
      }
    `);
  });

  it("moves a recurring task to Trash only online, through the server", async () => {
    await mount([fixtureSourceTask({ recurrenceStatus: "active" }), fixtureOtherTask()]);
    await goOffline();
    const write = vi.spyOn(replica(), "delete");

    const failure = await moveToTrash(fixtureIds.source);
    await settled({ queued: true });

    expect(trace({ failure, writes: write.mock.calls.length })).toMatchInlineSnapshot(`
      {
        "announcement": "",
        "cards": [
          {
            "durationPending": false,
            "id": "<source>",
            "labelIds": [
              "<globalLabel>",
            ],
            "listId": "<list>",
            "title": "Draft the brief",
          },
          {
            "durationPending": false,
            "id": "<other>",
            "labelIds": [],
            "listId": null,
            "title": "Book the venue",
          },
        ],
        "failure": ""Draft the brief" was not moved to Trash. Other changes were kept.",
        "notifications": [],
        "queued": [],
        "requests": [],
        "uploaded": [],
        "writes": 0,
      }
    `);
  });
});
