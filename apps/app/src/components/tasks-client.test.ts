import { describe, expect, it, vi } from "vitest";

import type { PlannerTask } from "@/lib/planner";
import type { PlannerReplicaSnapshot } from "@/lib/planner-replica";
import { sameDayReorderPersists, sameDayReplicaPlacement } from "@/lib/task-commands/placement";
import { taskLibraryPageCount } from "@/lib/task-library-views";
import {
  isBraindumpProjection,
  type TaskLibraryList,
  type TaskLibraryUrlState
} from "./tasks/task-library-core";

import {
  archivedLabelFocusAfterRemoval,
  exactLabelVersions,
  exactListVersions,
  exactTaskVersions,
  filterMockTasks,
  parseHiddenSmartViews,
  serializeHiddenSmartViews,
  applyLocalTaskProjection,
  compareTaskLibraryViewOrder,
  loadEveryTaskPage,
  loadTaskPageWindow,
  mergeSyncedTaskIntoPage,
  mergeTasksInStableOrder,
  reconcileTaskPageWithLocalChanges,
  retainUnchangedLists,
  mergeUniqueTasks,
  mirrorListOrderIntoPlannerDays,
  removeLabelAssignmentFromTask,
  resolveLoadedTaskPageCount,
  resolveListTaskScope,
  listReorderTarget,
  reorderListTaskLane,
  applyVisibleOrderToPlannerDays,
  plannerDayListsForVisibleOrder,
  newerVersion,
  savedViewDefinition,
  synchronizeTaskLibraryCanonicalTask,
  taskLibraryGroups,
  taskLibraryQueryParameters,
  bulkListAssignmentBlockedReason,
  taskLibraryTaskChangeBlockedReason,
  taskLibraryTaskReadOnly,
  taskLibraryUrl,
  taskViewComposerConfiguration,
  urlStateFromSavedView
} from "./tasks-client";

const firstLabelId = "11111111-1111-4111-8111-111111111111";
const secondLabelId = "22222222-2222-4222-8222-222222222222";

function taskViewState(overrides: Partial<TaskLibraryUrlState> = {}): TaskLibraryUrlState {
  return {
    query: "",
    priorities: [],
    listIds: [],
    placement: "any" as const,
    due: "any" as const,
    plannedDate: null,
    dueDate: null,
    completion: "any" as const,
    labelIds: [],
    labelMatch: "any" as const,
    sort: "default" as const,
    savedViewId: null,
    ...overrides
  };
}

describe("Tasks view contextual capture", () => {
  const today = "2026-08-16";

  it("inherits deterministic Smart View and List properties", () => {
    expect(taskViewComposerConfiguration("all", taskViewState(), today, "All tasks")).toMatchObject(
      {
        destinationLabel: "All tasks",
        inheritedDraft: {
          priority: "none",
          listId: null,
          dueDate: null,
          labelIds: []
        },
        plannedDestination: null
      }
    );
    expect(taskViewComposerConfiguration("today", taskViewState(), today, "Today")).toMatchObject({
      plannedDestination: today
    });
    expect(
      taskViewComposerConfiguration("important", taskViewState(), today, "Important")
    ).toMatchObject({ inheritedDraft: { priority: "high" } });
    expect(
      taskViewComposerConfiguration(`list:${firstLabelId}`, taskViewState(), today, "Gredice")
    ).toMatchObject({
      inheritedDraft: { listId: firstLabelId },
      plannedDestination: null
    });
  });

  it("uses a due-today task when an unscheduled Today filter excludes planning", () => {
    expect(
      taskViewComposerConfiguration(
        "today",
        taskViewState({ placement: "unscheduled" as const }),
        today,
        "Today"
      )
    ).toMatchObject({
      inheritedDraft: { dueDate: today },
      plannedDestination: null
    });
  });

  it("inherits conjunctive labels and exact dates from a saved filter", () => {
    const configuration = taskViewComposerConfiguration(
      "upcoming",
      taskViewState({
        due: "upcoming" as const,
        dueDate: { operator: "on" as const, date: "2026-08-20" },
        labelIds: [firstLabelId, secondLabelId],
        labelMatch: "all" as const,
        savedViewId: "saved-view"
      }),
      today,
      "Upcoming focus"
    );

    expect(configuration).toMatchObject({
      destinationLabel: "Upcoming focus",
      inheritedDraft: {
        dueDate: "2026-08-20",
        labelIds: [firstLabelId, secondLabelId]
      }
    });
    expect(configuration?.destinationId).toContain("saved=saved-view");
  });

  it("rejects projections that cannot become one valid active task", () => {
    expect(
      taskViewComposerConfiguration("all", taskViewState({ query: "launch" }), today, "Search")
    ).toBeNull();
    expect(
      taskViewComposerConfiguration(
        "all",
        taskViewState({ priorities: ["low", "high"] }),
        today,
        "Priority alternatives"
      )
    ).toBeNull();
    expect(
      taskViewComposerConfiguration(
        "all",
        taskViewState({ labelIds: [firstLabelId, secondLabelId] }),
        today,
        "Label alternatives"
      )
    ).toBeNull();
    expect(
      taskViewComposerConfiguration(
        "all",
        taskViewState({ placement: "backlog" as const }),
        today,
        "Backlog"
      )
    ).toBeNull();
    expect(
      taskViewComposerConfiguration("upcoming", taskViewState(), today, "Upcoming")
    ).toBeNull();
    expect(taskViewComposerConfiguration("overdue", taskViewState(), today, "Overdue")).toBeNull();
    expect(
      taskViewComposerConfiguration("completed", taskViewState(), today, "Completed")
    ).toBeNull();
    expect(
      taskViewComposerConfiguration(
        "important",
        taskViewState({ priorities: ["low"] }),
        today,
        "Contradictory priority"
      )
    ).toBeNull();
    expect(
      taskViewComposerConfiguration(
        `list:${firstLabelId}`,
        taskViewState({ listIds: [secondLabelId] }),
        today,
        "Contradictory List"
      )
    ).toBeNull();
  });

  it("rejects unavailable Lists and Labels outside the inherited List scope", () => {
    expect(
      taskViewComposerConfiguration(
        `list:${firstLabelId}`,
        taskViewState(),
        today,
        "Unavailable List",
        { activeListIds: [], activeLabels: [] }
      )
    ).toBeNull();
    expect(
      taskViewComposerConfiguration(
        "all",
        taskViewState({ labelIds: [firstLabelId] }),
        today,
        "Unavailable Label",
        { activeListIds: [], activeLabels: [] }
      )
    ).toBeNull();
    expect(
      taskViewComposerConfiguration(
        `list:${firstLabelId}`,
        taskViewState({ labelIds: [secondLabelId] }),
        today,
        "Wrong List Label",
        {
          activeListIds: [firstLabelId],
          activeLabels: [{ id: secondLabelId, listId: secondLabelId }]
        }
      )
    ).toBeNull();
  });
});

