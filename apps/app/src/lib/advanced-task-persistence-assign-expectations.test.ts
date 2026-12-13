import type { ApplicationError } from "@uredan/application";
import type { TaskLabel } from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import {
  createAdvancedTaskPersistencePort,
  type AdvancedRepositories
} from "./advanced-task-persistence";
import { LIST_LABEL_REFUSALS } from "./task-commands/labels";

/**
 * The expected-value rules of `statuses.assign_v4` (ADR 0032) and
 * `list_labels.assign_v2` (ADR 0026), both from the 2026-11-08 amendments.
 * Each rule settles before anything is written.
 */

const ownerId = "11111111-1111-4111-8111-111111111111";
const taskId = "22222222-2222-4222-8222-222222222222";
const listId = "33333333-3333-4333-8333-333333333333";
const otherListId = "34444444-4444-4444-8444-444444444444";
const catalogId = "44444444-4444-4444-8444-444444444444";
const otherCatalogId = "45555555-5555-4555-8555-555555555555";
const newId = "50000000-0000-4000-8000-000000000001";
const todoId = "50000000-0000-4000-8000-000000000002";
const doingId = "50000000-0000-4000-8000-000000000003";
const doneId = "50000000-0000-4000-8000-000000000004";
const idempotencyKey = "66666666-6666-4666-8666-666666666666";

type Category = "not_started" | "in_progress" | "complete";

function definition(
  id: string,
  name: string,
  category: Category,
  position: number,
  isDefault = false
) {
  return {
    id,
    ownerId,
    catalogId,
    name,
    normalizedName: name.toLowerCase(),
    colorToken: "stone",
    category,
    isDefault,
    position,
    createdAt: new Date("2026-11-01T00:00:00.000Z"),
    updatedAt: new Date("2026-11-01T00:00:00.000Z")
  };
}

function catalog(statuses = defaultStatuses(), id = catalogId) {
  return {
    id,
    listId,
    inherited: false,
    enabled: true,
    assignByDefault: false,
    version: 3,
    privateVersion: 3,
    statuses
  };
}

function defaultStatuses() {
  return [
    definition(newId, "New", "not_started", 0, true),
    definition(todoId, "To Do", "not_started", 1),
    definition(doingId, "Doing", "in_progress", 2),
    definition(doneId, "Done", "complete", 3, true)
  ];
}

/**
 * A task showing `statusId`. `selectedStatusId` is the stored choice, which is the shown status
 * unless a test says otherwise: null when the task shows a default.
 */
function selection(
  statusId: string | null,
  statuses = defaultStatuses(),
  id = catalogId,
  selectedStatusId: string | null = statusId
) {
  return {
    taskId,
    taskVersion: 7,
    catalog: catalog(statuses, id),
    status: statuses.find((status) => status.id === statusId) ?? null,
    selectedStatusId
  };
}

function expectReason(reason: string, code: ApplicationError["code"] = "CONFLICT") {
  return expect.objectContaining({ code, details: { reason } });
}

function statusHarness(
  current: ReturnType<typeof selection> | undefined,
  task: { completedAt: Date | null } = { completedAt: null }
) {
  const assign = vi.fn(async (_ownerId: string, _taskId: string, statusId: string) => ({
    ...selection(statusId),
    taskVersion: 8
  }));
  const setCompletion = vi.fn(async () => ({ version: 8 }));
  const repositories = {
    statuses: {
      getForTasks: vi.fn(async () => (current ? [current] : [])),
      assign
    },
    tasks: {
      getById: vi.fn(async () => ({ id: taskId, listId, version: 7, ...task })),
      setCompletion
    },
    recurrence: { getByTask: vi.fn(async () => null) },
    reminders: {}
  } as unknown as AdvancedRepositories;
  const port = createAdvancedTaskPersistencePort({ repositories });
  return { port, assign, setCompletion };
}

const assignInput = { idempotencyKey, taskId, expectedTaskVersion: 7 };

