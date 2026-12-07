import type { PlannerTask } from "../planner";
import type { SyncTask } from "../planner-sync-protocol";

import {
  compareTasks,
  placementKey,
  plannerTaskFromSyncTask,
  syncTasksEqual,
  type ReplicaPlacement
} from "./task-materialization";

const EMPTY_TASKS: readonly PlannerTask[] = Object.freeze([]);
const EMPTY_SYNC_TASKS: readonly SyncTask[] = Object.freeze([]);

/** Index of the first entry in a `compareTasks`-sorted group that sorts at or after `task`. */
function lowerBound(group: readonly SyncTask[], task: SyncTask): number {
  let low = 0;
  let high = group.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (compareTasks(group[middle]!, task) < 0) low = middle + 1;
    else high = middle;
  }
  return low;
}

type Base = { task: PlannerTask; row: SyncTask; index: number };
type Planned = { task: PlannerTask; base: PlannerTask };

/**
 * The replica's in-memory read model (LF-29). It holds the projected task of every row and keeps
 * its derived views current incrementally, instead of rereading and resorting every task:
 *
 * - each placement group (a day, a weekly Backlog, or the Braindump) in display order;
 * - each task's `PlannerTask`, whose object identity changes only when the task, its position in
 *   its group, or one of its checklist child tasks changes;
 * - the tasks of each List.
 *
 * Selectors return the same array for a group or List that did not change, so a view of one day
 * re-renders only when that day changes.
 */
export class ReplicaTaskProjection {
  private readonly rows = new Map<string, SyncTask>();
  private readonly groups = new Map<string, SyncTask[]>();
  /** `PlannerTask` without `checklistTasks`; a parent's checklist refers to these. */
  private readonly bases = new Map<string, Base>();
  private readonly planned = new Map<string, Planned>();
  private readonly plannerGroups = new Map<string, readonly PlannerTask[]>();
  private readonly childrenByParent = new Map<string, Set<string>>();
  private readonly listMembers = new Map<string | null, Set<string>>();
  private readonly listViews = new Map<string | null, readonly PlannerTask[]>();
  private flatTasks: PlannerTask[] | null = null;
  private flatSyncTasks: SyncTask[] | null = null;
  private generationValue = 0;
  private loadedValue = false;

  /** Increases whenever a projected task changes. */
  get generation(): number {
    return this.generationValue;
  }

  /** False until the first complete load. */
  get loaded(): boolean {
    return this.loadedValue;
  }

  get size(): number {
    return this.rows.size;
  }

  clear(): void {
    this.rows.clear();
    this.groups.clear();
    this.bases.clear();
    this.planned.clear();
    this.plannerGroups.clear();
    this.childrenByParent.clear();
    this.listMembers.clear();
    this.listViews.clear();
    this.flatTasks = null;
    this.flatSyncTasks = null;
    this.loadedValue = false;
    this.generationValue += 1;
  }

  /**
   * Replaces every row. A row equal to the one already held keeps its objects, so even a full
   * reload replaces only what changed.
   */
  reset(tasks: readonly SyncTask[]): string[] {
    const next = new Map<string, SyncTask | null>();
    for (const id of this.rows.keys()) next.set(id, null);
    for (const task of tasks) next.set(task.id, task);
    this.loadedValue = true;
    return this.apply(next);
  }

  /** Applies projected rows by task ID; `null` removes one. Returns the IDs that changed. */
  apply(changes: ReadonlyMap<string, SyncTask | null>): string[] {
    const changed: string[] = [];
    const dirtyGroups = new Set<string>();
    const dirtyParents = new Set<string>();
    for (const [id, next] of changes) {
      const previous = this.rows.get(id) ?? null;
      if (previous === next) continue;
      if (previous && next && syncTasksEqual(previous, next)) continue;
      changed.push(id);
      dirtyParents.add(id);
      if (previous) this.detach(id, previous, dirtyGroups, dirtyParents);
      if (next) this.attach(id, next, dirtyGroups, dirtyParents);
      else {
        this.rows.delete(id);
        this.bases.delete(id);
        this.planned.delete(id);
      }
    }
    if (changed.length === 0) return changed;
    this.rebuild(dirtyGroups, dirtyParents);
    this.flatTasks = null;
    this.flatSyncTasks = null;
    this.generationValue += 1;
    return changed;
  }

  private detach(id: string, row: SyncTask, dirtyGroups: Set<string>, parents: Set<string>) {
    const groupKey = placementKey(row);
    const group = this.groups.get(groupKey);
    if (group) {
      const index = group.indexOf(row);
      if (index >= 0) group.splice(index, 1);
      if (group.length === 0) this.groups.delete(groupKey);
    }
    dirtyGroups.add(groupKey);
    if (row.parentTaskId) {
      this.childrenByParent.get(row.parentTaskId)?.delete(id);
      parents.add(row.parentTaskId);
    }
    this.listMembers.get(row.listId)?.delete(id);
    this.listViews.delete(row.listId);
  }

