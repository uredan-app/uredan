import type { PlannerTask, TaskPriority } from "../planner";
import type {
  PlannerReplica,
  PlannerReplicaCompletedTimelineCorrection,
  PlannerReplicaLabel,
  PlannerReplicaPatch
} from "../planner-replica";
import { instantForLocalDateMinutes } from "../zoned-date";

/**
 * Field commands (ADR 0055, LF-38): changes to an existing task's fields as local replica writes:
 * its title, notes, duration, priority, due date, scheduled time, completion, completed Timeline
 * timing, List and labels. Planner and Tasks call these; read-only checks, the "Plan this task for
 * a day" check, checking that a List or label is still offered, optimistic rows, announcements,
 * status refreshes, and the online routes (for tasks the replica does not hold, such as checklist
 * children, and for a recurring task's completion) stay in the components.
 */

/** The List to assign, or null for none, with the List version the protocol expects. */
export type ListAssignment = {
  listId: string | null;
  /** The List's version as this device knows it. Absent when the task leaves its List. */
  listVersion?: number;
};

/**
 * The task as a List change leaves it locally. Its status belonged to the old List, so it is
 * cleared; the new List's statuses arrive with the next sync.
 */
function withoutListStatus(task: PlannerTask): PlannerTask {
  return { ...task, status: undefined, statusOptions: undefined };
}

/** Assign one replica task to a List, or to none, as one local replica write. */
export async function assignTaskList(
  context: { replica: Pick<PlannerReplica, "assignList"> },
  { taskId, listId, listVersion }: ListAssignment & { taskId: string }
): Promise<PlannerTask> {
  return withoutListStatus(await context.replica.assignList(taskId, listId, listVersion));
}

/**
 * Assign several replica tasks to a List, or to none, in one replica write: all of them, or none.
 * A task already in the List is skipped. Resolves with the tasks it assigned, in the given order.
 */
export async function assignTasksToList(
  context: { replica: Pick<PlannerReplica, "write"> },
  { tasks, listId, listVersion }: ListAssignment & { tasks: readonly PlannerTask[] }
): Promise<PlannerTask[]> {
  const local = await context.replica.write(async (write) => {
    const assignedIds: string[] = [];
    for (const task of tasks) {
      if ((task.listId ?? null) === listId) continue;
      await write.assignList(task.id, listId, listVersion);
      assignedIds.push(task.id);
    }
    return assignedIds;
  });
  return local.result.flatMap((id) => {
    const assigned = local.tasks.get(id);
    return assigned ? [withoutListStatus(assigned)] : [];
  });
}

/** A label as a page knows it: its id, its name, and the List it belongs to, if any. */
export type KnownTaskLabel = { id: string; name: string; listId?: string | null };

/**
 * Set a replica task's global labels as one local replica write. A label from a List never travels
 * in `set-labels`, so it is left out here; it goes through {@link assignTaskListLabelsOnline}.
 */
export function setTaskGlobalLabels(
  context: { replica: Pick<PlannerReplica, "setLabels"> },
  { taskId, labels }: { taskId: string; labels: readonly KnownTaskLabel[] }
): Promise<PlannerTask> {
  return context.replica.setLabels(
    taskId,
    labels.filter((label) => !label.listId).map(({ id, name }) => ({ id, name }))
  );
}

/**
 * A task's global labels for a replica write: each label with its catalog name. Null when the
 * catalog cannot classify one of them, because `set-labels` may carry only labels the catalog
 * knows to be global; such a task keeps the canonical route.
 */
export function catalogGlobalLabels(
  labelIds: readonly string[],
  catalog: ReadonlyMap<string, KnownTaskLabel>
): PlannerReplicaLabel[] | null {
  const labels: PlannerReplicaLabel[] = [];
  for (const id of labelIds) {
    const option = catalog.get(id);
    if (!option) return null;
    if (!option.listId) labels.push({ id, name: option.name });
  }
  return labels;
}