describe("Tasks List manual ordering", () => {
  const tasks = [
    task("first", { plannedDate: "2026-08-19", completed: false, sortKey: 1024 }),
    task("other-day", { plannedDate: "2026-08-20", completed: false, sortKey: 4096 }),
    task("second", { plannedDate: "2026-08-19", completed: false, sortKey: 3072 }),
    task("completed", { plannedDate: "2026-08-19", completed: true, sortKey: 5120 })
  ];

  it("moves relative to the visible completion lane without treating days as boundaries", () => {
    expect(listReorderTarget(tasks, "first", 1)).toBe("other-day");
    expect(listReorderTarget(tasks, "second", -1)).toBe("other-day");
    expect(listReorderTarget(tasks, "completed", -1)).toBeNull();
  });

  it("places a same-day reorder through the replica at the task's index in its day", () => {
    const visible = reorderListTaskLane(tasks, "second", "first")!;
    const dayLists = plannerDayListsForVisibleOrder(tasks, visible);
    expect(dayLists.find(({ plannedDate }) => plannedDate === "2026-08-19")?.taskIds).toEqual([
      "second",
      "first",
      "completed"
    ]);
    const replicaIds = new Set(["first", "second", "completed"]);
    expect(sameDayReplicaPlacement(dayLists, "second", replicaIds)).toEqual({
      plannedDate: "2026-08-19",
      backlogWeekStart: null,
      index: 0
    });
    expect(sameDayReplicaPlacement(dayLists, "completed", replicaIds)?.index).toBe(2);
    // A visible checklist child the replica does not hold is not counted by `place`.
    expect(
      sameDayReplicaPlacement(dayLists, "completed", new Set(["second", "completed"]))?.index
    ).toBe(1);
    expect(sameDayReplicaPlacement(dayLists, "missing", replicaIds)).toBeNull();
    // An unplanned task moved among planned ones changes no persisted day order.
    expect(sameDayReorderPersists(dayLists, "second")).toBe(true);
    expect(sameDayReorderPersists(dayLists, "braindump-task")).toBe(false);
    // The view never takes an older replica version for a task it already holds newer.
    expect(newerVersion({ version: 5 }, { version: 3 })).toBe(5);
    expect(newerVersion({ version: 2 }, { version: 3 })).toBe(3);
    expect(newerVersion({ version: undefined }, { version: 3 })).toBe(3);
  });

  it("reorders one completion lane while retaining every task's planned day", () => {
    const reordered = reorderListTaskLane(tasks, "first", "other-day");
    expect(reordered?.map(({ id }) => id)).toEqual(["other-day", "first", "second", "completed"]);
    expect(reordered?.map(({ plannedDate }) => plannedDate)).toEqual([
      "2026-08-20",
      "2026-08-19",
      "2026-08-19",
      "2026-08-19"
    ]);
    expect(reorderListTaskLane(tasks, "first", "completed")).toBeNull();
  });

  it("reuses each day's existing sort slots without changing task placement", () => {
    const [first, otherDay, second, completed] = tasks;
    const reordered = mirrorListOrderIntoPlannerDays(tasks, [
      second!,
      otherDay!,
      first!,
      completed!
    ]);

    expect(
      reordered.map(({ id, sortKey, organizationSortKey, plannedDate }) => ({
        id,
        sortKey,
        organizationSortKey,
        plannedDate
      }))
    ).toEqual([
      { id: "second", sortKey: 1024, organizationSortKey: 1024, plannedDate: "2026-08-19" },
      { id: "other-day", sortKey: 4096, organizationSortKey: 2048, plannedDate: "2026-08-20" },
      { id: "first", sortKey: 3072, organizationSortKey: 3072, plannedDate: "2026-08-19" },
      { id: "completed", sortKey: 5120, organizationSortKey: 4096, plannedDate: "2026-08-19" }
    ]);
  });

  it("rewrites same-day sort slots from a visible All-view order without changing dates", () => {
    const canonical = [
      task("first", { plannedDate: "2026-08-19", completed: false, sortKey: 1024 }),
      task("same-day", { plannedDate: "2026-08-19", completed: false, sortKey: 2048 }),
      task("other-day", { plannedDate: "2026-08-20", completed: false, sortKey: 1024 }),
      task("completed", { plannedDate: "2026-08-19", completed: true, sortKey: 3072 })
    ];
    const visible = [canonical[1]!, canonical[2]!, canonical[0]!];
    const reordered = applyVisibleOrderToPlannerDays(canonical, visible);

    expect(
      reordered.map(({ id, sortKey, plannedDate, completed }) => ({
        id,
        sortKey,
        plannedDate,
        completed
      }))
    ).toEqual([
      { id: "first", sortKey: 2048, plannedDate: "2026-08-19", completed: false },
      { id: "same-day", sortKey: 1024, plannedDate: "2026-08-19", completed: false },
      { id: "other-day", sortKey: 1024, plannedDate: "2026-08-20", completed: false },
      { id: "completed", sortKey: 3072, plannedDate: "2026-08-19", completed: true }
    ]);
    expect(plannerDayListsForVisibleOrder(canonical, visible)).toEqual([
      {
        plannedDate: "2026-08-19",
        backlogWeekStart: null,
        taskIds: ["same-day", "first", "completed"]
      },
      {
        plannedDate: "2026-08-20",
        backlogWeekStart: null,
        taskIds: ["other-day"]
      }
    ]);
  });
});

