import { describe, expect, it } from "vitest";

import {
  PLANNER_SYNC_SCHEMA_VERSION,
  SYNC_MUTATION_KINDS,
  syncMutationSchema
} from "./planner-sync-protocol";
import { canonicalMutationRequestHash, legacyMutationRequestHash } from "./planner-sync-server";

/**
 * Characterization of the receipt request hashes (offline coverage plan, step
 * A2). The legacy hash is `sha256(JSON.stringify(parsed))`, so it depends on
 * the key order of each mutation schema's output, which snapshots do not
 * record because they sort keys. A replay whose legacy hash changes is no
 * longer recognized as the same request by a receipt that has only that hash.
 * The digests and parsed JSON below were recorded before the mutation schemas
 * moved into per-family modules and must keep matching.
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

// Keys are deliberately out of schema order, so the parsed order is what is pinned.
const base = {
  kind: "",
  baseRevision: "4",
  taskId: ids.task,
  clientSequence: "7",
  clientId: ids.client,
  mutationId: ids.mutation,
  schemaVersion: PLANNER_SYNC_SCHEMA_VERSION
};

/** One request per mutation kind, plus the inputs that parsing rewrites. */
const requests: Record<string, Record<string, unknown>> = {
  create: {
    ...base,
    kind: "create",
    baseRevision: null,
    task: {
      positionKey,
      dueTime: "09:30",
      dueDate: "2026-12-01",
      backlogWeekStart: null,
      plannedDate: "2026-11-28",
      priority: "high",
      plannedStartMinutes: null,
      plannedMinutes: 30,
      notes: null,
      title: "  Offline capture  ",
      id: ids.task
    }
  },
  patch: {
    ...base,
    kind: "patch",
    expected: { priority: "none", notes: null, title: "Original" },
    values: { priority: "low", notes: "Notes", title: "Changed" }
  },
  "patch: due date": {
    ...base,
    kind: "patch",
    expected: { dueTime: null, dueDate: null },
    values: { dueTime: null, dueDate: "2026-12-01" }
  },
  "patch: legacy timeline without base": {
    ...base,
    kind: "patch",
    expected: {},
    values: { plannedStartMinutes: 600 }
  },
  "set-completion": { ...base, kind: "set-completion", completed: true },
  "correct-completed-timeline": {
    ...base,
    kind: "correct-completed-timeline",
    previousCompletedAt: instant,
    previousPlannedMinutes: null,
    previousPlannedStartMinutes: null,
    completedAt: instant,
    plannedMinutes: 30,
    plannedStartMinutes: 540
  },
  place: {
    ...base,
    kind: "place",
    afterId: ids.other,
    beforeId: null,
    previousPositionKey: positionKey,
    previousBacklogWeekStart: null,
    previousPlannedDate: "2026-11-28",
    positionKey,
    backlogWeekStart: null,
    plannedDate: "2026-11-29"
  },
  "assign-list": {
    ...base,
    kind: "assign-list",
    expectedListVersion: 2,
    previousListId: null,
    listId: ids.list
  },
  "assign-list: Braindump": {
    ...base,
    kind: "assign-list",
    previousListId: ids.list,
    listId: null
  },
  "set-labels": {
    ...base,
    kind: "set-labels",
    previousLabelIds: [],
    labels: [{ name: "Calls", id: ids.label }]
  },
  delete: { ...base, kind: "delete" },
  "set-status": {
    ...base,
    kind: "set-status",
    status: {
      position: 1,
      isDefault: false,
      category: "in_progress",
      colorToken: "amber",
      name: "Doing",
      id: ids.label
    },
    expectedCategory: "in_progress",
    previousStatusId: null,
    statusId: ids.label,
    catalogId: ids.other
  },
  "set-list-labels": {
    ...base,
    kind: "set-list-labels",
    previousLabelIds: [ids.other],
    labels: [{ name: "Design", id: ids.label }],
    listId: ids.list
  }
};

function hashes(raw: Record<string, unknown>) {
  const parsed = syncMutationSchema.parse(raw);
  return {
    parsed: JSON.stringify(parsed),
    legacy: legacyMutationRequestHash(parsed),
    canonical: canonicalMutationRequestHash(raw)
  };
}

