import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  parsePlannerSyncResponse,
  PLANNER_SYNC_SCHEMA_VERSION,
  plannerSyncRequestEnvelopeSchema,
  plannerSyncRequestSchema,
  plannerSyncResponseSchema,
  SYNC_MUTATION_KINDS,
  syncChangeSchema,
  syncMutationReceiptIdentitySchema,
  syncMutationResultSchema,
  syncMutationSchema,
  syncTaskPlacementSchema,
  syncTaskSchema
} from "./planner-sync-protocol";

/**
 * Characterization of the sync wire contract (offline coverage plan, step A2).
 * The snapshot was recorded before the mutation schemas moved into per-family
 * modules; it must keep matching. It records the structure of every exported
 * schema and the exact outcome, including issue codes, paths and messages, of
 * a corpus that reaches each mutation kind and each of its refinements.
 *
 * Registering a later kind changes only what lists the union: the structure
 * digests of `syncMutationSchema` and `plannerSyncRequestSchema`, the kind
 * list, and the invalid-discriminator message. Track D's six kinds did exactly
 * that on 2026-12-08; `planner-sync-protocol/checklists.test.ts` covers their
 * refinements.
 */

const ids = {
  mutation: "00000000-0000-4000-8000-000000000001",
  client: "00000000-0000-4000-8000-000000000002",
  task: "00000000-0000-4000-8000-000000000003",
  list: "00000000-0000-4000-8000-000000000004",
  label: "00000000-0000-4000-8000-000000000005",
  other: "00000000-0000-4000-8000-000000000006"
};
const positionKey = `${"0".repeat(36)}1024`;
const instant = "2026-11-28T10:00:00.000Z";

const base = {
  schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
  mutationId: ids.mutation,
  clientId: ids.client,
  clientSequence: "7",
  taskId: ids.task,
  baseRevision: "4"
};

const createTask = {
  id: ids.task,
  title: "  Offline capture  ",
  notes: null,
  plannedMinutes: 30,
  plannedStartMinutes: null,
  priority: "high",
  plannedDate: "2026-11-28",
  backlogWeekStart: null,
  dueDate: null,
  dueTime: null,
  positionKey
};

const place = {
  ...base,
  kind: "place",
  plannedDate: "2026-11-29",
  backlogWeekStart: null,
  positionKey,
  previousPlannedDate: "2026-11-28",
  previousBacklogWeekStart: null,
  previousPositionKey: positionKey,
  beforeId: null,
  afterId: ids.other
};

const correctTimeline = {
  ...base,
  kind: "correct-completed-timeline",
  plannedStartMinutes: 540,
  plannedMinutes: 30,
  completedAt: instant,
  previousPlannedStartMinutes: null,
  previousPlannedMinutes: null,
  previousCompletedAt: instant
};

/** The task in Trash that a `restore` carries (Track B step B4). */
const trashedTask = {
  id: base.taskId,
  title: "Draft the brief",
  notes: null,
  plannedMinutes: 30,
  priority: "high",
  plannedDate: "2026-11-28",
  backlogWeekStart: null,
  positionKey,
  completedAt: null,
  rolloverCount: 0,
  version: 3,
  listId: null,
  organizationSortKey: null,
  dueDate: null,
  dueTime: null,
  checklistProgress: null,
  checklistPlannedMinutes: null,
  labels: [],
  workSessions: [],
  recurrenceStatus: null,
  reminder: null,
  revision: "4",
  createdAt: instant,
  updatedAt: instant
};