describe("Tasks saved-view URL adapter", () => {
  it("keeps every supported filter stable in the URL and stored definition", () => {
    const state = {
      query: "launch",
      priorities: ["high", "medium"] as ("high" | "medium")[],
      listIds: [firstLabelId],
      placement: "backlog" as const,
      due: "upcoming" as const,
      plannedDate: {
        operator: "between" as const,
        date: "2026-08-01",
        through: "2026-08-07"
      },
      dueDate: { operator: "before" as const, date: "2026-08-10" },
      completion: "completed" as const,
      labelIds: [firstLabelId, secondLabelId],
      labelMatch: "all" as const,
      sort: "due_asc" as const,
      savedViewId: null
    };

    expect(taskLibraryUrl("important", state)).toBe(
      `/tasks/important?query=launch&priority=high&priority=medium&list=${firstLabelId}&placement=backlog&due=upcoming&plannedOp=between&plannedDate=2026-08-01&plannedThrough=2026-08-07&dueDateOp=before&dueDate=2026-08-10&completion=completed&label=${firstLabelId}&label=${secondLabelId}&labelMatch=all&sort=due_asc`
    );
    expect(savedViewDefinition("important", state)).toEqual({
      base: "important",
      filters: [
        { field: "search", query: "launch" },
        { field: "priority", values: ["high", "medium"] },
        { field: "list", operator: "is_any_of", ids: [firstLabelId] },
        { field: "placement", value: "backlog" },
        { field: "due_state", value: "upcoming" },
        {
          field: "planned_date",
          operator: "between",
          date: "2026-08-01",
          through: "2026-08-07"
        },
        { field: "due_date", operator: "before", date: "2026-08-10" },
        { field: "completion", value: "completed" },
        {
          field: "label",
          operator: "has_all",
          ids: [firstLabelId, secondLabelId]
        }
      ],
      sort: "due_asc"
    });
    expect(taskLibraryUrl("important", state, 3)).toBe(
      `/tasks/important?query=launch&priority=high&priority=medium&list=${firstLabelId}&placement=backlog&due=upcoming&plannedOp=between&plannedDate=2026-08-01&plannedThrough=2026-08-07&dueDateOp=before&dueDate=2026-08-10&completion=completed&label=${firstLabelId}&label=${secondLabelId}&labelMatch=all&sort=due_asc&pages=3`
    );
    expect(taskLibraryQueryParameters("important", state).toString()).toBe(
      `view=important&limit=50&query=launch&priority=high&priority=medium&list=${firstLabelId}&placement=backlog&due=upcoming&plannedOp=between&plannedDate=2026-08-01&plannedThrough=2026-08-07&dueDateOp=before&dueDate=2026-08-10&completion=completed&label=${firstLabelId}&label=${secondLabelId}&labelMatch=all&sort=due_asc`
    );
  });

  it("normalizes the URL-restored page window to a bounded positive count", () => {
    expect(taskLibraryPageCount(null)).toBe(1);
    expect(taskLibraryPageCount("0")).toBe(1);
    expect(taskLibraryPageCount("2")).toBe(2);
    expect(taskLibraryPageCount("999")).toBe(20);
    expect(taskLibraryPageCount("2.5")).toBe(1);
  });

  it("round-trips every allowlisted saved criterion without adapter rejection", () => {
    const result = urlStateFromSavedView({
      id: firstLabelId,
      name: "Launch focus",
      normalizedName: "launch focus",
      archived: false,
      version: 2,
      definition: {
        base: "all",
        filters: [
          { field: "search", query: "launch" },
          { field: "list", operator: "is_any_of", ids: [firstLabelId] },
          { field: "placement", value: "planned" },
          { field: "due_state", value: "today" },
          {
            field: "planned_date",
            operator: "between",
            date: "2026-08-01",
            through: "2026-08-07"
          },
          { field: "due_date", operator: "after", date: "2026-08-03" },
          { field: "priority", values: ["low", "high"] },
          { field: "completion", value: "completed" },
          { field: "label", operator: "has_any", ids: [secondLabelId] }
        ],
        sort: "planned_asc"
      }
    });

    expect(result).toEqual({
      view: "all",
      state: {
        query: "launch",
        priorities: ["low", "high"],
        listIds: [firstLabelId],
        includeDescendants: false,
        placement: "planned",
        due: "today",
        plannedDate: {
          operator: "between",
          date: "2026-08-01",
          through: "2026-08-07"
        },
        dueDate: { operator: "after", date: "2026-08-03" },
        completion: "completed",
        labelIds: [secondLabelId],
        labelMatch: "any",
        sort: "planned_asc",
        savedViewId: firstLabelId
      }
    });
  });

  it("creates an executable List criterion without misrepresenting a List projection", () => {
    const state = {
      query: "",
      priorities: [],
      listIds: [firstLabelId, secondLabelId],
      placement: "any" as const,
      due: "any" as const,
      plannedDate: null,
      dueDate: null,
      completion: "any" as const,
      labelIds: [],
      labelMatch: "any" as const,
      sort: "default" as const,
      savedViewId: null
    };

    expect(savedViewDefinition(`list:${firstLabelId}`, state)).toBeNull();
    expect(savedViewDefinition("all", state)).toEqual({
      base: "all",
      filters: [
        {
          field: "list",
          operator: "is_any_of",
          ids: [firstLabelId, secondLabelId]
        }
      ],
      sort: "default"
    });
  });
});

