// @vitest-environment happy-dom

/**
 * Characterization of route Quick Add's create command (LF-38): the Quick Add every other
 * authenticated route offers. Each case records what a submit does today, through the callback
 * the Quick Add panel calls, so moving the command into `task-commands/` can be checked against
 * unchanged expectations.
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuickAddPanelProps, QuickAddValue, TaskAttachmentDraft } from "@uredan/ui";

// Each case opens a replica over IndexedDB; a loaded runner needs the headroom.
vi.setConfig({ testTimeout: 180_000, hookTimeout: 60_000 });
import type { PlannerReplica, PlannerReplicaOptions } from "@/lib/planner-replica";
import {
  IDBKeyRange,
  jsonResponse,
  options,
  type SyncTask
} from "@/lib/planner-replica-test-support";
import {
  catalogResponse,
  createAliaser,
  FakeTaskServer,
  fixtureAttachment,
  fixtureIds,
  fixtureSourceTask,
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

const injected = vi.hoisted(() => ({
  replicaOptions: {} as Partial<PlannerReplicaOptions>,
  replicas: [] as PlannerReplica[],
  quickAddShell: null as { onActivate: (trigger: HTMLButtonElement | null) => void } | null,
  quickAdd: null as QuickAddPanelProps | null,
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
vi.mock("@/components/authenticated-product-shell", () => ({
  useProductShellQuickAdd: (options: {
    onActivate: (trigger: HTMLButtonElement | null) => void;
  }) => {
    injected.quickAddShell = options;
  }
}));
// The Quick Add panel is the seam: its submit callback is route Quick Add's create command.
vi.mock("@uredan/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/ui")>()),
  QuickAddPopup: ({ children }: { children: ReactNode }) => children,
  QuickAddPanel: (props: QuickAddPanelProps) => {
    injected.quickAdd = props;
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

import { RouteQuickAdd } from "./route-quick-add";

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
/** Tasks the page told other surfaces about, through `uredan:task-system-changed`. */
let changedTasks: string[];

function replica(): PlannerReplica {
  return injected.replicas[0]!;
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

async function mount(seed: SyncTask[]) {
  injected.replicas = [];
  injected.quickAddShell = null;
  injected.quickAdd = null;
  injected.attachmentUploads = [];
  server = new FakeTaskServer(seed);
  // A distinct owner per case keeps a replica left open by a failed case out of the next one.
  owner = `owner-${crypto.randomUUID()}`;
  injected.owner = owner;
  const fakeServer = server;
  injected.acknowledged = (taskId) => fakeServer.tasks.has(taskId);
  injected.replicaOptions = options(`route-quick-add-commands-${crypto.randomUUID()}`, {
    ownerId: owner,
    initialTasks: seed,
    fetch: tracked(server.fetch),
    online: () => online,
    retryDelaysMs: [0]
  });
  await act(async () => {
    root.render(
      <RouteQuickAdd
        offlineReplicaOwnerId={owner}
        offlineReplicaSessionBinding={"a".repeat(64)}
        canWrite
        mode="live"
        today="2026-07-28"
        productShellDesktopTrigger
      />
    );
  });
  await act(async () => {
    await replicaReaches(replica(), (snapshot) => snapshot.initialized || !!snapshot.storageError);
  });
  expect(replica().getSnapshot().storageError).toBeNull();
  await act(async () => {
    injected.quickAddShell!.onActivate(null);
  });
  // The List and label catalog has answered before a command runs.
  await until(() => {
    const panel = injected.quickAdd;
    expect(panel?.labelsLoading).toBe(false);
    expect(panel?.listOptions?.map(({ id }) => id)).toContain(fixtureIds.list);
  });
  await settled();
  requests.length = 0;
  server.uploads.length = 0;
  notices.records.length = 0;
  changedTasks.length = 0;
}

function announcement(): string {
  return container.querySelector('[role="status"]')?.textContent ?? "";
}

/** The page's error lines. */
function alerts(): string[] {
  return [...container.querySelectorAll('[role="alert"]')].map(
    (element) => element.textContent ?? ""
  );
}

async function quickAdd(value: QuickAddValue, attachments: TaskAttachmentDraft[] = []) {
  let outcome: Awaited<ReturnType<typeof submitOutcome>> | undefined;
  await act(async () => {
    outcome = await submitOutcome(() =>
      Promise.resolve(injected.quickAdd!.onSubmit(value, quickAddKeys, attachments, null))
    );
  });
  return outcome!;
}

/** Everything a submit did, with generated identifiers aliased. */
function trace(outcome: Awaited<ReturnType<typeof submitOutcome>>) {
  const alias = createAliaser();
  return alias({
    announcement: announcement(),
    alerts: alerts(),
    queued: queuedMutations(replica()),
    uploaded: server.uploads,
    requests: requests.filter(isCommandRequest),
    notifications: notices.records,
    changedTasks: [...changedTasks],
    attachmentUploads: injected.attachmentUploads,
    outcome
  });
}

function onTaskSystemChanged(event: Event) {
  changedTasks.push(String((event as CustomEvent<{ taskId?: string }>).detail?.taskId));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  online = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  window.localStorage.clear();
  window.history.replaceState({}, "", "/settings/profile");
  requests = [];
  server = new FakeTaskServer([]);
  route = () => undefined;
  notices = recordNotifications();
  changedTasks = [];
  window.addEventListener("uredan:task-system-changed", onTaskSystemChanged);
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
      throw new Error(`Unexpected route Quick Add request: ${method} ${path}`);
    })
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  window.removeEventListener("uredan:task-system-changed", onTaskSystemChanged);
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