/**
 * Add one global label to several replica tasks in one replica write: all of them, or none. Each
 * entry carries the task's current global labels; a task that already has the label is skipped.
 * Resolves with the tasks it labeled, by id.
 */
export async function addGlobalLabelToTasks(
  context: { replica: Pick<PlannerReplica, "write"> },
  {
    tasks,
    label
  }: {
    tasks: readonly { taskId: string; globalLabels: readonly PlannerReplicaLabel[] }[];
    label: PlannerReplicaLabel;
  }
): Promise<Map<string, PlannerTask>> {
  const local = await context.replica.write(async (write) => {
    const labeledIds: string[] = [];
    for (const { taskId, globalLabels } of tasks) {
      if (globalLabels.some(({ id }) => id === label.id)) continue;
      await write.setLabels(taskId, [...globalLabels, { id: label.id, name: label.name }]);
      labeledIds.push(taskId);
    }
    return labeledIds;
  });
  return new Map(
    local.result.flatMap((id) => {
      const labeled = local.tasks.get(id);
      return labeled ? [[id, labeled] as const] : [];
    })
  );
}

/**
 * The List a label editor's change belongs to: the scope the editor names, or else the List of the
 * one label that changed. Null for a global label, or when nothing changed.
 */
export function labelChangeScope(
  previousLabelIds: readonly string[],
  nextLabels: readonly KnownTaskLabel[],
  catalog: ReadonlyMap<string, KnownTaskLabel>,
  changedScopeListId: string | null | undefined
): string | null {
  if (changedScopeListId !== undefined) return changedScopeListId;
  const previousIds = new Set(previousLabelIds);
  const nextIds = new Set(nextLabels.map(({ id }) => id));
  const changedLabelId = [...new Set([...previousIds, ...nextIds])].find(
    (labelId) => previousIds.has(labelId) !== nextIds.has(labelId)
  );
  const changedLabel = changedLabelId
    ? (nextLabels.find(({ id }) => id === changedLabelId) ?? catalog.get(changedLabelId))
    : undefined;
  return changedLabel?.listId ?? null;
}

/** The server's answer to a List-label assignment: the task's labels from that List. */
export type TaskListLabelsPayload<Label> = {
  taskId: string;
  taskVersion: number;
  labels: Label[];
};

/**
 * Replace a task's labels from one List through the server, online. List labels are not replica
 * fields yet, so this is the one label change that is not a local write.
 */
export async function assignTaskListLabelsOnline<Label>(
  context: {
    request: typeof fetch;
    createId: () => string;
    /** The page's JSON reader, which raises its own task-system errors. */
    readJson: <T>(response: Response) => Promise<T>;
  },
  input: {
    taskId: string;
    listId: string;
    expectedTaskVersion: number;
    labelIds: readonly string[];
  }
): Promise<TaskListLabelsPayload<Label>> {
  // Called unbound: `fetch` rejects any other receiver.
  const { request, createId, readJson } = context;
  return readJson<TaskListLabelsPayload<Label>>(
    await request(`/api/task-system/tasks/${encodeURIComponent(input.taskId)}/list-labels`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        idempotencyKey: createId(),
        expectedTaskVersion: input.expectedTaskVersion,
        listId: input.listId,
        labelIds: input.labelIds
      })
    })
  );
}

/**
 * The labels of `labelIds`, in that order. A later source wins over an earlier one for the same
 * id, so the server's answer replaces what this device knew. An id no source knows is left out.
 */
export function orderedLabels<Label extends { id: string }>(
  labelIds: readonly string[],
  ...sources: readonly (readonly Label[])[]
): Label[] {
  const byId = new Map<string, Label>();
  for (const source of sources) for (const label of source) byId.set(label.id, label);
  return labelIds.flatMap((id) => {
    const label = byId.get(id);
    return label ? [label] : [];
  });
}