function task(id: string, overrides: Partial<PlannerTask> = {}): PlannerTask {
  return {
    id,
    title: id,
    priority: "none",
    plannedDate: null,
    backlogWeekStart: null,
    completed: false,
    rolloverCount: 0,
    sortKey: 1024,
    version: 1,
    ...overrides
  };
}

describe("Task Library local change reconciliation", () => {
  const filters = {
    priorities: [],
    listIds: [],
    placement: "any" as const,
    due: "any" as const,
    plannedDate: null,
    dueDate: null,
    completion: "any" as const,
    labelIds: [],
    labelMatch: "any" as const,
    sort: "default" as const
  };

  it("keeps an unsynced completion out of a server page that predates it", () => {
    const current = [task("kept"), task("other")];
    const staleServerPage = [
      task("kept", { completed: false }),
      task("other"),
      task("finished", { completed: false })
    ];
    const local = {
      tasks: [
        task("kept"),
        task("other"),
        task("finished", { completed: true, completedAt: "2026-09-04T08:00:00.000Z" })
      ],
      pendingTaskIds: ["finished"]
    };

    expect(
      reconcileTaskPageWithLocalChanges(current, staleServerPage, local).map(
        ({ id, completed }) => [id, completed]
      )
    ).toEqual([
      ["kept", false],
      ["other", false],
      ["finished", true]
    ]);
  });

  it("drops a locally completed task from a view the completion removes it from", () => {
    const current = [task("kept"), task("finished")];
    const staleServerPage = [task("kept"), task("finished")];
    const local = {
      tasks: [
        task("kept"),
        task("finished", { completed: true, completedAt: "2026-09-04T08:00:00.000Z" })
      ],
      pendingTaskIds: ["finished"]
    };

    expect(
      reconcileTaskPageWithLocalChanges(
        current,
        staleServerPage,
        local,
        (candidate) => !candidate.completed
      ).map(({ id }) => id)
    ).toEqual(["kept"]);
  });

  it("keeps a locally created task the server page has not seen at its current index", () => {
    const created = task("created", { createdAt: "2026-09-04T09:00:00.000Z" });
    const current = [task("first"), created, task("second")];
    const staleServerPage = [task("first"), task("second")];

    expect(
      reconcileTaskPageWithLocalChanges(current, staleServerPage, {
        tasks: [...staleServerPage, created],
        pendingTaskIds: ["created"]
      }).map(({ id }) => id)
    ).toEqual(["first", "created", "second"]);
  });

  it("drops a task the replica deleted locally and trusts the page when nothing pends", () => {
    const staleServerPage = [task("first"), task("removed")];

    expect(
      reconcileTaskPageWithLocalChanges(staleServerPage, staleServerPage, {
        tasks: [task("first")],
        pendingTaskIds: ["removed"]
      }).map(({ id }) => id)
    ).toEqual(["first"]);
    expect(reconcileTaskPageWithLocalChanges([], staleServerPage, null)).toBe(staleServerPage);
    expect(
      reconcileTaskPageWithLocalChanges([], staleServerPage, { tasks: [], pendingTaskIds: [] })
    ).toBe(staleServerPage);
  });

  it("adopts the replica projection order while keeping metadata the projection omits", () => {
    const current = [
      task("older", { checklistProgress: { completed: 1, total: 3 } }),
      task("newer")
    ];
    const projection = [task("newer"), task("older")];

    const applied = applyLocalTaskProjection(current, projection);
    expect(applied.map(({ id }) => id)).toEqual(["newer", "older"]);
    expect(applied[1]?.checklistProgress).toEqual({ completed: 1, total: 3 });
  });

  it("mirrors the server ordering the unsorted views use", () => {
    const older = task("older", { createdAt: "2026-09-01T08:00:00.000Z" });
    const newer = task("newer", { createdAt: "2026-09-03T08:00:00.000Z" });

    expect(
      filterMockTasks([older, newer], "all", "", "2026-09-04", filters).map(({ id }) => id)
    ).toEqual(["newer", "older"]);

    const done = task("done", {
      completed: true,
      completedAt: "2026-09-02T08:00:00.000Z",
      organizationSortKey: 1024
    });
    const open = task("open", { organizationSortKey: 4096 });
    const listView = `list:${firstLabelId}` as const;
    expect(
      [done, open]
        .map((entry) => ({ ...entry, listId: firstLabelId }))
        .sort((left, right) => compareTaskLibraryViewOrder(left, right, listView, "2026-09-04"))
        .map(({ id }) => id)
    ).toEqual(["open", "done"]);

    expect(
      [task("late", { dueDate: "2026-09-09" }), task("soon", { dueDate: "2026-09-05" })]
        .sort((left, right) => compareTaskLibraryViewOrder(left, right, "upcoming", "2026-09-04"))
        .map(({ id }) => id)
    ).toEqual(["soon", "late"]);
  });

  it("keeps a newer page record when a synced capture's older copy arrives late", () => {
    const current = [task("other"), task("captured", { title: "Server renamed", version: 5 })];
    const synced = task("captured", { title: "Captured offline", version: 1 });

    expect(mergeSyncedTaskIntoPage(current, synced, true)).toBe(current);
    expect(mergeSyncedTaskIntoPage(current, synced, false)).toBe(current);
  });

  it("adds, refreshes, or removes a synced capture the page does not hold newer", () => {
    const older = [task("other"), task("captured", { title: "Captured offline", version: 0 })];
    const synced = task("captured", { title: "Synced", version: 1 });

    expect(mergeSyncedTaskIntoPage([task("other")], synced, true).map(({ id }) => id)).toEqual([
      "captured",
      "other"
    ]);
    expect(
      mergeSyncedTaskIntoPage(older, synced, true).map(({ id, title }) => [id, title])
    ).toEqual([
      ["other", "other"],
      ["captured", "Synced"]
    ]);
    expect(mergeSyncedTaskIntoPage(older, synced, false).map(({ id }) => id)).toEqual(["other"]);
  });

  it("keeps the List catalog identity only when a refetch returns the same Lists", () => {
    const list = (id: string, overrides: Partial<TaskLibraryList> = {}): TaskLibraryList => ({
      id,
      name: id,
      icon: null,
      colorToken: null,
      customIconUrl: null,
      parentListId: null,
      sortKey: 1024,
      archivedAt: null,
      version: 1,
      ...overrides
    });
    const current = [list("parent"), list("child", { parentListId: "parent" })];

    expect(
      retainUnchangedLists(current, [list("parent"), list("child", { parentListId: "parent" })])
    ).toBe(current);
    const renamed = [list("parent"), list("child", { parentListId: "parent", name: "Renamed" })];
    expect(retainUnchangedLists(current, renamed)).toBe(renamed);
    const reparented = [list("parent"), list("child")];
    expect(retainUnchangedLists(current, reparented)).toBe(reparented);
    const removed = [list("parent")];
    expect(retainUnchangedLists(current, removed)).toBe(removed);
    const extraField = [
      list("parent"),
      list("child", { parentListId: "parent", hasCustomIcon: false })
    ];
    expect(retainUnchangedLists(current, extraField)).toBe(extraField);
  });
});

