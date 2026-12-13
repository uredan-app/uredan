/**
 * Shared fixtures for the page-client command characterization suites (LF-38).
 *
 * Planner and Tasks each render over a real fake-IndexedDB replica. A suite triggers a command
 * through the same callback its card or menu calls and records what the command did: the
 * mutations it queued or uploaded, the other requests it made, its notifications, and its
 * announcement. Generated identifiers are replaced with stable aliases so a trace compares
 * across runs and across the move of a command into `task-commands/`.
 */
import {
  notifications,
  type QuickAddOperationKeys,
  type QuickAddSubmitResult,
  type QuickAddValue,
  type TaskAttachmentDraft
} from "@uredan/ui";
import { vi } from "vitest";

import type { PlannerReplica } from "@/lib/planner-replica";
import {
  instant,
  jsonResponse,
  response,
  task,
  type SyncTask
} from "@/lib/planner-replica-test-support";
import type { PlannerSyncRequest } from "@/lib/planner-sync-protocol";

export const fixtureIds = {
  source: "00000000-0000-4000-8000-0000000000a1",
  other: "00000000-0000-4000-8000-0000000000a2",
  list: "00000000-0000-4000-8000-0000000000b1",
  otherList: "00000000-0000-4000-8000-0000000000b2",
  unknownList: "00000000-0000-4000-8000-0000000000b3",
  globalLabel: "00000000-0000-4000-8000-0000000000c1",
  otherGlobalLabel: "00000000-0000-4000-8000-0000000000c2",
  listLabel: "00000000-0000-4000-8000-0000000000d1",
  unknownLabel: "00000000-0000-4000-8000-0000000000e1",
  createMutation: "00000000-0000-4000-8000-000000000101",
  labelAssignment: "00000000-0000-4000-8000-000000000102",
  attachment: "00000000-0000-4000-8000-000000000103",
  serverTask: "00000000-0000-4000-8000-000000000104"
} as const;

const fixtureAliases = new Map<string, string>(
  Object.entries(fixtureIds).map(([name, id]) => [id, `<${name}>`])
);

export const fixtureLists = [
  {
    id: fixtureIds.list,
    name: "Work",
    icon: "briefcase",
    colorToken: null,
    sortKey: 1024,
    version: 3,
    archivedAt: null
  },
  {
    id: fixtureIds.otherList,
    name: "Home",
    icon: "home",
    colorToken: null,
    sortKey: 2048,
    version: 5,
    archivedAt: null
  }
];

export const fixtureGlobalLabels = [
  { id: fixtureIds.globalLabel, name: "Focus", version: 1, colorToken: "blue", archived: false },
  {
    id: fixtureIds.otherGlobalLabel,
    name: "Errand",
    version: 1,
    colorToken: "teal",
    archived: false
  }
];

export const fixtureListLabels = [
  {
    id: fixtureIds.listLabel,
    name: "Client",
    version: 2,
    listId: fixtureIds.list,
    colorToken: "amber",
    archived: false
  }
];

/** The task most suites act on: in the Work List, with a global, a List, and an unknown label. */
export function fixtureSourceTask(overrides: Partial<SyncTask> = {}): SyncTask {
  return task({
    id: fixtureIds.source,
    title: "Draft the brief",
    notes: "Keep it short",
    plannedMinutes: 45,
    priority: "high",
    plannedDate: "2026-07-28",
    listId: fixtureIds.list,
    version: 4,
    dueDate: "2026-07-30",
    dueTime: "09:30",
    labels: [{ id: fixtureIds.globalLabel, name: "Focus" }],
    ...overrides
  });
}

/** A second task, planned for tomorrow unless a case says otherwise. */
export function fixtureOtherTask(overrides: Partial<SyncTask> = {}): SyncTask {
  return task({
    id: fixtureIds.other,
    title: "Book the venue",
    plannedMinutes: 30,
    plannedDate: "2026-07-29",
    version: 2,
    ...overrides
  });
}

/** The operation keys a Quick Add panel hands its submit callback. */
export const quickAddKeys: QuickAddOperationKeys = {
  createMutationId: fixtureIds.createMutation,
  labelAssignmentIdempotencyKey: fixtureIds.labelAssignment
};