/** Each entry reaches one branch of the mutation schema. */
const mutationCorpus: Record<string, unknown> = {
  "create: valid": { ...base, baseRevision: null, kind: "create", task: createTask },
  "create: due date and time": {
    ...base,
    baseRevision: null,
    kind: "create",
    task: { ...createTask, dueDate: "2026-12-01", dueTime: "09:30" }
  },
  "create: weekly backlog": {
    ...base,
    baseRevision: null,
    kind: "create",
    task: { ...createTask, plannedDate: null, backlogWeekStart: "2026-11-23" }
  },
  "create: base revision": { ...base, kind: "create", task: createTask },
  "create: due time without date": {
    ...base,
    baseRevision: null,
    kind: "create",
    task: { ...createTask, dueTime: "09:30" }
  },
  "create: planned day and backlog": {
    ...base,
    baseRevision: null,
    kind: "create",
    task: { ...createTask, backlogWeekStart: "2026-11-23" }
  },
  "create: extra task key": {
    ...base,
    baseRevision: null,
    kind: "create",
    task: { ...createTask, revision: "4" }
  },
  "create: blank title": {
    ...base,
    baseRevision: null,
    kind: "create",
    task: { ...createTask, title: "   " }
  },
  "patch: title": {
    ...base,
    kind: "patch",
    values: { title: "Changed" },
    expected: { title: "Original" }
  },
  "patch: several fields": {
    ...base,
    kind: "patch",
    values: { notes: "Notes", plannedMinutes: 45, priority: "low" },
    expected: { notes: null, plannedMinutes: null, priority: "none" }
  },
  "patch: missing expected": {
    ...base,
    kind: "patch",
    values: { title: "Changed" },
    expected: {}
  },
  "patch: empty values": { ...base, kind: "patch", values: {}, expected: {} },
  "patch: due date": {
    ...base,
    kind: "patch",
    values: { dueDate: "2026-12-01", dueTime: null },
    expected: { dueDate: null, dueTime: null }
  },
  "patch: due date without time": {
    ...base,
    kind: "patch",
    values: { dueDate: "2026-12-01" },
    expected: { dueDate: null }
  },
  "patch: due date with title": {
    ...base,
    kind: "patch",
    values: { dueDate: "2026-12-01", dueTime: null, title: "Changed" },
    expected: { dueDate: null, dueTime: null, title: "Original" }
  },
  "patch: cleared due date keeps a time": {
    ...base,
    kind: "patch",
    values: { dueDate: null, dueTime: "09:00" },
    expected: { dueDate: "2026-12-01", dueTime: "09:00" }
  },
  "patch: timeline": {
    ...base,
    kind: "patch",
    values: { plannedStartMinutes: 600 },
    expected: { plannedStartMinutes: 540 }
  },
  "patch: legacy timeline without base": {
    ...base,
    kind: "patch",
    values: { plannedStartMinutes: 600 },
    expected: {}
  },
  "patch: timeline with title": {
    ...base,
    kind: "patch",
    values: { plannedStartMinutes: 600, title: "Changed" },
    expected: { plannedStartMinutes: 540, title: "Original" }
  },
  "patch: timeline off the day": {
    ...base,
    kind: "patch",
    values: { plannedStartMinutes: 1440 },
    expected: { plannedStartMinutes: null }
  },
  "patch: unknown field": {
    ...base,
    kind: "patch",
    values: { status: "done" },
    expected: { status: "todo" }
  },
  "set-completion: valid": { ...base, kind: "set-completion", completed: true },
  "set-completion: not boolean": { ...base, kind: "set-completion", completed: "yes" },
  "correct-completed-timeline: valid": correctTimeline,
  "correct-completed-timeline: past the day": {
    ...correctTimeline,
    plannedStartMinutes: 1430,
    plannedMinutes: 30
  },
  "correct-completed-timeline: missing previous": {
    ...correctTimeline,
    previousCompletedAt: undefined
  },
  "place: valid": place,
  "place: weekly backlog": {
    ...place,
    plannedDate: null,
    backlogWeekStart: "2026-11-30"
  },
  "place: planned day and backlog": { ...place, backlogWeekStart: "2026-11-30" },
  "place: previous planned day and backlog": {
    ...place,
    previousBacklogWeekStart: "2026-11-23"
  },
  "place: backlog not on Monday": {
    ...place,
    plannedDate: null,
    backlogWeekStart: "2026-11-29"
  },
  "place: invalid position key": { ...place, positionKey: "not-a-key" },
  "assign-list: List": {
    ...base,
    kind: "assign-list",
    listId: ids.list,
    previousListId: null,
    expectedListVersion: 2
  },
  "assign-list: Braindump": {
    ...base,
    kind: "assign-list",
    listId: null,
    previousListId: ids.list
  },
  "assign-list: List without version": {
    ...base,
    kind: "assign-list",
    listId: ids.list,
    previousListId: null
  },
  "assign-list: Braindump with version": {
    ...base,
    kind: "assign-list",
    listId: null,
    previousListId: ids.list,
    expectedListVersion: 2
  },
  "set-labels: valid": {
    ...base,
    kind: "set-labels",
    labels: [{ id: ids.label, name: "Calls" }],
    previousLabelIds: []
  },
  "set-labels: duplicate label": {
    ...base,
    kind: "set-labels",
    labels: [
      { id: ids.label, name: "Calls" },
      { id: ids.label, name: "Calls" }
    ],
    previousLabelIds: []
  },
  "set-labels: duplicate previous label": {
    ...base,
    kind: "set-labels",
    labels: [],
    previousLabelIds: [ids.label, ids.label]
  },
  "set-status: valid": {
    ...base,
    kind: "set-status",
    catalogId: ids.other,
    statusId: ids.label,
    previousStatusId: null,
    expectedCategory: "in_progress",
    status: {
      id: ids.label,
      name: "Doing",
      colorToken: "amber",
      category: "in_progress",
      isDefault: false,
      position: 2
    }
  },
  "set-status: definition is not the chosen status": {
    ...base,
    kind: "set-status",
    catalogId: ids.other,
    statusId: ids.label,
    previousStatusId: ids.list,
    expectedCategory: "complete",
    status: {
      id: ids.label,
      name: "Doing",
      colorToken: "amber",
      category: "in_progress",
      isDefault: false,
      position: 2
    }
  },
  "set-status: without the definition": {
    ...base,
    kind: "set-status",
    catalogId: ids.other,
    statusId: ids.label,
    previousStatusId: null,
    expectedCategory: "in_progress"
  },
  "set-list-labels: valid": {
    ...base,
    kind: "set-list-labels",
    listId: ids.list,
    labels: [{ id: ids.label, name: "Design" }],
    previousLabelIds: []
  },
  "set-list-labels: duplicate label": {
    ...base,
    kind: "set-list-labels",
    listId: ids.list,
    labels: [
      { id: ids.label, name: "Design" },
      { id: ids.label, name: "Design" }
    ],
    previousLabelIds: []
  },
  "set-list-labels: duplicate previous label": {
    ...base,
    kind: "set-list-labels",
    listId: ids.list,
    labels: [],
    previousLabelIds: [ids.label, ids.label]
  },
  "set-list-labels: without a List": {
    ...base,
    kind: "set-list-labels",
    listId: null,
    labels: [],
    previousLabelIds: []
  },
  "delete: valid": { ...base, kind: "delete" },
  "delete: extra key": { ...base, kind: "delete", reason: "done" },
  "restore: valid": { ...base, kind: "restore", task: trashedTask },
  "restore: another task": {
    ...base,
    kind: "restore",
    task: { ...trashedTask, id: ids.other }
  },
  "restore: without its task": { ...base, kind: "restore" },
  "set-organization-order: valid": {
    ...base,
    kind: "set-organization-order",
    listId: ids.list,
    beforeId: ids.other,
    afterId: null,
    organizationSortKey: 512,
    previousOrganizationSortKey: 2048,
    previousBeforeId: null,
    previousAfterId: ids.other,
    plannerSlots: [{ taskId: ids.task, positionKey }]
  },
  "set-organization-order: anchored on itself": {
    ...base,
    kind: "set-organization-order",
    listId: ids.list,
    beforeId: ids.task,
    afterId: null,
    organizationSortKey: 512,
    previousOrganizationSortKey: 2048,
    previousBeforeId: null,
    previousAfterId: ids.other,
    plannerSlots: [{ taskId: ids.task, positionKey }]
  },
  "set-organization-order: a slot twice": {
    ...base,
    kind: "set-organization-order",
    listId: ids.list,
    beforeId: ids.other,
    afterId: null,
    organizationSortKey: 512,
    previousOrganizationSortKey: 2048,
    previousBeforeId: null,
    previousAfterId: ids.other,
    plannerSlots: [
      { taskId: ids.task, positionKey },
      { taskId: ids.task, positionKey }
    ]
  },
  "unknown kind": { ...base, kind: "restore-from-trash" },
  "missing kind": { ...base },
  "newer schema version": { ...base, schemaVersion: 2, kind: "delete" },
  "owner identifier": { ...base, kind: "delete", ownerId: ids.other },
  "revision above BIGINT": { ...base, kind: "delete", baseRevision: "9223372036854775808" },
  "client sequence with leading zero": { ...base, kind: "delete", clientSequence: "07" },
  "not an object": "delete"
};