describe("statuses.assign_v4 expected values", () => {
  it("assigns like v3 when no expectation is given", async () => {
    const { port, assign } = statusHarness(selection(newId));
    await expect(
      port.assignTaskStatusV4(ownerId, { ...assignInput, statusId: doingId })
    ).resolves.toMatchObject({ taskVersion: 8, status: { id: doingId } });
    expect(assign).toHaveBeenCalledExactlyOnceWith(ownerId, taskId, doingId, 7);
  });

  it("assigns when every expectation still holds", async () => {
    const { port, assign } = statusHarness(selection(null));
    await port.assignTaskStatusV4(ownerId, {
      ...assignInput,
      statusId: doingId,
      expectedCatalogId: catalogId,
      previousStatusId: null,
      expectedCategory: "in_progress"
    });
    expect(assign).toHaveBeenCalledOnce();
  });

  it("conflicts when the task's effective catalog is another one", async () => {
    const { port, assign } = statusHarness(selection(newId, defaultStatuses(), otherCatalogId));
    await expect(
      port.assignTaskStatusV4(ownerId, {
        ...assignInput,
        statusId: doingId,
        expectedCatalogId: catalogId
      })
    ).rejects.toEqual(expectReason("status_catalog_changed"));
    expect(assign).not.toHaveBeenCalled();
  });

  it("conflicts when Status is no longer enabled for the task's scope", async () => {
    const { port, assign } = statusHarness(undefined);
    await expect(
      port.assignTaskStatusV4(ownerId, { ...assignInput, statusId: doingId })
    ).rejects.toEqual(expectReason("status_scope_disabled"));
    expect(assign).not.toHaveBeenCalled();
  });

  it("writes nothing when the task already shows the chosen status", async () => {
    const { port, assign } = statusHarness(selection(doingId));
    await expect(
      port.assignTaskStatusV4(ownerId, {
        ...assignInput,
        statusId: doingId,
        // A stale base is irrelevant once the outcome already holds.
        previousStatusId: todoId,
        expectedCategory: "in_progress"
      })
    ).resolves.toMatchObject({ taskVersion: 7, status: { id: doingId } });
    expect(assign).not.toHaveBeenCalled();
  });

  it("stores a status the task shows only as its default", async () => {
    const { port, assign } = statusHarness(selection(newId, defaultStatuses(), catalogId, null));
    await expect(
      port.assignTaskStatusV4(ownerId, {
        ...assignInput,
        statusId: newId,
        previousStatusId: newId,
        expectedCategory: "not_started"
      })
    ).resolves.toMatchObject({ taskVersion: 8, status: { id: newId } });
    expect(assign).toHaveBeenCalledExactlyOnceWith(ownerId, taskId, newId, 7);
  });

  it("stores the shown status when the stored choice is another one", async () => {
    // A reopened task shows its last non-complete status while Done is still stored.
    const { port, assign } = statusHarness(selection(todoId, defaultStatuses(), catalogId, doneId));
    await port.assignTaskStatusV4(ownerId, {
      ...assignInput,
      statusId: todoId,
      previousStatusId: todoId
    });
    expect(assign).toHaveBeenCalledExactlyOnceWith(ownerId, taskId, todoId, 7);
  });

  it("checks the catalog before treating a matching status as already applied", async () => {
    const { port } = statusHarness(selection(doingId, defaultStatuses(), otherCatalogId));
    await expect(
      port.assignTaskStatusV4(ownerId, {
        ...assignInput,
        statusId: doingId,
        expectedCatalogId: catalogId
      })
    ).rejects.toEqual(expectReason("status_catalog_changed"));
  });

  it("conflicts when the task's status changed since the caller read it", async () => {
    const { port, assign } = statusHarness(selection(todoId));
    await expect(
      port.assignTaskStatusV4(ownerId, {
        ...assignInput,
        statusId: doingId,
        previousStatusId: newId
      })
    ).rejects.toEqual(expectReason("status_changed"));
    await expect(
      port.assignTaskStatusV4(ownerId, {
        ...assignInput,
        statusId: doingId,
        previousStatusId: null
      })
    ).rejects.toEqual(expectReason("status_changed"));
    expect(assign).not.toHaveBeenCalled();
  });

  it("conflicts when the definition no longer exists", async () => {
    const statuses = defaultStatuses().filter(({ id }) => id !== doingId);
    const { port, assign } = statusHarness(selection(newId, statuses));
    await expect(
      port.assignTaskStatusV4(ownerId, {
        ...assignInput,
        statusId: doingId,
        previousStatusId: newId
      })
    ).rejects.toEqual(expectReason("status_missing"));
    expect(assign).not.toHaveBeenCalled();
  });

  it("conflicts when the definition's progress category changed", async () => {
    const statuses = defaultStatuses().map((status) =>
      status.id === doingId ? { ...status, category: "not_started" as const } : status
    );
    const { port, assign } = statusHarness(selection(newId, statuses));
    await expect(
      port.assignTaskStatusV4(ownerId, {
        ...assignInput,
        statusId: doingId,
        expectedCategory: "in_progress"
      })
    ).rejects.toEqual(expectReason("status_category_changed"));
    expect(assign).not.toHaveBeenCalled();
  });

  it("applies after a rename, colour, order, or default change", async () => {
    const statuses = [
      definition(doingId, "In progress", "in_progress", 0),
      definition(newId, "Inbox", "not_started", 1, true),
      definition(todoId, "To Do", "not_started", 2),
      definition(doneId, "Shipped", "complete", 3, true)
    ];
    const { port, assign } = statusHarness(selection(newId, statuses));
    await port.assignTaskStatusV4(ownerId, {
      ...assignInput,
      statusId: doingId,
      expectedCatalogId: catalogId,
      previousStatusId: newId,
      expectedCategory: "in_progress"
    });
    expect(assign).toHaveBeenCalledOnce();
  });

  it("keeps v3's completion transition for a Complete choice", async () => {
    const { port, setCompletion, assign } = statusHarness(selection(doingId));
    await port.assignTaskStatusV4(ownerId, {
      ...assignInput,
      statusId: doneId,
      previousStatusId: doingId,
      expectedCategory: "complete"
    });
    expect(setCompletion).toHaveBeenCalledOnce();
    expect(assign).toHaveBeenCalledExactlyOnceWith(ownerId, taskId, doneId, 8);
  });
});