  private attach(id: string, row: SyncTask, dirtyGroups: Set<string>, parents: Set<string>) {
    this.rows.set(id, row);
    const groupKey = placementKey(row);
    const group = this.groups.get(groupKey) ?? [];
    group.splice(lowerBound(group, row), 0, row);
    this.groups.set(groupKey, group);
    dirtyGroups.add(groupKey);
    if (row.parentTaskId) {
      const children = this.childrenByParent.get(row.parentTaskId) ?? new Set<string>();
      children.add(id);
      this.childrenByParent.set(row.parentTaskId, children);
      parents.add(row.parentTaskId);
    }
    const members = this.listMembers.get(row.listId) ?? new Set<string>();
    members.add(id);
    this.listMembers.set(row.listId, members);
    this.listViews.delete(row.listId);
  }

  private rebuild(dirtyGroups: Set<string>, dirtyParents: Set<string>): void {
    const parents = new Set(dirtyParents);
    for (const groupKey of dirtyGroups) {
      for (const [index, row] of (this.groups.get(groupKey) ?? []).entries()) {
        const previous = this.bases.get(row.id);
        if (previous && previous.row === row && previous.index === index) continue;
        this.bases.set(row.id, { task: plannerTaskFromSyncTask(row, index), row, index });
        parents.add(row.id);
        if (row.parentTaskId) parents.add(row.parentTaskId);
      }
    }
    const touchedGroups = new Set(dirtyGroups);
    for (const id of parents) {
      const base = this.bases.get(id);
      const row = this.rows.get(id);
      if (!base || !row) continue;
      const next = this.withChecklistTasks(id, base.task);
      if (this.planned.get(id)?.task === next) continue;
      this.planned.set(id, { task: next, base: base.task });
      touchedGroups.add(placementKey(row));
    }
    for (const groupKey of touchedGroups) {
      const group = this.groups.get(groupKey);
      const previous = this.plannerGroups.get(groupKey);
      if (!group) {
        this.plannerGroups.delete(groupKey);
        for (const task of previous ?? []) this.listViews.delete(task.listId ?? null);
        continue;
      }
      const next = group.map(({ id }) => this.planned.get(id)!.task);
      if (
        previous &&
        previous.length === next.length &&
        previous.every((task, index) => task === next[index])
      ) {
        continue;
      }
      this.plannerGroups.set(groupKey, next);
      for (const task of next) this.listViews.delete(task.listId ?? null);
      for (const task of previous ?? []) this.listViews.delete(task.listId ?? null);
    }
  }

  private withChecklistTasks(id: string, base: PlannerTask): PlannerTask {
    const childIds = this.childrenByParent.get(id);
    if (!childIds || childIds.size === 0) return base;
    const checklistTasks = (base.checklistItems ?? []).flatMap(({ taskId }) => {
      if (!taskId || !childIds.has(taskId)) return [];
      const child = this.bases.get(taskId);
      return child ? [child.task] : [];
    });
    const previous = this.planned.get(id);
    if (
      previous &&
      previous.base === base &&
      previous.task.checklistTasks?.length === checklistTasks.length &&
      previous.task.checklistTasks.every((child, index) => child === checklistTasks[index])
    ) {
      return previous.task;
    }
    return { ...base, checklistTasks };
  }

  /** Every task in display order: by group, then position. */
  tasks(): PlannerTask[] {
    if (this.flatTasks) return this.flatTasks;
    const flat: PlannerTask[] = [];
    for (const groupKey of this.sortedGroupKeys()) {
      for (const task of this.plannerGroups.get(groupKey) ?? EMPTY_TASKS) flat.push(task);
    }
    this.flatTasks = flat;
    return flat;
  }

  syncTasks(): SyncTask[] {
    if (this.flatSyncTasks) return this.flatSyncTasks;
    const flat: SyncTask[] = [];
    for (const groupKey of this.sortedGroupKeys()) {
      for (const task of this.groups.get(groupKey) ?? EMPTY_SYNC_TASKS) flat.push(task);
    }
    this.flatSyncTasks = flat;
    return flat;
  }

  private sortedGroupKeys(): string[] {
    return [...this.groups.keys()].sort((left, right) => left.localeCompare(right));
  }

  task(id: string): PlannerTask | undefined {
    return this.planned.get(id)?.task;
  }

  syncTask(id: string): SyncTask | undefined {
    return this.rows.get(id);
  }

  has(id: string): boolean {
    return this.rows.has(id);
  }

  /** IDs of every projected row. */
  ids(): IterableIterator<string> {
    return this.rows.keys();
  }

  /** One placement group's tasks in display order; the same array until that group changes. */
  group(placement: ReplicaPlacement): readonly PlannerTask[] {
    return this.plannerGroups.get(placementKey(placement)) ?? EMPTY_TASKS;
  }

  /** One placement group's projected rows in display order. */
  syncGroup(placement: ReplicaPlacement): readonly SyncTask[] {
    return this.groups.get(placementKey(placement)) ?? EMPTY_SYNC_TASKS;
  }

  /** Tasks assigned to a List, or to none for `null`, in display order. */
  list(listId: string | null): readonly PlannerTask[] {
    const cached = this.listViews.get(listId);
    if (cached) return cached;
    const members = this.listMembers.get(listId);
    if (!members || members.size === 0) return EMPTY_TASKS;
    const view = [...members]
      .flatMap((id) => {
        const row = this.rows.get(id);
        const planned = this.planned.get(id);
        return row && planned ? [{ row, task: planned.task }] : [];
      })
      .sort((left, right) => compareTasks(left.row, right.row))
      .map(({ task }) => task);
    this.listViews.set(listId, view);
    return view;
  }
}