function outcome(schema: z.ZodType, value: unknown) {
  const parsed = schema.safeParse(value);
  return parsed.success
    ? { success: true, data: parsed.data }
    : {
        success: false,
        issues: parsed.error.issues.map(({ code, path, message }) => ({
          code,
          path: path.map(String),
          message
        }))
      };
}

const syncTask = {
  id: ids.task,
  title: "Task",
  notes: null,
  plannedMinutes: null,
  priority: "none",
  plannedDate: "2026-11-28",
  backlogWeekStart: null,
  positionKey,
  completedAt: null,
  rolloverCount: 0,
  revision: "4",
  createdAt: instant,
  updatedAt: instant
};

describe("planner sync protocol characterization", () => {
  it("keeps every exported schema's structure", () => {
    // A digest of each schema's JSON Schema form: any change to a field, enum,
    // bound, or strictness changes it. Refinements are covered by the corpus.
    const structure = (schema: z.ZodType) =>
      createHash("sha256")
        .update(JSON.stringify(z.toJSONSchema(schema, { io: "output", unrepresentable: "any" })))
        .digest("hex");
    expect({
      syncMutationSchema: structure(syncMutationSchema),
      plannerSyncRequestSchema: structure(plannerSyncRequestSchema),
      plannerSyncRequestEnvelopeSchema: structure(plannerSyncRequestEnvelopeSchema),
      plannerSyncResponseSchema: structure(plannerSyncResponseSchema),
      syncChangeSchema: structure(syncChangeSchema),
      syncMutationResultSchema: structure(syncMutationResultSchema),
      syncMutationReceiptIdentitySchema: structure(syncMutationReceiptIdentitySchema),
      syncTaskSchema: structure(syncTaskSchema),
      syncTaskPlacementSchema: structure(syncTaskPlacementSchema)
    }).toMatchSnapshot();
  });

  it("keeps the mutation kinds and their order", () => {
    expect(SYNC_MUTATION_KINDS).toEqual([
      "create",
      "patch",
      "set-completion",
      "correct-completed-timeline",
      "place",
      "assign-list",
      "set-labels",
      "delete",
      "set-status",
      "set-list-labels",
      "checklist-add",
      "checklist-reorder",
      "checklist-remove",
      "checklist-restore",
      "split-duration",
      "group-as-checklist",
      "add-attachment",
      "remove-attachment",
      "restore",
      "set-organization-order"
    ]);
  });

  it("parses every branch of the mutation corpus exactly as before", () => {
    expect(
      Object.fromEntries(
        Object.entries(mutationCorpus).map(([name, value]) => [
          name,
          outcome(syncMutationSchema, value)
        ])
      )
    ).toMatchSnapshot();
  });

  it("validates whole requests and the per-item envelope exactly as before", () => {
    const request = (mutations: unknown[], extra: Record<string, unknown> = {}) => ({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      scopeToken: "a".repeat(64),
      cursor: "4",
      continuation: null,
      mutations,
      ...extra
    });
    const requests = {
      "valid batch": request([mutationCorpus["patch: title"], mutationCorpus["delete: valid"]]),
      "one invalid item": request([mutationCorpus["patch: title"], mutationCorpus["unknown kind"]]),
      "continued pull with mutations": request([mutationCorpus["delete: valid"]], {
        continuation: { revision: "5", afterTaskId: ids.task }
      }),
      "item without mutation ID": request([{ kind: "delete" }]),
      "too many items": request(Array.from({ length: 26 }, () => mutationCorpus["delete: valid"]))
    };
    expect(
      Object.fromEntries(
        Object.entries(requests).map(([name, value]) => [
          name,
          {
            request: outcome(plannerSyncRequestSchema, value),
            envelope: outcome(plannerSyncRequestEnvelopeSchema, value),
            receiptIdentity: outcome(
              syncMutationReceiptIdentitySchema,
              (value.mutations as unknown[])[0]
            )
          }
        ])
      )
    ).toMatchSnapshot();
  });

  it("parses responses strictly on the server and tolerantly in browsers exactly as before", () => {
    const response = (overrides: Record<string, unknown>) => ({
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      results: [],
      changes: [],
      cursor: "4",
      continuation: null,
      hasMore: false,
      serverNow: instant,
      entitlement: { state: "active", canWrite: true, writeEndsAt: null },
      ...overrides
    });
    const responses = {
      "upsert and delete": response({
        changes: [
          { kind: "upsert", revision: "4", task: syncTask },
          { kind: "delete", revision: "5", taskId: ids.other }
        ]
      }),
      "every result status": response({
        results: [
          { mutationId: ids.mutation, status: "applied", revision: "4" },
          { mutationId: ids.mutation, status: "duplicate", revision: null },
          {
            mutationId: ids.mutation,
            status: "conflict",
            reason: "changed-field",
            fields: ["title"],
            serverTask: syncTask
          },
          { mutationId: ids.mutation, status: "rejected", reason: "not-found" }
        ]
      }),
      "unknown presentation values": response({
        changes: [
          {
            kind: "upsert",
            revision: "4",
            task: {
              ...syncTask,
              recurrenceStatus: "archived",
              reminder: { localDate: "2026-11-28" },
              workSessions: [{ id: ids.other }]
            }
          }
        ],
        results: [{ mutationId: ids.mutation, status: "rejected", reason: "expired" }],
        entitlement: { state: "grace", canWrite: false, writeEndsAt: null }
      }),
      "unknown change kind": response({ changes: [{ kind: "merge", revision: "4" }] }),
      "extra response key": response({ features: ["list"] })
    };
    expect(
      Object.fromEntries(
        Object.entries(responses).map(([name, value]) => [
          name,
          {
            strict: outcome(plannerSyncResponseSchema, value),
            tolerant: parsePlannerSyncResponse(value)
          }
        ])
      )
    ).toMatchSnapshot();
  });
});