function label(id: string, values: Partial<TaskLabel> = {}): TaskLabel {
  return {
    id,
    ownerId,
    listId,
    name: `Label ${id.slice(-1)}`,
    normalizedName: `label ${id.slice(-1)}`,
    colorToken: "blue",
    icon: null,
    sortKey: 1,
    archivedAt: null,
    version: 1,
    createdAt: new Date("2026-11-01T00:00:00.000Z"),
    updatedAt: new Date("2026-11-01T00:00:00.000Z"),
    ...values
  } as TaskLabel;
}

const labelA = "70000000-0000-4000-8000-00000000000a";
const labelB = "70000000-0000-4000-8000-00000000000b";
const labelC = "70000000-0000-4000-8000-00000000000c";

function labelHarness(
  options: {
    taskListId?: string | null;
    listArchived?: boolean;
    assigned?: string[];
    catalog?: TaskLabel[];
  } = {}
) {
  const catalogLabels = options.catalog ?? [label(labelA), label(labelB), label(labelC)];
  const byId = new Map(catalogLabels.map((value) => [value.id, value]));
  const setTaskLabels = vi.fn(
    async (_ownerId: string, _taskId: string, input: { labelIds: string[] }) => ({
      taskVersion: 8,
      labels: input.labelIds.map((id) => byId.get(id)!)
    })
  );
  const repositories = {
    tasks: {
      getById: vi.fn(async () => ({
        id: taskId,
        listId: options.taskListId === undefined ? listId : options.taskListId,
        version: 7
      }))
    },
    lists: {
      getById: vi.fn(async () => ({
        id: listId,
        archivedAt: options.listArchived ? new Date("2026-11-02T00:00:00.000Z") : null
      }))
    },
    labels: {
      getForTask: vi.fn(async () => (options.assigned ?? []).map((id) => byId.get(id)!)),
      list: vi.fn(async () => catalogLabels),
      listCustomIconLabelIds: vi.fn(async () => []),
      setTaskLabels
    }
  } as unknown as AdvancedRepositories;
  const port = createAdvancedTaskPersistencePort({ repositories });
  return { port, setTaskLabels };
}

const labelInput = { idempotencyKey, taskId, listId, expectedTaskVersion: 7 };

