import { describe, expect, it } from "vitest";

import {
  checklistAddMutationSchema,
  checklistMutationSchemas,
  checklistRemoveMutationSchema,
  checklistReorderMutationSchema,
  checklistRestoreMutationSchema,
  CHECKLIST_MUTATION_KINDS,
  checklistRecordKeys,
  groupAsChecklistMutationSchema,
  groupRetryDestination,
  groupRetryRefusal,
  splitDurationMutationSchema
} from "./checklists";
import type { SyncTask } from "../planner-sync-protocol";

const id = (suffix: number) => `00000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`;
const positionKey = "0".repeat(27) + "1024000000000";

const base = {
  schemaVersion: 1,
  mutationId: id(1),
  clientId: id(2),
  clientSequence: "7",
  taskId: id(10),
  baseRevision: "4"
} as const;

const add = {
  ...base,
  kind: "checklist-add",
  items: [
    { itemId: id(20), taskId: id(30), title: "First" },
    { itemId: id(21), taskId: id(31), title: "Second" }
  ],
  afterId: null,
  beforeId: null,
  childListId: null,
  affectedTaskIds: [id(30), id(31)]
};

const reorder = {
  ...base,
  kind: "checklist-reorder",
  childTaskId: id(30),
  afterId: id(31),
  beforeId: null,
  previousAfterId: null,
  previousBeforeId: id(31),
  affectedTaskIds: []
};

const remove = {
  ...base,
  kind: "checklist-remove",
  childTaskId: id(30),
  affectedTaskIds: [id(30)]
};

const restore = {
  ...base,
  kind: "checklist-restore",
  childTaskId: id(30),
  itemId: id(20),
  itemVersion: 2,
  title: "First",
  completed: false,
  afterId: null,
  beforeId: id(31),
  affectedTaskIds: [id(30)]
};

const split = {
  ...base,
  kind: "split-duration",
  createdTaskId: id(40),
  originalPlannedMinutes: 60,
  createdPlannedMinutes: 30,
  expectedPlannedMinutes: 90,
  created: {
    title: "Write report",
    notes: null,
    priority: "none",
    plannedDate: "2026-12-08",
    backlogWeekStart: null,
    plannedStartMinutes: 600,
    positionKey,
    organizationSortKey: 2048,
    listId: null,
    dueDate: null,
    dueTime: null,
    labels: []
  },
  affectedTaskIds: [id(40)]
};

const source = (taskId: string, itemId: string) => ({
  taskId,
  baseRevision: "3",
  itemId,
  title: "Source",
  completed: false,
  listId: null,
  plannedDate: "2026-12-08",
  backlogWeekStart: null
});

const group = {
  ...base,
  kind: "group-as-checklist",
  baseRevision: null,
  title: "Grouped",
  parent: {
    listId: null,
    plannedDate: "2026-12-08",
    backlogWeekStart: null,
    positionKey,
    organizationSortKey: 1024
  },
  sources: [source(id(50), id(60)), source(id(51), id(61))],
  affectedTaskIds: [id(50), id(51)]
};