/** A Quick Add value: an unplanned, unlabeled task unless a case says otherwise. */
export function quickAddValue(overrides: Partial<QuickAddValue> = {}): QuickAddValue {
  return {
    title: "Call the printer",
    listId: null,
    plannedDestination: null,
    dueDate: null,
    dueTime: null,
    priority: "none",
    plannedMinutes: null,
    labelIds: [],
    ...overrides
  };
}

/** A staged image link; the suites record its upload instead of sending it. */
export function fixtureAttachment(): TaskAttachmentDraft {
  return {
    id: fixtureIds.attachment,
    kind: "image_url",
    url: "https://images.example.test/receipt.png"
  };
}

/** One attachment upload a command started. */
export type RecordedAttachmentUpload = {
  taskId: string;
  drafts: string[];
  /** The upload was made for the signed-in owner. */
  ownedByUser: boolean;
  /** The server already had the task when the upload started. */
  acknowledged: boolean;
};

/**
 * What a Quick Add submit returned to its panel: nothing, a follow-up (its retry is left out), or
 * the error the panel shows.
 */
export async function submitOutcome(submit: () => Promise<QuickAddSubmitResult>) {
  try {
    const result = await submit();
    return result
      ? { followUp: { id: result.followUp.id, message: result.followUp.message } }
      : { result: "created" };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Answers the List-label assignment of a created task and records it on the fake server. The
 * source task's own requests fall through.
 */
export function listLabelsResponse(
  server: FakeTaskServer,
  method: string,
  path: string,
  options: { fail?: boolean } = {}
): Response | undefined {
  const match = /^\/api\/task-system\/tasks\/([^/]+)\/list-labels$/.exec(path);
  if (method !== "PUT" || !match || match[1] === fixtureIds.source) return undefined;
  if (options.fail) return errorResponse(503);
  const updated = server.update(match[1]!, (current) => ({
    labels: [...current.labels, { id: fixtureIds.listLabel, name: "Client" }]
  }));
  return jsonResponse({
    taskId: match[1],
    taskVersion: updated.version,
    labels: updated.labels.map((label) => ({
      ...label,
      normalizedName: label.name.toLocaleLowerCase()
    }))
  });
}

/** A JSON error answer; the shared `jsonResponse` always answers 200. */
export function errorResponse(status: number, value: unknown = { error: "unavailable" }) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" }
  });
}

export type RecordedRequest = { method: string; path: string; body: unknown };

/**
 * Requests a command made, in order: writes and checklist reads. Sync, catalog and page reads,
 * and status-selection reads (a POST that only reads) are left out.
 */
export function isCommandRequest({ method, path }: { method: string; path: string }): boolean {
  if (path === "/api/sync") return false;
  if (path === "/api/task-system/statuses/tasks") return false;
  if (method !== "GET") return true;
  return /\/checklist$/.test(path);
}

export function parseRequestBody(init?: RequestInit): unknown {
  if (typeof init?.body !== "string") return null;
  try {
    return JSON.parse(init.body);
  } catch {
    return init.body;
  }
}

export type RecordedNotification = {
  kind: "message" | "info" | "success" | "warning" | "error" | "action";
  title: string;
  id?: string | number;
  description?: string;
  action?: string;
};

/**
 * Records every notification while keeping the real toaster out of the DOM test. Returns the
 * records and a way to press the action of the latest notification that has one.
 */