describe("Task Library lifecycle helpers", () => {
  it("sorts named statuses by workflow order and leaves unset tasks last", () => {
    const newStatus = {
      id: "status-new",
      name: "New",
      colorToken: "blue" as const,
      category: "not_started" as const,
      isDefault: true,
      position: 0
    };
    const doingStatus = {
      id: "status-doing",
      name: "Doing",
      colorToken: "amber" as const,
      category: "in_progress" as const,
      isDefault: false,
      position: 2
    };
    const filters = {
      priorities: [],
      listIds: [],
      placement: "any" as const,
      due: "any" as const,
      plannedDate: null,
      dueDate: null,
      completion: "any" as const,
      labelIds: [],
      labelMatch: "any" as const,
      sort: "status_asc" as const
    };
    const tasks = [
      task("unset", { sortKey: 1 }),
      task("doing", { status: doingStatus, sortKey: 3 }),
      task("new", { status: newStatus, sortKey: 2 })
    ];

    expect(filterMockTasks(tasks, "all", "", "2026-08-14", filters).map(({ id }) => id)).toEqual([
      "new",
      "doing",
      "unset"
    ]);
  });

  it("keeps unplanned checklist tasks under their parent and admits planned children", () => {
    const filters = {
      priorities: [],
      listIds: [],
      placement: "any" as const,
      due: "any" as const,
      plannedDate: null,
      dueDate: null,
      completion: "active" as const,
      labelIds: [],
      labelMatch: "any" as const,
      sort: "default" as const
    };
    const children = [
      task("unplanned-child", { parentTaskId: "parent" }),
      task("planned-child", { parentTaskId: "parent", plannedDate: "2026-08-15" })
    ];

    expect(isBraindumpProjection(children[0]!)).toBe(false);
    expect(isBraindumpProjection(task("standalone"))).toBe(true);
    expect(filterMockTasks(children, "all", "", "2026-08-14", filters).map(({ id }) => id)).toEqual(
      ["planned-child"]
    );
  });

  it("waits for a pending local move before preparing a recurring completion", async () => {
    const original = task(firstLabelId, {
      plannedDate: "2026-08-11",
      recurrenceStatus: "active",
      version: 1
    });
    const moved = { ...original, plannedDate: "2026-08-10", version: 2 };
    let releaseSync!: (snapshot: PlannerReplicaSnapshot) => void;
    const sync = vi.fn(
      () =>
        new Promise<PlannerReplicaSnapshot>((resolve) => {
          releaseSync = resolve;
        })
    );

    let settled = false;
    const prepared = synchronizeTaskLibraryCanonicalTask(original, {
      sync,
      getSnapshot: () => {
        throw new Error("The settled synchronization result is authoritative.");
      },
      subscribe: () => () => undefined
    }).then((value) => {
      settled = true;
      return value;
    });
    await Promise.resolve();

    expect(sync).toHaveBeenCalledOnce();
    expect(settled).toBe(false);

    releaseSync({
      initialized: true,
      tasks: [moved],
      syncTasks: [],
      pendingCount: 0,
      queuedChanges: [],
      syncError: null,
      pendingTaskIds: [],
      pendingCreates: [],
      conflicts: [],
      phase: "idle",
      lastSyncedAt: "2026-08-11T08:00:00.000Z",
      storageError: null,
      entitlement: null
    });

    await expect(prepared).resolves.toMatchObject({
      id: original.id,
      plannedDate: "2026-08-10",
      version: 2
    });
  });

  it("serializes only known hidden Smart Views in stable navigation order", () => {
    expect(parseHiddenSmartViews(null)).toEqual(new Set());
    expect(parseHiddenSmartViews("not-json")).toEqual(new Set());
    expect(
      parseHiddenSmartViews(JSON.stringify({ version: 1, ids: ["completed", "missing", "today"] }))
    ).toEqual(new Set(["completed", "today"]));
    expect(serializeHiddenSmartViews(new Set(["completed", "today"]))).toBe(
      JSON.stringify({ version: 1, ids: ["today", "completed"] })
    );
  });

  it("maps every active List version to the strict reorder record", () => {
    expect(
      exactListVersions([
        { id: firstLabelId, version: 7 },
        { id: secondLabelId, version: 3 }
      ])
    ).toEqual({ [firstLabelId]: 7, [secondLabelId]: 3 });
  });

  it("maps every active label version to the strict reorder record", () => {
    expect(
      exactLabelVersions([
        { id: firstLabelId, version: 4 },
        { id: secondLabelId, version: 9 }
      ])
    ).toEqual({ [firstLabelId]: 4, [secondLabelId]: 9 });
  });

  it("gates bulk List assignment on checklist tasks like the task menus", () => {
    expect(bulkListAssignmentBlockedReason([task("one"), task("two")])).toBeNull();
    expect(
      bulkListAssignmentBlockedReason([task("one"), task("child", { parentTaskId: "one" })])
    ).toBe("Checklist tasks take their List from their parent task.");
  });

  it("blocks completion or Trash only for tasks covered by a save in progress", () => {
    const covered = task("covered", { title: "Covered", listId: firstLabelId });
    const unrelated = task("unrelated", { title: "Unrelated", listId: secondLabelId });
    const bulk = { batchSavingTaskIds: new Set(["covered"]), savingListId: null };
    expect(taskLibraryTaskChangeBlockedReason(covered, bulk)).toBe(
      "Covered is still saving a bulk change. Try again when it finishes."
    );
    expect(taskLibraryTaskChangeBlockedReason(unrelated, bulk)).toBeNull();

    const listSave = { batchSavingTaskIds: new Set<string>(), savingListId: firstLabelId };
    expect(taskLibraryTaskChangeBlockedReason(covered, listSave)).toBe(
      "Covered is in a List that is still saving. Try again when it finishes."
    );
    expect(taskLibraryTaskChangeBlockedReason(unrelated, listSave)).toBeNull();
  });

  it("keeps archived List projections task-read-only without disabling ordinary Lists", () => {
    const lists = [
      { id: firstLabelId, archivedAt: "2026-08-10T08:00:00.000Z" },
      { id: secondLabelId, archivedAt: null }
    ];

    expect(taskLibraryTaskReadOnly(false, `list:${firstLabelId}`, lists)).toBe(true);
    expect(taskLibraryTaskReadOnly(false, `list:${secondLabelId}`, lists)).toBe(false);
    expect(taskLibraryTaskReadOnly(false, `list:${secondLabelId}`, lists, false)).toBe(true);
    expect(taskLibraryTaskReadOnly(false, "list:missing", lists)).toBe(false);
    expect(taskLibraryTaskReadOnly(false, "list:missing", lists, false)).toBe(true);
    expect(taskLibraryTaskReadOnly(false, "all", lists)).toBe(false);
    expect(taskLibraryTaskReadOnly(true, "all", lists)).toBe(true);
  });

  it("restores archived-label focus to the next row, then the previous row, then the heading", () => {
    const thirdLabelId = "33333333-3333-4333-8333-333333333333";
    const visibleIds = [firstLabelId, secondLabelId, thirdLabelId];

    expect(archivedLabelFocusAfterRemoval(visibleIds, secondLabelId)).toBe(thirdLabelId);
    expect(archivedLabelFocusAfterRemoval(visibleIds, thirdLabelId)).toBe(secondLabelId);
    expect(archivedLabelFocusAfterRemoval([firstLabelId], firstLabelId)).toBeNull();
  });

  it("removes a deleted label assignment without deleting its task or misaligning label names", () => {
    const original = task(firstLabelId, {
      labelIds: [firstLabelId, secondLabelId],
      labels: ["Launch", "Waiting"],
      version: 4
    });

    expect(removeLabelAssignmentFromTask(original, firstLabelId)).toEqual({
      ...original,
      labelIds: [secondLabelId],
      labels: ["Waiting"],
      version: 5
    });
    expect(removeLabelAssignmentFromTask(original, "missing-label")).toBe(original);
  });

  it("tracks appended pages and resets the window after a filter replacement", () => {
    expect(resolveLoadedTaskPageCount(1, { append: true, replacementPageCount: 1 })).toBe(2);
    expect(resolveLoadedTaskPageCount(2, { append: true, replacementPageCount: 1 })).toBe(3);
    expect(resolveLoadedTaskPageCount(3, { append: false, replacementPageCount: 1 })).toBe(1);
    expect(resolveLoadedTaskPageCount(3, { append: false, replacementPageCount: 2 })).toBe(2);
  });

  it("background-refreshes the complete loaded cursor window without fetching beyond it", async () => {
    const thirdTaskId = "33333333-3333-4333-8333-333333333333";
    const payload = (id: string) => ({
      id,
      title: id,
      notes: null,
      plannedMinutes: null,
      priority: "none" as const,
      plannedDate: null,
      backlogWeekStart: null,
      completedAt: null,
      rolloverCount: 0,
      sortKey: 1024,
      version: 1,
      listId: null,
      organizationSortKey: 1024,
      dueDate: null,
      dueTime: null,
      labels: []
    });
    const requestedUrls: string[] = [];
    const request = async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "https://app.uredan.example");
      requestedUrls.push(url.toString());
      return url.searchParams.get("cursor") === "page-2"
        ? Response.json({
            tasks: [payload(secondLabelId), payload(thirdTaskId)],
            nextCursor: "page-3",
            total: 4
          })
        : Response.json({
            tasks: [payload(firstLabelId)],
            nextCursor: "page-2",
            total: 4
          });
    };

    const result = await loadTaskPageWindow(
      new URLSearchParams({ view: "all", limit: "50" }),
      2,
      request
    );

    expect(result).toMatchObject({
      nextCursor: "page-3",
      total: 4,
      loadedPageCount: 2
    });
    expect(result.tasks.map(({ id }) => id)).toEqual([firstLabelId, secondLabelId, thirdTaskId]);
    expect(requestedUrls).toHaveLength(2);
    expect(new URL(requestedUrls[0]!).searchParams.get("cursor")).toBeNull();
    expect(new URL(requestedUrls[1]!).searchParams.get("cursor")).toBe("page-2");
  });

  it("does not resolve a replacement until every loaded page succeeds", async () => {
    const payload = (id: string) => ({
      id,
      title: id,
      notes: null,
      plannedMinutes: null,
      priority: "none" as const,
      plannedDate: null,
      backlogWeekStart: null,
      completedAt: null,
      rolloverCount: 0,
      sortKey: 1024,
      version: 1,
      listId: null,
      organizationSortKey: 1024,
      dueDate: null,
      dueTime: null,
      labels: []
    });
    let releaseSecondPage!: () => void;
    let markSecondPageRequested!: () => void;
    const secondPageRequested = new Promise<void>((resolve) => {
      markSecondPageRequested = resolve;
    });
    const request = async (input: RequestInfo | URL): Promise<Response> => {
      const url = new URL(String(input), "https://app.uredan.example");
      if (url.searchParams.get("cursor") !== "page-2") {
        return Response.json({
          tasks: [payload(firstLabelId)],
          nextCursor: "page-2",
          total: 2
        });
      }
      markSecondPageRequested();
      return new Promise<Response>((resolve) => {
        releaseSecondPage = () =>
          resolve(
            Response.json({
              tasks: [payload(secondLabelId)],
              nextCursor: null,
              total: 2
            })
          );
      });
    };
    let settled = false;
    const pageWindow = loadTaskPageWindow(
      new URLSearchParams({ view: "all", limit: "50" }),
      2,
      request
    ).finally(() => {
      settled = true;
    });

    await secondPageRequested;
    expect(settled).toBe(false);
    releaseSecondPage();

    await expect(pageWindow).resolves.toMatchObject({
      loadedPageCount: 2,
      nextCursor: null
    });
  });

  it("preserves query-only card metadata omitted by mutation responses", () => {
    const current = task(firstLabelId, {
      checklistProgress: { completed: 1, total: 3 },
      labels: ["Focus"],
      labelIds: [secondLabelId],
      recurrenceStatus: "active"
    });
    const incoming = task(firstLabelId, {
      title: "Renamed",
      version: 2,
      checklistProgress: undefined,
      labels: undefined,
      labelIds: undefined,
      recurrenceStatus: undefined
    });

    expect(mergeUniqueTasks([current], [incoming], "append")).toEqual([
      {
        ...incoming,
        checklistProgress: { completed: 1, total: 3 },
        labels: ["Focus"],
        labelIds: [secondLabelId],
        recurrenceStatus: "active"
      }
    ]);
  });

  it("updates existing task records without changing the order of surviving cards", () => {
    const first = task(firstLabelId, { title: "First" });
    const second = task(secondLabelId, { title: "Second" });
    const third = task("33333333-3333-4333-8333-333333333333", { title: "Third" });

    expect(
      mergeTasksInStableOrder(
        [first, second, third],
        [{ ...second, title: "Updated second", version: 2 }],
        "prepend"
      ).map(({ id, title }) => [id, title])
    ).toEqual([
      [first.id, "First"],
      [second.id, "Updated second"],
      [third.id, "Third"]
    ]);
  });

  it("reconciles replica membership while preserving survivors and prepending only new tasks", () => {
    const first = task(firstLabelId);
    const removed = task(secondLabelId);
    const surviving = task("33333333-3333-4333-8333-333333333333");
    const added = task("44444444-4444-4444-8444-444444444444");

    expect(
      mergeTasksInStableOrder(
        [first, removed, surviving],
        [surviving, added, first],
        "prepend",
        true
      ).map(({ id }) => id)
    ).toEqual([added.id, first.id, surviving.id]);
  });

  it("loads every filtered cursor page and rejects results above the safety ceiling", async () => {
    const payload = (id: string) => ({
      id,
      title: id,
      notes: null,
      plannedMinutes: null,
      priority: "none" as const,
      plannedDate: null,
      backlogWeekStart: null,
      completedAt: null,
      rolloverCount: 0,
      sortKey: 1024,
      version: 1,
      listId: null,
      organizationSortKey: 1024,
      dueDate: null,
      dueTime: null,
      labels: []
    });
    const request = async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "https://app.uredan.example");
      return url.searchParams.get("cursor") === "next"
        ? Response.json({ tasks: [payload(secondLabelId)], nextCursor: null, total: 2 })
        : Response.json({ tasks: [payload(firstLabelId)], nextCursor: "next", total: 2 });
    };

    await expect(
      loadEveryTaskPage(new URLSearchParams({ view: "all" }), request, 10_000)
    ).resolves.toMatchObject([{ id: firstLabelId }, { id: secondLabelId }]);
    await expect(
      loadEveryTaskPage(
        new URLSearchParams({ view: "all" }),
        async () =>
          Response.json({ tasks: [payload(firstLabelId)], nextCursor: null, total: 10_001 }),
        10_000
      )
    ).rejects.toThrow("Select all supports up to 10,000 tasks");
  });

  it("keeps explicit query-metadata clears from authoritative responses", () => {
    const current = task(firstLabelId, {
      checklistProgress: { completed: 1, total: 1 },
      labels: ["Focus"],
      labelIds: [secondLabelId],
      recurrenceStatus: "active"
    });
    const incoming = task(firstLabelId, {
      checklistProgress: null,
      labels: [],
      labelIds: [],
      recurrenceStatus: null
    });

    expect(mergeUniqueTasks([current], [incoming], "prepend")).toEqual([incoming]);
  });

  it("groups Today once using overdue, due-today, then planned-today precedence", () => {
    const groups = taskLibraryGroups(
      [
        task("overdue", { dueDate: "2026-07-28", plannedDate: "2026-07-29" }),
        task("due", { dueDate: "2026-07-29", plannedDate: "2026-07-29" }),
        task("planned", { plannedDate: "2026-07-29" })
      ],
      "today",
      "2026-07-29"
    );

    expect(groups.map(({ id, tasks }) => [id, tasks.map(({ id: taskId }) => taskId)])).toEqual([
      ["overdue", ["overdue"]],
      ["due-today", ["due"]],
      ["planned-today", ["planned"]]
    ]);
  });

  it("separates a List into active and completed groups with exact counts", () => {
    expect(
      taskLibraryGroups(
        [task("active"), task("done", { completed: true })],
        `list:${firstLabelId}`,
        "2026-07-29"
      ).map(({ id, tasks }) => [id, tasks.length])
    ).toEqual([
      ["active", 1],
      ["completed", 1]
    ]);
  });

  it("builds exact version maps without inventing missing versions", () => {
    expect(exactTaskVersions([task(firstLabelId, { version: 7 }), task(secondLabelId)])).toEqual({
      [firstLabelId]: 7,
      [secondLabelId]: 1
    });
  });

  it("resolves active and Trash List membership before destructive removal", async () => {
    const otherListId = "33333333-3333-4333-8333-333333333333";
    const payload = (id: string, listId: string, version: number) => ({
      id,
      title: id,
      notes: null,
      plannedMinutes: null,
      priority: "none" as const,
      plannedDate: null,
      backlogWeekStart: null,
      completedAt: null,
      rolloverCount: 0,
      sortKey: 1024,
      version,
      listId,
      organizationSortKey: 1024,
      dueDate: null,
      dueTime: null,
      labels: []
    });
    const request = async (input: RequestInfo | URL) => {
      const url = String(input);
      return Response.json({
        tasks: url.includes("view=list")
          ? [payload(firstLabelId, firstLabelId, 2)]
          : [payload(secondLabelId, firstLabelId, 5), payload(otherListId, otherListId, 9)],
        nextCursor: null
      });
    };

    await expect(resolveListTaskScope(firstLabelId, request)).resolves.toEqual({
      expectedTaskVersions: {
        [firstLabelId]: 2,
        [secondLabelId]: 5
      },
      taskCount: 2
    });
  });
});
