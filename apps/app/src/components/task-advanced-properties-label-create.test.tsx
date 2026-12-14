// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { TaskLabelPickerPopoverProps } from "@uredan/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlannerTask } from "@/lib/planner";
import { createPlannerReplica, type PlannerReplica } from "@/lib/planner-replica";
import {
  entitlement,
  indexedDB,
  instant,
  options,
  task as syncTask,
  type PlannerSyncRequest
} from "@/lib/planner-replica-test-support";
import { PLANNER_SYNC_SCHEMA_VERSION, type SyncEntityPayloads } from "@/lib/planner-sync-protocol";
import { setTaskGlobalLabels } from "@/lib/task-commands/fields";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const picker = vi.hoisted(() => ({ props: null as TaskLabelPickerPopoverProps | null }));

// The picker has its own stories for focus and announcements; these tests drive its callbacks.
vi.mock("@uredan/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@uredan/ui")>();
  return {
    ...actual,
    TaskLabelPickerPopover: (props: TaskLabelPickerPopoverProps) => {
      picker.props = props;
      return null;
    }
  };
});

import { TaskAdvancedProperties } from "./task-advanced-properties";

/**
 * **Create and apply** in task details (offline catalog UX amendment "inline label create in task
 * details"): while the Tasks sidebar's label edits save on this device, it saves the label there
 * and applies it through `onSetLabels`, after the create; otherwise it keeps the online request.
 * Against the real replica and a scripted `/api/sync`.
 */

const taskId = "d0000000-0000-4000-8000-00000000000d";
const listId = "e0000000-0000-4000-8000-00000000000e";
const errands = "b0000000-0000-4000-8000-000000000001";

const LABEL_KINDS = [
  "mutation:label-create",
  "mutation:label-update",
  "mutation:label-move",
  "mutation:label-set-archived"
];
const ADVERTISED = ["v1", "entity:label", ...LABEL_KINDS].join(", ");
const WITH_LIST_LABELS = [
  "v1",
  "entity:label",
  "entity:list",
  ...LABEL_KINDS,
  "mutation:set-list-labels"
].join(", ");

type Label = SyncEntityPayloads["label"];
type Mutation = PlannerSyncRequest["mutations"][number] & Record<string, unknown>;

function label(id: string, name: string): Label {
  return {
    id,
    listId: null,
    name,
    normalizedName: name.toLocaleLowerCase("en-US"),
    icon: null,
    colorToken: "stone",
    sortKey: null,
    archivedAt: null,
    hasCustomIcon: false,
    version: 1,
    createdAt: instant,
    updatedAt: instant
  };
}

const list = {
  id: listId,
  name: "Home",
  icon: null,
  colorToken: "teal",
  parentListId: null,
  sortKey: 1024,
  archivedAt: null,
  hasCustomIcon: false,
  version: 1,
  createdAt: instant,
  updatedAt: instant
} satisfies SyncEntityPayloads["list"];

function body(values: Record<string, unknown> = {}) {
  return {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    results: [],
    changes: [],
    cursor: "5",
    continuation: null,
    hasMore: false,
    serverNow: instant,
    entitlement,
    ...values
  };
}

const databases: string[] = [];
let container: HTMLDivElement;
let root: Root;
let pageFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  picker.props = null;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  // The panel's own reads (reminder, recurrence) and the online label create.
  pageFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    if (init?.method === "POST" && url.pathname.endsWith("/labels")) {
      const { command } = JSON.parse(String(init.body)) as {
        command: { id: string; name: string; colorToken: string };
      };
      return Response.json({
        label: {
          ...command,
          normalizedName: command.name.toLocaleLowerCase(),
          listId: url.pathname.startsWith("/api/task-system/lists/") ? listId : null,
          archived: false,
          version: 1
        }
      });
    }
    return Response.json({}, { status: 404 });
  });
  vi.stubGlobal("fetch", pageFetch);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

/**
 * A replica that holds the task (in the List with `inList`) and the server's `labels`, under
 * `advertised`. The server refuses a label create named in `takenOnServer`, a name it has but the
 * snapshot did not carry, with `conflict/already-exists` and leaves the rest of that request
 * unsettled, as it does; it applies everything else.
 */