export function recordNotifications() {
  const records: RecordedNotification[] = [];
  const actions = new Map<string, () => void>();
  for (const kind of ["message", "info", "success", "warning", "error", "action"] as const) {
    vi.spyOn(notifications, kind).mockImplementation(((
      title: unknown,
      options?: {
        id?: string | number;
        description?: unknown;
        action?: { label?: unknown; onClick?: (event?: unknown) => void };
      }
    ) => {
      const record: RecordedNotification = { kind, title: String(title) };
      if (options?.id !== undefined) record.id = options.id;
      if (options?.description !== undefined) record.description = String(options.description);
      if (options?.action?.label !== undefined) {
        record.action = String(options.action.label);
        const onClick = options.action.onClick;
        if (onClick) actions.set(String(options.id ?? title), () => onClick(new Event("click")));
      }
      records.push(record);
      return options?.id ?? records.length;
    }) as never);
  }
  vi.spyOn(notifications, "dismiss").mockImplementation((id) => id ?? 0);
  return {
    records,
    press(id: string) {
      const action = actions.get(id);
      if (!action) throw new Error(`No notification action for ${id}`);
      action();
    }
  };
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * Replaces identifiers with aliases: fixture identifiers by name, and every other identifier by
 * its order of first appearance (`<new:1>`, `<new:2>`, …). One aliaser serves one trace, so the
 * same generated identifier keeps one alias across the outbox and the requests.
 */
export function createAliaser() {
  const generated = new Map<string, string>();
  function alias(id: string): string {
    const fixture = fixtureAliases.get(id.toLowerCase());
    if (fixture) return fixture;
    let value = generated.get(id);
    if (!value) {
      value = `<new:${generated.size + 1}>`;
      generated.set(id, value);
    }
    return value;
  }
  function apply<T>(value: T): T {
    if (typeof value === "string") return value.replace(UUID, alias) as T;
    if (Array.isArray(value)) return value.map(apply) as T;
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value).map(([key, entry]) => [key, apply(entry)])
      ) as T;
    }
    return value;
  }
  return apply;
}

/** The queued outbox mutations, oldest first, without their envelope bookkeeping. */
export function queuedMutations(replica: PlannerReplica) {
  return replica.getSnapshot().queuedChanges.map(({ mutation }) => {
    const {
      mutationId: _mutationId,
      clientCreatedAt: _createdAt,
      ...rest
    } = mutation as Record<string, unknown>;
    return rest;
  });
}

/** The mutations of one sync upload, as the server receives them. */
export function uploadedMutations(init?: RequestInit) {
  const request = parseRequestBody(init) as PlannerSyncRequest | null;
  return (request?.mutations ?? []).map((mutation) => {
    const {
      mutationId: _mutationId,
      clientCreatedAt: _createdAt,
      ...rest
    } = mutation as Record<string, unknown>;
    return rest;
  });
}

/** The List and label catalog both page clients read. Archived reads are empty. */
export function catalogResponse(url: URL): Response | null {
  const path = url.pathname;
  const archived = url.searchParams.get("archived") === "true";
  if (path === "/api/task-system/lists") {
    return jsonResponse({ lists: archived ? [] : fixtureLists });
  }
  if (path === "/api/task-system/labels") {
    return jsonResponse({ labels: archived ? [] : fixtureGlobalLabels });
  }
  if (path === `/api/task-system/lists/${fixtureIds.list}/labels`) {
    return jsonResponse({ labels: archived ? [] : fixtureListLabels });
  }
  if (path.startsWith("/api/task-system/lists/") && path.endsWith("/labels")) {
    return jsonResponse({ labels: [] });
  }
  if (path === "/api/task-system/saved-views") return jsonResponse({ views: [] });
  if (path === "/api/task-system/statuses/tasks") return jsonResponse({ selections: [] });
  if (path === "/api/task-system/statuses") return jsonResponse({ statuses: [] });
  return null;
}

/**
 * A task server for the suites. Sync applies each uploaded mutation at once and returns the
 * tasks it changed, as the real server does; the first pull returns every task. Online routes
 * record their writes with {@link FakeTaskServer.update}, and the next pull returns them.
 * Mutation kinds a suite does not model are acknowledged without a change.
 */
export class FakeTaskServer {
  readonly tasks = new Map<string, SyncTask>();
  /** Every uploaded mutation, in order, without its envelope bookkeeping. */
  readonly uploads: Record<string, unknown>[] = [];
  private revision = 1;
  private readonly changed = new Set<string>();

  /** The `x-uredan-sync-features` each sync answers with; none unless a case advertises a kind. */
  private readonly features: string | null;
  /** Entity snapshots for the next sync answer only, as a server sends them once requested. */
  entitySnapshots: unknown[] | null = null;

  constructor(seed: readonly SyncTask[], options: { features?: string } = {}) {
    for (const seeded of seed) this.tasks.set(seeded.id, seeded);
    this.features = options.features ?? null;
  }

  /** The tasks a Task Library page lists. */
  list(): SyncTask[] {
    return [...this.tasks.values()];
  }