describe("checklist sync mutation schemas", () => {
  it("accepts one well-formed mutation of each kind, in registry order", () => {
    const examples = [add, reorder, remove, restore, split, group];
    expect(
      checklistMutationSchemas.map((schema, index) => schema.safeParse(examples[index]).success)
    ).toEqual(CHECKLIST_MUTATION_KINDS.map(() => true));
    expect(checklistMutationSchemas.map((schema) => schema.shape.kind.value)).toEqual([
      ...CHECKLIST_MUTATION_KINDS
    ]);
  });

  it("requires affectedTaskIds to name every other task the mutation writes", () => {
    expect(
      checklistAddMutationSchema.safeParse({ ...add, affectedTaskIds: [id(31), id(30)] }).success
    ).toBe(false);
    expect(
      checklistReorderMutationSchema.safeParse({ ...reorder, affectedTaskIds: [id(30)] }).success
    ).toBe(false);
    expect(
      checklistRemoveMutationSchema.safeParse({ ...remove, affectedTaskIds: [id(31)] }).success
    ).toBe(false);
    expect(
      checklistRestoreMutationSchema.safeParse({ ...restore, affectedTaskIds: [] }).success
    ).toBe(false);
    expect(
      splitDurationMutationSchema.safeParse({ ...split, affectedTaskIds: [id(41)] }).success
    ).toBe(false);
    expect(
      groupAsChecklistMutationSchema.safeParse({ ...group, affectedTaskIds: [id(51), id(50)] })
        .success
    ).toBe(false);
  });

  it("refuses duplicate IDs and a task that addresses itself", () => {
    expect(
      checklistAddMutationSchema.safeParse({
        ...add,
        items: [add.items[0], { ...add.items[1], itemId: id(20) }]
      }).success
    ).toBe(false);
    expect(
      checklistAddMutationSchema.safeParse({
        ...add,
        items: [{ ...add.items[0], taskId: base.taskId }],
        affectedTaskIds: [base.taskId]
      }).success
    ).toBe(false);
    expect(
      checklistRemoveMutationSchema.safeParse({
        ...remove,
        childTaskId: base.taskId,
        affectedTaskIds: [base.taskId]
      }).success
    ).toBe(false);
    expect(
      splitDurationMutationSchema.safeParse({
        ...split,
        createdTaskId: base.taskId,
        affectedTaskIds: [base.taskId]
      }).success
    ).toBe(false);
    expect(
      groupAsChecklistMutationSchema.safeParse({
        ...group,
        sources: [source(id(50), id(60)), source(id(50), id(61))],
        affectedTaskIds: [id(50), id(50)]
      }).success
    ).toBe(false);
  });

  it("bounds a group to 2 to 100 sources and keeps it a new task", () => {
    expect(
      groupAsChecklistMutationSchema.safeParse({
        ...group,
        sources: [source(id(50), id(60))],
        affectedTaskIds: [id(50)]
      }).success
    ).toBe(false);
    expect(groupAsChecklistMutationSchema.safeParse({ ...group, baseRevision: "1" }).success).toBe(
      false
    );
    const sources = Array.from({ length: 101 }, (_, index) =>
      source(id(1000 + index), id(2000 + index))
    );
    expect(
      groupAsChecklistMutationSchema.safeParse({
        ...group,
        sources,
        affectedTaskIds: sources.map(({ taskId }) => taskId)
      }).success
    ).toBe(false);
  });

  it("refuses a placement with both a planned day and a weekly backlog", () => {
    expect(
      splitDurationMutationSchema.safeParse({
        ...split,
        created: { ...split.created, backlogWeekStart: "2026-12-07" }
      }).success
    ).toBe(false);
    expect(
      groupAsChecklistMutationSchema.safeParse({
        ...group,
        parent: { ...group.parent, backlogWeekStart: "2026-12-07" }
      }).success
    ).toBe(false);
  });

  it("declares every other task a mutation writes as a record key, from raw input", () => {
    expect(checklistRecordKeys(add)).toEqual([`task:${id(30)}`, `task:${id(31)}`]);
    expect(checklistRecordKeys(split)).toEqual([`task:${id(40)}`]);
    expect(checklistRecordKeys(group)).toEqual([`task:${id(50)}`, `task:${id(51)}`]);
    expect(checklistRecordKeys(reorder)).toEqual([]);
    // A removal trashes the child and a restore takes it out of Trash.
    expect(checklistRecordKeys(remove)).toEqual([`task:${id(30)}`, `trashed-task:${id(30)}`]);
    expect(checklistRecordKeys(restore)).toEqual([`task:${id(30)}`, `trashed-task:${id(30)}`]);
    expect(checklistRecordKeys({ kind: "checklist-remove", childTaskId: 7 })).toEqual([]);
    expect(checklistRecordKeys({ kind: "checklist-add", childTaskId: id(30) })).toEqual([]);
    // Malformed input names no further records and never throws.
    expect(checklistRecordKeys({})).toEqual([]);
    expect(checklistRecordKeys({ affectedTaskIds: "not a list" })).toEqual([]);
    expect(checklistRecordKeys({ affectedTaskIds: [7, "", null, id(30)] })).toEqual([
      `task:${id(30)}`
    ]);
  });
});

/**
 * Group again's own checks (ADR 0034, 2026-11-08 amendment), which Review runs too: it never
 * groups fewer tasks than the owner chose, and never pulls a task out of the day or List another
 * device put it in.
 */