async function replicaWith(
  labels: Label[],
  {
    advertised = ADVERTISED,
    inList = false,
    takenOnServer = [],
    archivedList = false
  }: {
    advertised?: string;
    inList?: boolean;
    takenOnServer?: string[];
    archivedList?: boolean;
  } = {}
) {
  const uploads: Mutation[][] = [];
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    const headers = init?.headers as Record<string, string>;
    const mutations = request.mutations as Mutation[];
    let reply = body(
      headers["x-uredan-sync-entity-snapshot"]
        ? {
            entitySnapshots: [
              {
                entityKind: "label",
                revision: "5",
                entities: labels.map((entity) => ({ entityId: entity.id, revision: "3", entity })),
                next: null
              },
              ...(advertised.includes("entity:list")
                ? [
                    {
                      entityKind: "list",
                      revision: "5",
                      entities: [
                        {
                          entityId: listId,
                          revision: "3",
                          entity: archivedList ? { ...list, archivedAt: instant } : list
                        }
                      ],
                      next: null
                    }
                  ]
                : [])
            ]
          }
        : {
            changes:
              request.cursor === null
                ? [
                    {
                      kind: "upsert",
                      revision: "4",
                      task: syncTask({
                        id: taskId,
                        title: "Call the plumber",
                        listId: inList ? listId : null,
                        revision: "4"
                      })
                    }
                  ]
                : []
          }
    );
    if (mutations.length > 0) {
      uploads.push(mutations);
      const taken = mutations.find(
        (mutation) =>
          mutation.kind === "label-create" &&
          takenOnServer.includes((mutation.label as { name: string }).name.toLocaleLowerCase())
      );
      reply = body({
        cursor: "6",
        results: taken
          ? [
              {
                mutationId: taken.mutationId,
                status: "conflict",
                reason: "already-exists",
                fields: [],
                serverTask: null
              }
            ]
          : mutations.map(({ mutationId }) => ({ mutationId, status: "applied", revision: "6" }))
      });
    }
    return new Response(JSON.stringify(reply), {
      headers: { "content-type": "application/json", "x-uredan-sync-features": advertised }
    });
  });
  const databaseName = `details-label-create-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const replica = createPlannerReplica(
    options(databaseName, { fetch: fetcher as typeof fetch, syncLeadership: false } as never)
  );
  await replica.initialize();
  // The first sync learns the advertisement and the task, the next takes the snapshots.
  await replica.sync();
  await replica.sync();
  expect(replica.getTask(taskId)).toBeDefined();
  return { replica, uploads };
}

function detailsTask(replica: PlannerReplica): PlannerTask {
  return replica.getTask(taskId)!;
}

/** As Planner and Tasks do: a global label saves in the replica; a List label is reported. */
type SetLabels = (
  task: PlannerTask,
  labels: readonly { id: string; name: string; listId?: string | null }[],
  changedScopeListId?: string | null
) => Promise<PlannerTask>;

function setLabelsThrough(replica: PlannerReplica) {
  return vi.fn(async (current: PlannerTask, labels: readonly { id: string; name: string }[]) =>
    setTaskGlobalLabels({ replica }, { taskId: current.id, labels })
  );
}

async function render(
  replica: PlannerReplica | undefined,
  task: PlannerTask,
  {
    online,
    onSetLabels,
    labelOptions = []
  }: {
    online: boolean;
    onSetLabels?: SetLabels;
    labelOptions?: { id: string; name: string; version: number }[];
  }
) {
  await act(async () => {
    root.render(
      <TaskAdvancedProperties
        task={task}
        today="2026-07-28"
        timeZone="Europe/Zagreb"
        mode="live"
        readOnly={false}
        online={online}
        list={task.listId ? { id: listId, name: "Home", icon: null } : null}
        labelOptions={labelOptions}
        onSetLabels={onSetLabels}
        checklistReplica={replica as never}
        onTaskMetadataChange={vi.fn()}
      />
    );
  });
}

/**
 * Renders once the panel holds the replica's labels: offline, Create shows only then. Online it
 * shows at once, and a create before the labels load keeps the online request.
 */
async function renderLoaded(
  replica: PlannerReplica,
  input: { online: boolean; onSetLabels: SetLabels }
) {
  await render(replica, detailsTask(replica), { ...input, online: false });
  await settle(() => expect(picker.props?.allowCreate).toBe(true));
  if (input.online) await render(replica, detailsTask(replica), input);
}

async function settle(assertion: () => void) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      assertion();
      return;
    } catch {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }
  assertion();
}

function queuedKinds(replica: PlannerReplica): string[] {
  return replica.getSnapshot().queuedChanges.map(({ mutation }) => mutation.kind);
}

function queued(replica: PlannerReplica, kind: string): Mutation {
  return replica.getSnapshot().queuedChanges.find(({ mutation }) => mutation.kind === kind)!
    .mutation as unknown as Mutation;
}

function labelRequests() {
  return pageFetch.mock.calls.filter(
    ([input, init]) => init?.method === "POST" && String(input).endsWith("/labels")
  );
}

async function create(name: string, scope: string | null = null) {
  await act(async () => {
    await picker.props!.onCreate!(name, "rose", scope);
  });
}

describe("Create and apply in task details", () => {
  it("saves the label and then its assignment on this device, offline", async () => {
    const { replica } = await replicaWith([label(errands, "Errands")]);
    const onSetLabels = setLabelsThrough(replica);
    const changed = vi.fn();
    window.addEventListener("uredan:task-system-changed", changed);
    await render(replica, detailsTask(replica), { online: false, onSetLabels });
    await settle(() => expect(picker.props?.allowCreate).toBe(true));

    await create("Calls");
    window.removeEventListener("uredan:task-system-changed", changed);

    expect(queuedKinds(replica)).toEqual(["label-create", "set-labels"]);
    const labelCreate = queued(replica, "label-create");
    expect(labelCreate.label).toEqual({
      listId: null,
      name: "Calls",
      icon: null,
      colorToken: "rose"
    });
    expect(queued(replica, "set-labels").labels).toEqual([
      { id: labelCreate.entityId, name: "Calls" }
    ]);
    expect(labelRequests()).toEqual([]);
    expect(picker.props?.selectedIds).toEqual([labelCreate.entityId]);
    expect(picker.props?.labels.map(({ name }) => name)).toContain("Calls");
    expect(picker.props?.error).toBeUndefined();
    // The other views read the label from the replica; a server re-read would not have it yet.
    expect(changed).not.toHaveBeenCalled();
  });

  it("uploads the create before the assignment that names it", async () => {
    const { replica, uploads } = await replicaWith([]);
    await renderLoaded(replica, { online: true, onSetLabels: setLabelsThrough(replica) });

    // Online too, as the sidebar's Create does: the assignment never names a label the server
    // does not have yet.
    await create("Calls");
    await act(async () => {
      await replica.sync();
    });

    expect(uploads.map((batch) => batch.map(({ kind }) => kind))).toEqual([
      ["label-create", "set-labels"]
    ]);
    expect(labelRequests()).toEqual([]);
    expect(replica.getSnapshot().queuedChanges).toEqual([]);
  });

  it("holds the assignment behind a create the server refuses for its name", async () => {
    const { replica } = await replicaWith([], { takenOnServer: ["calls"] });
    await renderLoaded(replica, { online: true, onSetLabels: setLabelsThrough(replica) });

    await create("Calls");
    await act(async () => {
      await replica.sync();
    });

    // The refused create needs attention in Review (B3b's Use existing or Rename), and the
    // assignment that names it waits for it, as every change naming a refused create does.
    const snapshot = replica.getSnapshot();
    expect(snapshot.conflicts).toEqual([
      expect.objectContaining({
        mutation: expect.objectContaining({ kind: "label-create" }),
        reason: "already-exists"
      })
    ]);
    expect(snapshot.queuedChanges).toEqual([
      expect.objectContaining({
        mutation: expect.objectContaining({ kind: "set-labels" }),
        heldBy: snapshot.conflicts[0]!.mutationId
      })
    ]);
  });

  it("refuses a name this device already has, saving nothing and keeping the reason", async () => {
    const { replica } = await replicaWith([label(errands, "Errands")]);
    const onSetLabels = setLabelsThrough(replica);
    await render(replica, detailsTask(replica), { online: false, onSetLabels });
    await settle(() => expect(picker.props?.allowCreate).toBe(true));

    await act(async () => {
      await expect(picker.props!.onCreate!(" errands ", "rose", null)).rejects.toThrow(
        "A label with that name already exists."
      );
    });

    expect(picker.props?.error).toBe("A label with that name already exists.");
    expect(queuedKinds(replica)).toEqual([]);
    expect(onSetLabels).not.toHaveBeenCalled();
  });

  it("keeps the online create, and hides Create offline, while the label kinds are not advertised", async () => {
    const { replica } = await replicaWith([], { advertised: "v1" });
    const onSetLabels = vi.fn(async (current: PlannerTask) => current);
    await render(replica, detailsTask(replica), { online: false, onSetLabels });
    await settle(() => expect(picker.props).not.toBeNull());
    expect(picker.props?.allowCreate).toBe(false);

    await render(replica, detailsTask(replica), { online: true, onSetLabels });
    expect(picker.props?.allowCreate).toBe(true);
    await create("Calls");

    expect(labelRequests()).toHaveLength(1);
    expect(queuedKinds(replica)).toEqual([]);
    expect(onSetLabels).toHaveBeenCalledWith(
      expect.objectContaining({ id: taskId }),
      [expect.objectContaining({ name: "Calls" })],
      null
    );
  });

  it("saves a List label on this device only while its assignment saves there too", async () => {
    const { replica } = await replicaWith([], { advertised: WITH_LIST_LABELS, inList: true });
    // A List label's assignment is the page's `set-list-labels`, reported here.
    const onSetLabels = vi.fn<SetLabels>(async (current) => current);
    await renderLoaded(replica, { online: true, onSetLabels });

    await create("Plumbing", listId);

    expect(queuedKinds(replica)).toEqual(["label-create"]);
    const labelCreate = queued(replica, "label-create");
    expect(labelCreate.label).toMatchObject({ listId, name: "Plumbing" });
    expect(onSetLabels).toHaveBeenCalledWith(
      expect.objectContaining({ id: taskId }),
      [expect.objectContaining({ id: labelCreate.entityId, listId })],
      listId
    );
    expect(labelRequests()).toEqual([]);
  });

  it("keeps a List label's online create while its assignment would go online", async () => {
    // Label kinds advertised, `set-list-labels` not: the List's assignment keeps its online PUT,
    // which must not name a label still queued on this device.
    const { replica } = await replicaWith([], {
      advertised: ["v1", "entity:label", "entity:list", ...LABEL_KINDS].join(", "),
      inList: true
    });
    const onSetLabels = vi.fn<SetLabels>(async (current) => current);
    await renderLoaded(replica, { online: true, onSetLabels });

    await create("Plumbing", listId);

    expect(queuedKinds(replica)).toEqual([]);
    expect(labelRequests().map(([input]) => String(input))).toEqual([
      `/api/task-system/lists/${listId}/labels`
    ]);
  });

  it("says a List label needs a connection offline while its assignment would go online", async () => {
    const { replica } = await replicaWith([], {
      advertised: ["v1", "entity:label", "entity:list", ...LABEL_KINDS].join(", "),
      inList: true
    });
    const onSetLabels = vi.fn<SetLabels>(async (current) => current);
    await render(replica, detailsTask(replica), { online: false, onSetLabels });
    await settle(() => expect(picker.props?.allowCreate).toBe(true));
    // The picker disables "Only in Home" here; a create that reaches the panel anyway saves nothing.
    expect(picker.props?.listLabelsOffline).toBe(true);

    await act(async () => {
      await expect(picker.props!.onCreate!("Plumbing", "rose", listId)).rejects.toThrow();
    });

    expect(picker.props?.error).toBe("Connect to the internet to create this label.");
    expect(queuedKinds(replica)).toEqual([]);
    expect(labelRequests()).toEqual([]);
    expect(onSetLabels).not.toHaveBeenCalled();
  });
});

describe("Create and apply's failure reasons", () => {
  const GENERAL = "The label could not be created and applied. Try again.";

  /** Online with the label kinds off, so the create is today's request, answered by `reply`. */
  async function createOnline(reply: () => Response | Promise<Response>, scope: string | null) {
    pageFetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "POST" && String(input).endsWith("/labels")
        ? reply()
        : Response.json({}, { status: 404 })
    );
    const { replica } = await replicaWith([], { advertised: "v1", inList: scope !== null });
    const onSetLabels = vi.fn<SetLabels>(async (current) => current);
    await render(replica, detailsTask(replica), { online: true, onSetLabels });
    await settle(() => expect(picker.props?.allowCreate).toBe(true));
    await act(async () => {
      await expect(picker.props!.onCreate!("Calls", "rose", scope)).rejects.toThrow();
    });
    expect(onSetLabels).not.toHaveBeenCalled();
    return picker.props?.error;
  }

  it("shows the general message, not the browser's, when the connection drops", async () => {
    const error = await createOnline(() => {
      throw new TypeError("Failed to fetch");
    }, null);

    expect(error).toBe(GENERAL);
  });

  it("shows the general message, not a server error's text", async () => {
    const error = await createOnline(
      () =>
        Response.json(
          { error: 'duplicate key value violates unique constraint "labels_pkey"' },
          { status: 500 }
        ),
      null
    );

    expect(error).toBe(GENERAL);
  });

  // The reasons match exactly: a server message that only contains one may carry anything else.
  it.each([
    [
      "extra text after it",
      'A label with that name already exists. (constraint "labels_owner_name")'
    ],
    ["extra text before it", "Error: At most 500 labels can be active or archived."]
  ])("shows the general message for an allowed reason with %s", async (_case, message) => {
    const error = await createOnline(
      () => Response.json({ error: message, code: "DUPLICATE" }, { status: 409 }),
      null
    );

    expect(error).toBe(GENERAL);
  });

  it.each([
    ["a refused name", "A label with that name already exists.", 409, "DUPLICATE", null],
    [
      "the 500-label limit",
      "At most 500 labels can be active or archived.",
      409,
      "LIMIT_REACHED",
      null
    ],
    ["an archived List", "Restore the List before changing its labels.", 409, "CONFLICT", listId],
    ["a missing List", "The List was not found.", 404, "NOT_FOUND", listId]
  ])("shows the server's reason for %s", async (_case, reason, status, code, scope) => {
    const error = await createOnline(
      () => Response.json({ error: reason, code }, { status }),
      scope
    );

    expect(error).toBe(reason);
  });

  it("shows this device's reason for the 500-label limit", async () => {
    const full = Array.from({ length: 500 }, (_, index) =>
      label(`b0000000-0000-4000-8000-${String(index + 2).padStart(12, "0")}`, `Label ${index}`)
    );
    const { replica } = await replicaWith(full);
    const onSetLabels = setLabelsThrough(replica);
    await render(replica, detailsTask(replica), { online: false, onSetLabels });
    await settle(() => expect(picker.props?.allowCreate).toBe(true));

    await act(async () => {
      await expect(picker.props!.onCreate!("Calls", "rose", null)).rejects.toThrow();
    });

    expect(picker.props?.error).toBe("At most 500 labels can be active or archived.");
    expect(queuedKinds(replica)).toEqual([]);
  });

  it("shows this device's reason for an archived List", async () => {
    const { replica } = await replicaWith([], {
      advertised: WITH_LIST_LABELS,
      inList: true,
      archivedList: true
    });
    const onSetLabels = vi.fn<SetLabels>(async (current) => current);
    await render(replica, detailsTask(replica), { online: false, onSetLabels });
    await settle(() => expect(picker.props?.allowCreate).toBe(true));

    await act(async () => {
      await expect(picker.props!.onCreate!("Plumbing", "rose", listId)).rejects.toThrow();
    });

    expect(picker.props?.error).toBe("Restore the List before changing its labels.");
    expect(queuedKinds(replica)).toEqual([]);
  });
});