describe("sync receipt request hash characterization", () => {
  it("covers every mutation kind", () => {
    expect(new Set(Object.values(requests).map(({ kind }) => kind))).toEqual(
      new Set(SYNC_MUTATION_KINDS)
    );
  });

  it("keeps each kind's parsed key order and legacy and canonical hashes", () => {
    expect(Object.fromEntries(Object.entries(requests).map(([name, raw]) => [name, hashes(raw)])))
      .toMatchInlineSnapshot(`
        {
          "assign-list": {
            "canonical": "bcecf505e9dc982acb5e3796d08cbbb8d02c97d19c961c9584db336b40f50411",
            "legacy": "75885b00a73716dea4a8dbedf40320b6e56ceefaf389562f5f13a955e276032f",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"assign-list","listId":"00000000-0000-4000-8000-000000000004","previousListId":null,"expectedListVersion":2}",
          },
          "assign-list: Braindump": {
            "canonical": "0de65c4a50dc907d3e88e6e487e491000c478623b3e6689ee7810b5bc152c8d4",
            "legacy": "372bebac908f0bb588b7bf4513261ed19a46f8fc7a5964188cd7d1e7dd6b961c",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"assign-list","listId":null,"previousListId":"00000000-0000-4000-8000-000000000004"}",
          },
          "correct-completed-timeline": {
            "canonical": "becd5469e3c9501396e177db606aa2fc5c1c3253a157dca63c9ebe90f75cd500",
            "legacy": "1e5ed0089ccbca637517336a31fd2356de744032d732cfa1d1c3dcc63a5919d9",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"correct-completed-timeline","plannedStartMinutes":540,"plannedMinutes":30,"completedAt":"2026-11-28T10:00:00.000Z","previousPlannedStartMinutes":null,"previousPlannedMinutes":null,"previousCompletedAt":"2026-11-28T10:00:00.000Z"}",
          },
          "create": {
            "canonical": "064d91b784689d3e5dad35ca3905d6861e43be3eca3fc8583480076f37fcefa6",
            "legacy": "06ae950386e76f521a2fd608ddc1657485abba492d7eea322ac189068118b4f7",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":null,"kind":"create","task":{"id":"00000000-0000-4000-8000-000000000003","title":"Offline capture","notes":null,"plannedMinutes":30,"plannedStartMinutes":null,"priority":"high","plannedDate":"2026-11-28","backlogWeekStart":null,"dueDate":"2026-12-01","dueTime":"09:30","positionKey":"0000000000000000000000000000000000001024"}}",
          },
          "delete": {
            "canonical": "60628b84296c897c4870655868292bb1cb1aacd9a3d1f34eb277da88f1171868",
            "legacy": "d7bfe2dd01a754834f7fe44f628fff4fbf0ecc9e36f37e46d049ba87caf400e6",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"delete"}",
          },
          "patch": {
            "canonical": "5e1246b9ab5e778cac223093b13221cda01f57815fa9179eac43998e886356bb",
            "legacy": "ec507c59ca8d819efa741f6905d8ba059cd21d46ea115ea699550aae5beacdc5",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"patch","values":{"title":"Changed","notes":"Notes","priority":"low"},"expected":{"title":"Original","notes":null,"priority":"none"}}",
          },
          "patch: due date": {
            "canonical": "bdb3aa631841d5201fd2d7be4f46d8a44f4b395d28102946210bd528c223dd49",
            "legacy": "417720914418aa398847a8796b27c3332f0c730cc2a0b5803829969562be1423",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"patch","values":{"dueDate":"2026-12-01","dueTime":null},"expected":{"dueDate":null,"dueTime":null}}",
          },
          "patch: legacy timeline without base": {
            "canonical": "c4f509a97cb695315c30e4b74466660dbdbc1bc74955e9ac728d0bb0e3534f7c",
            "legacy": "ff46932961075dd156f05ec870f366d3d704681f0f81bf2821bf8c7ecdac33ec",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"patch","values":{"plannedStartMinutes":600},"expected":{"plannedStartMinutes":null}}",
          },
          "place": {
            "canonical": "14164ab46107809a9af58357d7142c49c0201fe867a43a83fb99223ae9dd5814",
            "legacy": "c0bb1495ee5f57f9bb690007014a9146d9d992e53fd3bdcc428b78ab52c6b69b",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"place","plannedDate":"2026-11-29","backlogWeekStart":null,"positionKey":"0000000000000000000000000000000000001024","previousPlannedDate":"2026-11-28","previousBacklogWeekStart":null,"previousPositionKey":"0000000000000000000000000000000000001024","beforeId":null,"afterId":"00000000-0000-4000-8000-000000000006"}",
          },
          "set-completion": {
            "canonical": "32d00f38cbc70c6b3c7e682dccfe81759c6b64c418d1355b99dde333c15b38a7",
            "legacy": "18498d10627d1823effd13a7128b25488fecdbe44290269f9e1e437816669878",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"set-completion","completed":true}",
          },
          "set-labels": {
            "canonical": "6fa2ecb89f96092c80551f16475b1586c8935d3cb78ac1daac20fd20cbd7edf4",
            "legacy": "47c7b85a5b44808a8c2e813afad2710aed98142ea662214e5746447747467438",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"set-labels","labels":[{"id":"00000000-0000-4000-8000-000000000005","name":"Calls"}],"previousLabelIds":[]}",
          },
          "set-list-labels": {
            "canonical": "0c58eebdc4dfeba61f6737899cea960f2249e9ed16347cd32b56947dd1477978",
            "legacy": "c897dc05ee95561acb25419a25ffd089409a5b9a47e49211b77e497005ad4e76",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"set-list-labels","listId":"00000000-0000-4000-8000-000000000004","labels":[{"id":"00000000-0000-4000-8000-000000000005","name":"Design"}],"previousLabelIds":["00000000-0000-4000-8000-000000000006"]}",
          },
          "set-status": {
            "canonical": "f2e1a847f040c3003f28e95ee6f69e7eac6a32d2c07dd959bad0f44b24d0d119",
            "legacy": "7d2298caf0e4d8b34323f631f51a8387ebae2d3b6eb2dbb5f11725fe93adf0e2",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"set-status","catalogId":"00000000-0000-4000-8000-000000000006","statusId":"00000000-0000-4000-8000-000000000005","previousStatusId":null,"expectedCategory":"in_progress","status":{"id":"00000000-0000-4000-8000-000000000005","name":"Doing","colorToken":"amber","category":"in_progress","isDefault":false,"position":1}}",
          },
        }
      `);
  });
});