describe("Group again for a conflicted group", () => {
  const groupSource = (overrides: Partial<SyncTask> = {}) =>
    ({
      id: id(40),
      title: "Source",
      listId: null,
      plannedDate: "2026-08-08",
      backlogWeekStart: null,
      plannedMinutes: 30,
      completedAt: null,
      parentTaskId: null,
      checklistItems: [],
      recurrenceStatus: null,
      ...overrides
    }) as SyncTask;

  it.each([
    ["every source is still groupable", [groupSource(), groupSource()], null],
    ["the first source is gone", [null, groupSource()], "task"],
    ["the last source is gone", [groupSource(), null], "task"],
    [
      "a source joined a checklist",
      [groupSource(), groupSource({ parentTaskId: id(41) })],
      "nested-source"
    ],
    [
      "a source gained items",
      [
        groupSource({ checklistItems: [{ id: id(42) }] as SyncTask["checklistItems"] }),
        groupSource()
      ],
      "source-has-checklist"
    ],
    [
      "a source became recurring",
      [groupSource(), groupSource({ recurrenceStatus: "active" } as Partial<SyncTask>)],
      "recurring-source"
    ]
  ] as const)("refuses to regroup when %s", (_case, sources, refusal) => {
    expect(groupRetryRefusal(sources)).toBe(refusal);
  });

  const at = (
    plannedDate: string | null,
    listId: string | null = null,
    backlogWeekStart: string | null = null
  ) => ({
    listId,
    plannedDate,
    backlogWeekStart
  });
  const [day, nextDay, week] = ["2026-08-08", "2026-08-09", "2026-08-03"];
  const [errands, home] = [id(50), id(51)];

  it.each([
    [
      "nothing moved",
      [at(day, errands), at(day, errands)],
      [at(day, errands), at(day, errands)],
      { kind: "same" }
    ],
    [
      "nothing was shared and each task moved somewhere new",
      [at(day), at(nextDay, errands)],
      [at(nextDay), at(day, home)],
      { kind: "moved" }
    ],
    [
      "both moved to the next day",
      [at(day), at(day)],
      [at(nextDay), at(nextDay)],
      { kind: "moved" }
    ],
    [
      "both moved to a List",
      [at(day), at(day)],
      [at(day, errands), at(day, errands)],
      { kind: "moved" }
    ],
    [
      "both moved to another List",
      [at(day, errands), at(day, errands)],
      [at(day, home), at(day, home)],
      { kind: "moved" }
    ],
    [
      "both moved to a weekly backlog",
      [at(day), at(day)],
      [at(null, null, week), at(null, null, week)],
      { kind: "moved" }
    ],
    [
      "tasks on different days now share one",
      [at(day), at(nextDay)],
      [at(nextDay), at(nextDay)],
      { kind: "moved" }
    ],
    [
      "one moved to the next day",
      [at(day), at(day)],
      [at(day), at(nextDay)],
      { kind: "apart", placement: true, list: false }
    ],
    [
      "the first moved to a List",
      [at(day), at(day)],
      [at(day, errands), at(day)],
      { kind: "apart", placement: false, list: true }
    ],
    [
      "one moved to a List on the next day",
      [at(day, errands), at(day, errands)],
      [at(day, errands), at(nextDay, home)],
      { kind: "apart", placement: true, list: true }
    ],
    [
      "one moved from a day to that week's backlog",
      [at(day), at(day)],
      [at(day), at(null, null, week)],
      { kind: "apart", placement: true, list: false }
    ]
  ] as const)("decides where Group again goes when %s", (_case, grouped, current, expected) => {
    expect(groupRetryDestination(grouped, current)).toMatchObject(expected);
  });

  // Grouping takes every source off its own day, and out of its List unless they all share one.
  // A day or List another device moved a source to since is one the owner never chose to leave.
  it.each([
    [
      "a source in its own List moved to another",
      [at(day, errands), at(day)],
      [at(day, home), at(day)],
      [{ index: 0, listId: home, placement: null }]
    ],
    [
      "a source without a List moved into one",
      [at(day, errands), at(day)],
      [at(day, errands), at(day, home)],
      [{ index: 1, listId: home, placement: null }]
    ],
    [
      "a source on its own day was planned for another",
      [at(day), at(nextDay)],
      [at(day), at("2026-08-12")],
      [{ index: 1, listId: null, placement: { plannedDate: "2026-08-12", backlogWeekStart: null } }]
    ],
    [
      "a source on its own day moved to a weekly backlog",
      [at(day), at(nextDay)],
      [at(null, null, week), at(nextDay)],
      [{ index: 0, listId: null, placement: { plannedDate: null, backlogWeekStart: week } }]
    ],
    [
      "a source moved to a new List and day",
      [at(day, errands), at(nextDay)],
      [at(day, errands), at("2026-08-12", home)],
      [{ index: 1, listId: home, placement: { plannedDate: "2026-08-12", backlogWeekStart: null } }]
    ]
  ] as const)(
    "names what Group again takes a source out of when %s",
    (_case, grouped, current, leaves) => {
      expect(groupRetryDestination(grouped, current)).toMatchObject({ kind: "moved", leaves });
    }
  );

  it.each([
    ["a source left its own List", [at(day, errands), at(day, home)], [at(day, errands), at(day)]],
    ["a source left its own day", [at(day), at(nextDay)], [at(day), at(null)]],
    [
      "the sources stayed where they were",
      [at(day, errands), at(nextDay)],
      [at(day, errands), at(nextDay)]
    ],
    [
      "the shared day moved, which the parent takes",
      [at(day), at(day)],
      [at(nextDay), at(nextDay)]
    ],
    [
      "the shared List moved, which the sources keep",
      [at(day, errands), at(day, errands)],
      [at(day, home), at(day, home)]
    ]
  ] as const)("takes no source out of anything new when %s", (_case, grouped, current) => {
    expect(groupRetryDestination(grouped, current)).toMatchObject({ leaves: [] });
  });

  it("plans the checklist where the sources are now", () => {
    expect(
      groupRetryDestination([at(day), at(day)], [at(nextDay, errands), at(nextDay, errands)])
    ).toEqual({
      kind: "moved",
      plan: {
        listId: errands,
        sharesList: true,
        placement: { plannedDate: nextDay, backlogWeekStart: null }
      },
      leaves: []
    });
  });
});