  /** An online route's write: the task's next version, returned by the next pull. */
  update(taskId: string, change: (current: SyncTask) => Partial<SyncTask>): SyncTask {
    const current = this.tasks.get(taskId);
    if (!current) throw new Error(`The fake server has no task ${taskId}.`);
    const next = { ...current, ...change(current), version: (current.version ?? 0) + 1 };
    this.tasks.set(taskId, next);
    this.changed.add(taskId);
    return next;
  }

  private apply(mutation: Record<string, unknown>): string | null {
    const taskId = String(mutation.taskId);
    switch (mutation.kind) {
      case "create": {
        const created = mutation.task as Partial<SyncTask>;
        this.tasks.set(
          taskId,
          task({ ...created, id: taskId, version: 1, createdAt: instant, updatedAt: instant })
        );
        return taskId;
      }
      case "assign-list":
        this.update(taskId, () => ({ listId: (mutation.listId as string | null) ?? null }));
        return taskId;
      case "set-labels":
        this.update(taskId, () => ({ labels: mutation.labels as SyncTask["labels"] }));
        return taskId;
      case "set-list-labels": {
        // As `list_labels.assign_v2` applies it: only the List's partition becomes `labels`.
        const labels = mutation.labels as SyncTask["labels"];
        const replaced = new Set([
          ...(mutation.previousLabelIds as string[]),
          ...labels.map(({ id }) => id)
        ]);
        this.update(taskId, (current) => ({
          labels: [...current.labels.filter(({ id }) => !replaced.has(id)), ...labels]
        }));
        return taskId;
      }
      case "patch":
        this.update(taskId, () => mutation.values as Partial<SyncTask>);
        return taskId;
      case "set-completion":
        this.update(taskId, () => ({ completedAt: mutation.completed ? instant : null }));
        return taskId;
      case "correct-completed-timeline":
        this.update(taskId, () => ({
          plannedStartMinutes: mutation.plannedStartMinutes as number,
          plannedMinutes: mutation.plannedMinutes as number,
          completedAt: mutation.completedAt as string
        }));
        return taskId;
      case "split-duration": {
        // As `tasks.split_duration_v2` applies it: the source keeps its share, the copy is new.
        const createdTaskId = String(mutation.createdTaskId);
        this.update(taskId, () => ({ plannedMinutes: Number(mutation.originalPlannedMinutes) }));
        this.tasks.set(
          createdTaskId,
          task({
            ...(mutation.created as Partial<SyncTask>),
            id: createdTaskId,
            plannedMinutes: Number(mutation.createdPlannedMinutes),
            version: 1,
            createdAt: instant,
            updatedAt: instant
          })
        );
        this.changed.add(createdTaskId);
        return taskId;
      }
      case "group-as-checklist": {
        // As `tasks.group_as_checklist_v4` applies it: a new parent, each source an item in it.
        const parent = mutation.parent as Partial<SyncTask>;
        const sources = mutation.sources as Array<{
          taskId: string;
          itemId: string;
          title: string;
          completed: boolean;
        }>;
        this.tasks.set(
          taskId,
          task({
            ...parent,
            id: taskId,
            title: String(mutation.title),
            checklistProgress: {
              completed: sources.filter(({ completed }) => completed).length,
              total: sources.length
            },
            checklistItems: sources.map((source) => ({
              id: source.itemId,
              taskId: source.taskId,
              title: source.title,
              completed: source.completed,
              version: 1
            })),
            version: 1,
            createdAt: instant,
            updatedAt: instant
          })
        );
        this.changed.add(taskId);
        for (const source of sources) {
          this.update(source.taskId, () => ({
            parentTaskId: taskId,
            listId: parent.listId ?? null,
            plannedDate: null,
            backlogWeekStart: null,
            plannedStartMinutes: null
          }));
        }
        return taskId;
      }
      default:
        return null;
    }
  }