describe("route Quick Add", () => {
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

  it("creates the task, its List, and its global label locally, then uploads once synced", async () => {
    await mount([fixtureSourceTask()]);
    route = (method, path) => listLabelsResponse(server, method, path);

    const outcome = await quickAdd(completeValue(), [fixtureAttachment()]);
    await until(() => expect(injected.attachmentUploads).toHaveLength(1));
    await settled();

    expect(trace(outcome)).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "announcement": "Synchronized Call the printer.",
        "attachmentUploads": [
          {
            "acknowledged": true,
            "drafts": [
              "<attachment>",
            ],
            "ownedByUser": true,
            "taskId": "<new:2>",
          },
        ],
        "changedTasks": [
          "<new:2>",
          "<new:2>",
          "<new:2>",
        ],
        "notifications": [],
        "outcome": {
          "result": "created",
        },
        "queued": [],
        "requests": [],
        "uploaded": [
          {
            "baseRevision": null,
            "clientId": "<new:1>",
            "clientSequence": "1",
            "kind": "create",
            "schemaVersion": 1,
            "task": {
              "backlogWeekStart": null,
              "dueDate": "2026-07-31",
              "dueTime": "16:00",
              "id": "<new:2>",
              "notes": null,
              "plannedDate": "2026-07-28",
              "plannedMinutes": 30,
              "plannedStartMinutes": null,
              "positionKey": "0000000000000000000000000512000000000000",
              "priority": "medium",
              "title": "Call the printer",
            },
            "taskId": "<new:2>",
          },
          {
            "baseRevision": "0",
            "clientId": "<new:1>",
            "clientSequence": "2",
            "expectedListVersion": 3,
            "kind": "assign-list",
            "listId": "<list>",
            "previousListId": null,
            "schemaVersion": 1,
            "taskId": "<new:2>",
          },
          {
            "baseRevision": "0",
            "clientId": "<new:1>",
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
            "taskId": "<new:2>",
          },
        ],
      }
    `);
  });

  it("holds the attachment upload until the server has the task, even when a sync fails", async () => {
    await mount([fixtureSourceTask()]);
    // The submit's own sync fails, so its drain settles while the create is still queued. Only
    // the acknowledgement wait keeps the upload from reaching a task the server does not have.
    const sync = server.fetch.getMockImplementation() as typeof fetch;
    let failingSyncs = 1;
    server.fetch.mockImplementation(((...args: Parameters<typeof fetch>) =>
      failingSyncs-- > 0
        ? Promise.resolve(new Response(null, { status: 503 }))
        : sync(...args)) as typeof fetch);

    const outcome = await quickAdd(quickAddValue({ plannedDestination: "2026-07-28" }), [
      fixtureAttachment()
    ]);
    await until(() => expect(injected.attachmentUploads).toHaveLength(1));
    await settled();

    expect(failingSyncs).toBeLessThan(0);
    expect(createAliaser()({ outcome, attachmentUploads: injected.attachmentUploads }))
      .toMatchInlineSnapshot(`
        {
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
          "outcome": {
            "result": "created",
          },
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
    await settled({ queued: true });

    expect(trace(outcome)).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "announcement": "Saved Call the printer on this device, waiting to sync.",
        "attachmentUploads": [],
        "changedTasks": [
          "<new:1>",
        ],
        "notifications": [],
        "outcome": {
          "followUp": {
            "id": "quick-add-follow-up:<new:1>",
            "message": "Call the printer was created, but its attachments still need to be uploaded.",
          },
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

  it("refuses a List the device does not offer before writing anything", async () => {
    await mount([fixtureSourceTask()]);

    const outcome = await quickAdd(quickAddValue({ listId: fixtureIds.unknownList }));
    await settled();

    expect(trace(outcome)).toMatchInlineSnapshot(`
      {
        "alerts": [
          "The selected List is no longer available.",
        ],
        "announcement": "",
        "attachmentUploads": [],
        "changedTasks": [],
        "notifications": [],
        "outcome": {
          "error": "The selected List is no longer available.",
        },
        "queued": [],
        "requests": [],
        "uploaded": [],
      }
    `);
  });

  it("creates the task on the server when the device cannot store it", async () => {
    await mount([fixtureSourceTask()]);
    vi.spyOn(replica(), "write").mockRejectedValue(new Error("QuotaExceededError"));
    route = (method, path, body) => {
      if (method === "POST" && path === "/api/task-system/tasks") {
        const { title } = body as { title: string };
        return jsonResponse({ task: { id: fixtureIds.serverTask, title, version: 1 } });
      }
      if (method === "PUT" && path === `/api/task-system/tasks/${fixtureIds.serverTask}/labels`) {
        return jsonResponse({
          taskId: fixtureIds.serverTask,
          taskVersion: 2,
          labels: [{ id: fixtureIds.globalLabel, name: "Focus", normalizedName: "focus" }]
        });
      }
      return undefined;
    };

    const outcome = await quickAdd(
      quickAddValue({ listId: fixtureIds.list, labelIds: [fixtureIds.globalLabel] })
    );
    await settled();

    expect(trace(outcome)).toMatchInlineSnapshot(`
      {
        "alerts": [],
        "announcement": "Created Call the printer.",
        "attachmentUploads": [],
        "changedTasks": [
          "<serverTask>",
          "<serverTask>",
        ],
        "notifications": [],
        "outcome": {
          "result": "created",
        },
        "queued": [],
        "requests": [
          {
            "body": {
              "backlogWeekStart": null,
              "dueDate": null,
              "dueTime": null,
              "listId": "<list>",
              "mutationId": "<createMutation>",
              "plannedDate": null,
              "plannedMinutes": null,
              "priority": "none",
              "title": "Call the printer",
            },
            "method": "POST",
            "path": "/api/task-system/tasks",
          },
          {
            "body": {
              "expectedTaskVersion": 1,
              "idempotencyKey": "<labelAssignment>",
              "labelIds": [
                "<globalLabel>",
              ],
            },
            "method": "PUT",
            "path": "/api/task-system/tasks/<serverTask>/labels",
          },
        ],
        "uploaded": [],
      }
    `);
  });
});
