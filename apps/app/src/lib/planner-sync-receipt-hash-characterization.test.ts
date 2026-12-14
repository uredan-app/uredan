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
  },
  // Track D (ADR 0034, 2026-11-08 amendment), recorded when the kinds were registered.
  "checklist-add": {
    ...base,
    kind: "checklist-add",
    affectedTaskIds: [ids.other],
    childListId: ids.list,
    beforeId: null,
    afterId: null,
    items: [{ title: "  Passport  ", taskId: ids.other, itemId: ids.label }]
  },
  "checklist-reorder": {
    ...base,
    kind: "checklist-reorder",
    affectedTaskIds: [],
    previousBeforeId: ids.label,
    previousAfterId: null,
    beforeId: null,
    afterId: ids.label,
    childTaskId: ids.other
  },
  "checklist-remove": {
    ...base,
    kind: "checklist-remove",
    affectedTaskIds: [ids.other],
    childTaskId: ids.other
  },
  "checklist-restore": {
    ...base,
    kind: "checklist-restore",
    affectedTaskIds: [ids.other],
    beforeId: null,
    afterId: null,
    completed: true,
    title: "Passport",
    itemVersion: 2,
    itemId: ids.label,
    childTaskId: ids.other
  },
  "split-duration": {
    ...base,
    kind: "split-duration",
    affectedTaskIds: [ids.other],
    created: {
      labels: [],
      dueTime: null,
      dueDate: null,
      listId: null,
      organizationSortKey: 2048,
      positionKey,
      plannedStartMinutes: 600,
      backlogWeekStart: null,
      plannedDate: "2026-11-28",
      priority: "none",
      notes: null,
      title: "Write report"
    },
    expectedPlannedMinutes: 90,
    createdPlannedMinutes: 30,
    originalPlannedMinutes: 60,
    createdTaskId: ids.other
  },
  "group-as-checklist": {
    ...base,
    kind: "group-as-checklist",
    baseRevision: null,
    affectedTaskIds: [ids.other, ids.label],
    sources: [ids.other, ids.label].map((taskId, index) => ({
      backlogWeekStart: null,
      plannedDate: "2026-11-28",
      listId: null,
      completed: index === 1,
      title: `Errand ${index + 1}`,
      itemId: `00000000-0000-4000-8000-00000000001${index}`,
      baseRevision: "3",
      taskId
    })),
    parent: {
      organizationSortKey: 1024,
      positionKey,
      backlogWeekStart: null,
      plannedDate: "2026-11-28",
      listId: null
    },
    title: "  Errands  "
  },
  "add-attachment": {
    ...base,
    kind: "add-attachment",
    pathname: `task-attachments/owner/${ids.task}/${ids.other}/receipt-random.png`,
    sha256: "0123456789abcdef".repeat(4),
    sizeBytes: 2048,
    contentType: "image/png",
    filename: "receipt.png",
    attachmentId: ids.other
  },
  "remove-attachment": {
    ...base,
    kind: "remove-attachment",
    attachmentId: ids.other
  },
  restore: {
    ...base,
    kind: "restore",
    task: {
      id: ids.task,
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
    }
  },
  "set-organization-order": {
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
          "add-attachment": {
            "canonical": "a81b54ef7371f438a2f4cb1b9ea168387137c40c9f96c42645f198bf8a717a90",
            "legacy": "7f0428c8a53c4235244421bb4c75b841636a43248a6ffef539ec05bf73603f6a",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"add-attachment","attachmentId":"00000000-0000-4000-8000-000000000006","filename":"receipt.png","contentType":"image/png","sizeBytes":2048,"sha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","pathname":"task-attachments/owner/00000000-0000-4000-8000-000000000003/00000000-0000-4000-8000-000000000006/receipt-random.png"}",
          },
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
          "checklist-add": {
            "canonical": "6bea7722d5f32ce8f78bb33444736f1b04796c795f825e9522d7faec0e29923d",
            "legacy": "fcf357d1997913d8b5537468bddcbe5a6ebb82dd2b6c390bab764456e71f5bd9",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"checklist-add","items":[{"itemId":"00000000-0000-4000-8000-000000000005","taskId":"00000000-0000-4000-8000-000000000006","title":"Passport"}],"afterId":null,"beforeId":null,"childListId":"00000000-0000-4000-8000-000000000004","affectedTaskIds":["00000000-0000-4000-8000-000000000006"]}",
          },
          "checklist-remove": {
            "canonical": "4b971b16fd98f5e2f2f0ccabb54912a31e6613cb95385837dc757df1d7d2f737",
            "legacy": "f006056be741adf49d10185b8b50d7da47c41c7b70457fcebbf0afce4ae2bfe0",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"checklist-remove","childTaskId":"00000000-0000-4000-8000-000000000006","affectedTaskIds":["00000000-0000-4000-8000-000000000006"]}",
          },
          "checklist-reorder": {
            "canonical": "85136c57114dd1eb00afc383c0c89151764627ed5787fa6b598fb63541dbb4c3",
            "legacy": "df4e8885683b63822c8e37104fe97f6538a3902d2449627058c7a756279dced5",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"checklist-reorder","childTaskId":"00000000-0000-4000-8000-000000000006","afterId":"00000000-0000-4000-8000-000000000005","beforeId":null,"previousAfterId":null,"previousBeforeId":"00000000-0000-4000-8000-000000000005","affectedTaskIds":[]}",
          },
          "checklist-restore": {
            "canonical": "7c4d20df64e1ad6019c24f3bbc4454d55f8d9f38bc07720f933d59a5698721ad",
            "legacy": "005534f7186815fb94b6112640f0158e35f10a86c4d542a3f6f9e4b530b76d73",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"checklist-restore","childTaskId":"00000000-0000-4000-8000-000000000006","itemId":"00000000-0000-4000-8000-000000000005","itemVersion":2,"title":"Passport","completed":true,"afterId":null,"beforeId":null,"affectedTaskIds":["00000000-0000-4000-8000-000000000006"]}",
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
          "group-as-checklist": {
            "canonical": "b16302bf9ed17a7014dc1cd612ec619e41ef324d4a3d617f5bd7cb2bbe4be71e",
            "legacy": "54e2417c48a47407f94ba0d3f7d597c81e2eb0d1b8d9cb9715509f5351290f29",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":null,"kind":"group-as-checklist","title":"Errands","parent":{"listId":null,"plannedDate":"2026-11-28","backlogWeekStart":null,"positionKey":"0000000000000000000000000000000000001024","organizationSortKey":1024},"sources":[{"taskId":"00000000-0000-4000-8000-000000000006","baseRevision":"3","itemId":"00000000-0000-4000-8000-000000000010","title":"Errand 1","completed":false,"listId":null,"plannedDate":"2026-11-28","backlogWeekStart":null},{"taskId":"00000000-0000-4000-8000-000000000005","baseRevision":"3","itemId":"00000000-0000-4000-8000-000000000011","title":"Errand 2","completed":true,"listId":null,"plannedDate":"2026-11-28","backlogWeekStart":null}],"affectedTaskIds":["00000000-0000-4000-8000-000000000006","00000000-0000-4000-8000-000000000005"]}",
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
          "remove-attachment": {
            "canonical": "d50f195d2377c864fff4f000b935450777ac1392261d4ed1cc0af483e57eeb01",
            "legacy": "94ad553248b7eee2ebc82d0d8f3ec0ab4ba17e1ae0ab2380f8216cdc734a56c6",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"remove-attachment","attachmentId":"00000000-0000-4000-8000-000000000006"}",
          },
          "restore": {
            "canonical": "c119256c90f5c56a748695537519b956dbe046d936a47c4e68db60c2ef14e070",
            "legacy": "c299c13e4515cb8af2ebf568fc089dca277c7a767afb8ed439e4b48fc834627b",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"restore","task":{"id":"00000000-0000-4000-8000-000000000003","title":"Draft the brief","notes":null,"plannedMinutes":30,"priority":"high","plannedDate":"2026-11-28","backlogWeekStart":null,"positionKey":"0000000000000000000000000000000000001024","completedAt":null,"rolloverCount":0,"version":3,"listId":null,"organizationSortKey":null,"dueDate":null,"dueTime":null,"checklistProgress":null,"checklistPlannedMinutes":null,"labels":[],"workSessions":[],"recurrenceStatus":null,"reminder":null,"revision":"4","createdAt":"2026-11-28T10:00:00.000Z","updatedAt":"2026-11-28T10:00:00.000Z"}}",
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
          "set-organization-order": {
            "canonical": "30732ee067a5a6f97e9e8d0cc2be078556069d271a80f25b8f197f7f6996abb5",
            "legacy": "cc9cc6ec50718aadfbfbea6332d7574032fc329d7bdd95c4455698c8e38d81bd",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"set-organization-order","listId":"00000000-0000-4000-8000-000000000004","beforeId":"00000000-0000-4000-8000-000000000006","afterId":null,"organizationSortKey":512,"previousOrganizationSortKey":2048,"previousBeforeId":null,"previousAfterId":"00000000-0000-4000-8000-000000000006","plannerSlots":[{"taskId":"00000000-0000-4000-8000-000000000003","positionKey":"0000000000000000000000000000000000001024"}]}",
          },
          "set-status": {
            "canonical": "f2e1a847f040c3003f28e95ee6f69e7eac6a32d2c07dd959bad0f44b24d0d119",
            "legacy": "7d2298caf0e4d8b34323f631f51a8387ebae2d3b6eb2dbb5f11725fe93adf0e2",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"set-status","catalogId":"00000000-0000-4000-8000-000000000006","statusId":"00000000-0000-4000-8000-000000000005","previousStatusId":null,"expectedCategory":"in_progress","status":{"id":"00000000-0000-4000-8000-000000000005","name":"Doing","colorToken":"amber","category":"in_progress","isDefault":false,"position":1}}",
          },
          "split-duration": {
            "canonical": "5cd77bbf084085c3ee121572e16ff1060f6d139c23a58c5a41af643adcafd8d3",
            "legacy": "ab032563cf493f7de43cb8f0c10f2f7e2c97735ae98e13f4b3b443a257044749",
            "parsed": "{"schemaVersion":1,"mutationId":"00000000-0000-4000-8000-000000000001","clientId":"00000000-0000-4000-8000-000000000002","clientSequence":"7","taskId":"00000000-0000-4000-8000-000000000003","baseRevision":"4","kind":"split-duration","createdTaskId":"00000000-0000-4000-8000-000000000006","originalPlannedMinutes":60,"createdPlannedMinutes":30,"expectedPlannedMinutes":90,"created":{"title":"Write report","notes":null,"priority":"none","plannedDate":"2026-11-28","backlogWeekStart":null,"plannedStartMinutes":600,"positionKey":"0000000000000000000000000000000000001024","organizationSortKey":2048,"listId":null,"dueDate":null,"dueTime":null,"labels":[]},"affectedTaskIds":["00000000-0000-4000-8000-000000000006"]}",
          },
        }
      `);
  });
});