  readonly fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = parseRequestBody(init) as PlannerSyncRequest;
    this.uploads.push(...uploadedMutations(init));
    const firstPull = body.cursor === null;
    for (const mutation of body.mutations) this.apply(mutation as Record<string, unknown>);
    this.revision += 1;
    const revision = String(this.revision);
    const changed = firstPull ? [...this.tasks.keys()] : [...this.changed];
    this.changed.clear();
    const entitySnapshots = this.entitySnapshots;
    this.entitySnapshots = null;
    const answer = jsonResponse(
      response({
        ...(entitySnapshots ? { entitySnapshots: entitySnapshots as never } : {}),
        results: body.mutations.map(({ mutationId }) => ({
          mutationId,
          status: "applied" as const,
          revision
        })),
        changes: changed.map((taskId) => ({
          kind: "upsert" as const,
          revision,
          task: { ...this.tasks.get(taskId)!, revision }
        })),
        cursor: revision
      })
    );
    if (this.features) answer.headers.set("x-uredan-sync-features", this.features);
    return answer;
  }) as typeof fetch & ReturnType<typeof vi.fn>;
}

/**
 * Answers the List-label assignment route as the server does: the task's labels from `listId`
 * become `labelIds`, and the answer carries the task's List labels with its new version.
 * Returns undefined for any other request.
 */
export function assignListLabelsResponse(
  server: FakeTaskServer,
  method: string,
  path: string,
  body: unknown,
  options: { fail?: boolean } = {}
): Response | undefined {
  const match = /^\/api\/task-system\/tasks\/([^/]+)\/list-labels$/.exec(path);
  if (method !== "PUT" || !match) return undefined;
  if (options.fail) return errorResponse(503);
  const { listId, labelIds } = body as { listId: string; labelIds: string[] };
  const listLabels = fixtureListLabels.filter((label) => label.listId === listId);
  const updated = server.update(match[1]!, (current) => ({
    labels: [
      ...current.labels.filter(({ id }) => !listLabels.some((label) => label.id === id)),
      ...listLabels
        .filter((label) => labelIds.includes(label.id))
        .map(({ id, name }) => ({ id, name }))
    ]
  }));
  return jsonResponse({
    taskId: match[1],
    taskVersion: updated.version,
    labels: listLabels
      .filter((label) => updated.labels.some(({ id }) => id === label.id))
      .map((label) => ({ ...label, normalizedName: label.name.toLocaleLowerCase() }))
  });
}

/** A server that advertises Status choices through sync, with the workflows they resolve against. */
export const fixtureStatusFeatures = ["v1", "entity:status-catalog", "mutation:set-status"].join(
  ", "
);

/**
 * The status workflows as sync delivers them: the global workflow, with Statuses on and assigned
 * by default, and the fixture List inheriting it. Each status is one of `statuses`.
 */
export function fixtureStatusCatalogSnapshots(statuses: readonly unknown[]): unknown[] {
  const catalog = (id: string, listId: string | null, inherited: boolean) => ({
    entityId: id,
    revision: "2",
    entity: {
      id,
      listId,
      inherited,
      enabled: true,
      assignByDefault: !inherited,
      version: 1,
      statuses: inherited ? [] : statuses,
      createdAt: instant,
      updatedAt: instant
    }
  });
  return [
    {
      entityKind: "status-catalog",
      revision: "2",
      entities: [
        catalog("00000000-0000-4000-8000-0000000000c1", null, false),
        catalog("00000000-0000-4000-8000-0000000000c2", fixtureIds.list, true)
      ],
      next: null
    }
  ];
}

/** A server that advertises List-label changes through sync, with the labels they resolve against. */
export const fixtureListLabelFeatures = ["v1", "entity:label", "mutation:set-list-labels"].join(
  ", "
);

/** A server that advertises the kind but does not serve the label cache yet. */
export const fixtureListLabelKindOnly = ["v1", "mutation:set-list-labels"].join(", ");

/** The fixture's global and List labels as sync delivers them. */
export function fixtureLabelSnapshots(): unknown[] {
  const entity = (label: { id: string; name: string; version: number }, listId: string | null) => ({
    entityId: label.id,
    revision: "2",
    entity: {
      id: label.id,
      listId,
      name: label.name,
      normalizedName: label.name.toLocaleLowerCase(),
      icon: null,
      colorToken: "stone",
      sortKey: null,
      archivedAt: null,
      hasCustomIcon: false,
      version: label.version,
      createdAt: instant,
      updatedAt: instant
    }
  });
  return [
    {
      entityKind: "label",
      revision: "2",
      entities: [
        ...fixtureGlobalLabels.map((label) => entity(label, null)),
        ...fixtureListLabels.map((label) => entity(label, label.listId))
      ],
      next: null
    }
  ];
}