/** The fields a details edit or a task control changes. */
export type TaskFieldValues = {
  title?: string;
  /** Null clears the notes. */
  notes?: string | null;
  /** Null clears the duration. */
  plannedMinutes?: number | null;
  priority?: TaskPriority;
  completed?: boolean;
};

/** An edit's title, notes, duration and priority as one replica patch. */
export function taskFieldPatch(values: TaskFieldValues): PlannerReplicaPatch {
  return {
    ...(values.title !== undefined ? { title: values.title } : {}),
    ...("notes" in values ? { notes: values.notes ?? null } : {}),
    ...("plannedMinutes" in values ? { plannedMinutes: values.plannedMinutes ?? null } : {}),
    ...(values.priority !== undefined ? { priority: values.priority } : {})
  };
}

/**
 * Save an edit as local replica writes: one patch for its fields, then its completion when it sets
 * one. An edit with neither writes nothing and returns null.
 */
export async function updateTaskFields(
  context: { replica: Pick<PlannerReplica, "patch" | "setCompletion"> },
  { taskId, values }: { taskId: string; values: TaskFieldValues }
): Promise<PlannerTask | null> {
  const patch = taskFieldPatch(values);
  let saved: PlannerTask | null = null;
  if (Object.keys(patch).length > 0) saved = await context.replica.patch(taskId, patch);
  if (values.completed !== undefined) {
    saved = await setTaskCompletion(context, { taskId, completed: values.completed });
  }
  return saved;
}

/**
 * Mark a replica task complete or incomplete as one local replica write: a queued
 * `set-completion`. Status choice (Track C) relies on that kind: while a completion change is
 * queued, the task's status is unknown and choosing one needs a connection, and a conflict's Retry
 * reopens a task through it.
 */
export async function setTaskCompletion(
  context: { replica: Pick<PlannerReplica, "setCompletion"> },
  { taskId, completed }: { taskId: string; completed: boolean }
): Promise<PlannerTask> {
  return context.replica.setCompletion(taskId, completed);
}

/**
 * The correction that moves a completed task's Timeline block to start at `plannedStartMinutes`
 * and last `plannedMinutes` on its planned day: the task then completed when that block ends, at
 * that local time in `timeZone`. Null for an open task or one with no planned day, which has no
 * completed timing to correct.
 */
export function completedTimelineCorrection(
  task: Pick<PlannerTask, "completed" | "plannedDate">,
  plannedStartMinutes: number,
  plannedMinutes: number,
  timeZone: string
): PlannerReplicaCompletedTimelineCorrection | null {
  if (!task.completed || !task.plannedDate) return null;
  return {
    plannedStartMinutes,
    plannedMinutes,
    completedAt: instantForLocalDateMinutes(
      task.plannedDate,
      plannedStartMinutes + plannedMinutes,
      timeZone
    ).toISOString()
  };
}

/** Save a completed task's corrected Timeline timing as one local replica write. */
export async function correctCompletedTaskTimeline(
  context: { replica: Pick<PlannerReplica, "correctCompletedTimeline"> },
  { taskId, correction }: { taskId: string; correction: PlannerReplicaCompletedTimelineCorrection }
): Promise<PlannerTask> {
  return context.replica.correctCompletedTimeline(taskId, correction);
}

/** Set or clear a task's due date as one replica patch. A time without a date is not kept. */
export async function setTaskDueDate(
  context: { replica: Pick<PlannerReplica, "patch"> },
  { taskId, dueDate, dueTime }: { taskId: string; dueDate: string | null; dueTime: string | null }
): Promise<PlannerTask> {
  return context.replica.patch(taskId, { dueDate, dueTime: dueDate ? dueTime : null });
}

/** Set or clear a task's scheduled start, in minutes after midnight, as one replica patch. */
export async function setTaskPlannedStart(
  context: { replica: Pick<PlannerReplica, "patch"> },
  { taskId, plannedStartMinutes }: { taskId: string; plannedStartMinutes: number | null }
): Promise<PlannerTask> {
  return context.replica.patch(taskId, { plannedStartMinutes });
}