describe("list_labels.assign_v2 expected values", () => {
  it("assigns like v1 when no base is given", async () => {
    const { port, setTaskLabels } = labelHarness({ assigned: [labelA] });
    await expect(
      port.assignListLabelsV2(ownerId, { ...labelInput, labelIds: [labelB] })
    ).resolves.toMatchObject({ taskVersion: 8, labels: [{ id: labelB, listId }] });
    expect(setTaskLabels).toHaveBeenCalledExactlyOnceWith(
      ownerId,
      taskId,
      { expectedTaskVersion: 7, labelIds: [labelB] },
      { listId }
    );
  });

  it("conflicts when the task now belongs to another List", async () => {
    for (const taskListId of [otherListId, null]) {
      const { port, setTaskLabels } = labelHarness({ taskListId });
      await expect(
        port.assignListLabelsV2(ownerId, { ...labelInput, labelIds: [labelA] })
      ).rejects.toEqual(expectReason("list_changed"));
      expect(setTaskLabels).not.toHaveBeenCalled();
    }
  });

  it("conflicts when the List was archived", async () => {
    const { port, setTaskLabels } = labelHarness({ listArchived: true });
    await expect(
      port.assignListLabelsV2(ownerId, { ...labelInput, labelIds: [labelA] })
    ).rejects.toEqual(expectReason("list_archived"));
    expect(setTaskLabels).not.toHaveBeenCalled();
  });

  it("writes nothing when the assignments already match, in any order", async () => {
    const { port, setTaskLabels } = labelHarness({ assigned: [labelA, labelB] });
    await expect(
      port.assignListLabelsV2(ownerId, {
        ...labelInput,
        labelIds: [labelB, labelA],
        previousLabelIds: []
      })
    ).resolves.toMatchObject({ taskVersion: 7, labels: [{ id: labelB }, { id: labelA }] });
    expect(setTaskLabels).not.toHaveBeenCalled();
  });

  it("conflicts when the assignments changed since the caller read them", async () => {
    const { port, setTaskLabels } = labelHarness({ assigned: [labelA, labelC] });
    await expect(
      port.assignListLabelsV2(ownerId, {
        ...labelInput,
        labelIds: [labelA, labelB],
        previousLabelIds: [labelA]
      })
    ).rejects.toEqual(expectReason("list_labels_changed"));
    expect(setTaskLabels).not.toHaveBeenCalled();
  });

  it("applies when the base matches in any order", async () => {
    const { port, setTaskLabels } = labelHarness({ assigned: [labelA, labelC] });
    await port.assignListLabelsV2(ownerId, {
      ...labelInput,
      labelIds: [labelB],
      previousLabelIds: [labelC, labelA]
    });
    expect(setTaskLabels).toHaveBeenCalledOnce();
  });

  it("conflicts on a removed label before the no-op and the base check", async () => {
    // ADR 0026 step 2 runs before steps 3 and 4: the stale base and the matching set do not
    // hide a label that is gone.
    const { port, setTaskLabels } = labelHarness({ catalog: [label(labelA)], assigned: [labelA] });
    await expect(
      port.assignListLabelsV2(ownerId, {
        ...labelInput,
        labelIds: [labelA, labelB],
        previousLabelIds: [labelC]
      })
    ).rejects.toEqual(expectReason("label_missing"));
    expect(setTaskLabels).not.toHaveBeenCalled();
  });

  it("conflicts on a newly added archived label, before the base check", async () => {
    const archived = new Date("2026-11-03T00:00:00.000Z");
    const catalogLabels = [label(labelA, { archivedAt: archived }), label(labelB)];
    const { port, setTaskLabels } = labelHarness({ catalog: catalogLabels, assigned: [labelB] });
    await expect(
      port.assignListLabelsV2(ownerId, {
        ...labelInput,
        labelIds: [labelA, labelB],
        previousLabelIds: [labelC]
      })
    ).rejects.toEqual(expectReason("label_archived"));
    expect(setTaskLabels).not.toHaveBeenCalled();
  });

  it("keeps an archived label the task already has", async () => {
    const archived = new Date("2026-11-03T00:00:00.000Z");
    const catalogLabels = [label(labelA, { archivedAt: archived }), label(labelB)];
    const keeping = labelHarness({ catalog: catalogLabels, assigned: [labelA] });
    await keeping.port.assignListLabelsV2(ownerId, {
      ...labelInput,
      labelIds: [labelA, labelB],
      previousLabelIds: [labelA]
    });
    expect(keeping.setTaskLabels).toHaveBeenCalledOnce();
    // The unchanged set is still a no-op.
    const same = labelHarness({ catalog: catalogLabels, assigned: [labelA] });
    await expect(
      same.port.assignListLabelsV2(ownerId, { ...labelInput, labelIds: [labelA] })
    ).resolves.toMatchObject({ taskVersion: 7 });
    expect(same.setTaskLabels).not.toHaveBeenCalled();
  });

  it("refuses with the messages the labels command shows before queuing", async () => {
    // `assignTaskListLabels` refuses these on the device with the same words (Track C).
    const archived = new Date("2026-11-03T00:00:00.000Z");
    const cases = [
      {
        harness: labelHarness({ taskListId: otherListId }),
        labelIds: [labelA],
        message: LIST_LABEL_REFUSALS.listChanged
      },
      {
        harness: labelHarness({ catalog: [label(labelA)] }),
        labelIds: [labelB],
        message: LIST_LABEL_REFUSALS.labelMissing
      },
      {
        harness: labelHarness({ catalog: [label(labelA, { archivedAt: archived })] }),
        labelIds: [labelA],
        message: LIST_LABEL_REFUSALS.labelArchived
      }
    ];
    for (const { harness, labelIds, message } of cases) {
      await expect(
        harness.port.assignListLabelsV2(ownerId, { ...labelInput, labelIds })
      ).rejects.toThrow(message);
    }
  });
});
