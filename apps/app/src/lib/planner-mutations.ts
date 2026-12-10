import {
  BRAINDUMP_GROUP,
  flattenTaskGroups,
  groupTasks,
  isWeeklyBacklogGroup,
  orderScheduledTasksChronologically,
  placementForGroup,
  taskGroup,
  taskProjectionGroups,
  weeklyBacklogGroup,
  type PlannerTask
} from "./planner";

export type PlannerTaskGroups = Record<string, PlannerTask[]>;

export type PlannerReorderList = {
  plannedDate: string | null;
  backlogWeekStart: string | null;
  taskIds: string[];
};

export type PlannerOrganizationReorder = {
  taskIds: string[];
};

export type PlannerOptimisticChange =
  | { kind: "create"; task: PlannerTask }
  | { kind: "update"; taskId: string; values: Partial<PlannerTask> }
  | { kind: "delete"; taskId: string }
  | { kind: "reorder"; lists: PlannerReorderList[] }
  | { kind: "reorder-organization"; order: PlannerOrganizationReorder };

export type PlannerMutationLayer = {
  id: number;
  keys: string[];
  change: PlannerOptimisticChange;
};

export type PlannerMutationState = {
  authoritative: PlannerTaskGroups;
  pending: PlannerMutationLayer[];
};

function groupForPlacement(plannedDate: string | null, backlogWeekStart: string | null): string {
  if (plannedDate) return plannedDate;
  if (backlogWeekStart) return weeklyBacklogGroup(backlogWeekStart);
  return BRAINDUMP_GROUP;
}

function normalizeGroups(groups: PlannerTaskGroups): PlannerTaskGroups {
  return Object.fromEntries(
    Object.entries(groups).map(([group, tasks]) => {
      const placedTasks = tasks.map((task) => ({
        ...task,
        ...placementForGroup(group)
      }));
      const orderedTasks =
        group === BRAINDUMP_GROUP || isWeeklyBacklogGroup(group)
          ? placedTasks
          : orderScheduledTasksChronologically(placedTasks);
      return [
        group,
        orderedTasks.map((task, index) => ({
          ...task,
          sortKey: (index + 1) * 1024
        }))
      ];
    })
  );
}

function replaceTask(
  groups: PlannerTaskGroups,
  taskId: string,
  task: PlannerTask
): PlannerTaskGroups {
  const previous = Object.values(groups)
    .flat()
    .find((candidate) => candidate.id === taskId || candidate.id === task.id);
  const mergedTask: PlannerTask = {
    ...task,
    createdAt: task.createdAt ?? previous?.createdAt,
    checklistProgress:
      task.checklistProgress === undefined ? previous?.checklistProgress : task.checklistProgress,
    checklistPlannedMinutes:
      task.checklistPlannedMinutes === undefined
        ? previous?.checklistPlannedMinutes
        : task.checklistPlannedMinutes,
    labels: task.labels === undefined ? previous?.labels : task.labels,
    labelIds: task.labelIds === undefined ? previous?.labelIds : task.labelIds,
    recurrenceStatus:
      task.recurrenceStatus === undefined ? previous?.recurrenceStatus : task.recurrenceStatus,
    reminder: task.reminder === undefined ? previous?.reminder : task.reminder,
    ...(!Object.hasOwn(task, "status") ? { status: previous?.status } : {}),
    ...(!Object.hasOwn(task, "statusOptions") ? { statusOptions: previous?.statusOptions } : {}),
    ...(!Object.hasOwn(task, "workSessions") ? { workSessions: previous?.workSessions } : {})
  };
  const next = Object.fromEntries(
    Object.entries(groups).map(([group, tasks]) => [
      group,
      tasks.filter((candidate) => candidate.id !== taskId && candidate.id !== task.id)
    ])
  ) as PlannerTaskGroups;
  for (const destination of taskProjectionGroups(mergedTask)) {
    next[destination] = [...(next[destination] ?? []), mergedTask].sort((left, right) => {
      return left.sortKey - right.sortKey;
    });
  }
  return normalizeGroups(next);
}

function updateTask(
  groups: PlannerTaskGroups,
  taskId: string,
  values: Partial<PlannerTask>
): PlannerTaskGroups {
  let existing: PlannerTask | undefined;
  const existingIndices = new Map<string, number>();

  for (const [group, tasks] of Object.entries(groups)) {
    const index = tasks.findIndex((task) => task.id === taskId);
    if (index >= 0) {
      existing ??= tasks[index];
      existingIndices.set(group, index);
    }
  }

  if (!existing) return groups;

  const task = { ...existing, ...values };
  const next = Object.fromEntries(
    Object.entries(groups).map(([group, tasks]) => [
      group,
      tasks.filter((candidate) => candidate.id !== taskId)
    ])
  ) as PlannerTaskGroups;
  for (const destination of taskProjectionGroups(task)) {
    const destinationTasks = [...(next[destination] ?? [])];
    const existingIndex = existingIndices.get(destination);
    const insertionIndex =
      existingIndex === undefined
        ? destinationTasks.length
        : Math.min(existingIndex, destinationTasks.length);
    destinationTasks.splice(insertionIndex, 0, task);
    next[destination] = destinationTasks;
  }
  return normalizeGroups(next);
}

function removeTask(groups: PlannerTaskGroups, taskId: string): PlannerTaskGroups {
  return normalizeGroups(
    Object.fromEntries(
      Object.entries(groups).map(([group, tasks]) => [
        group,
        tasks.filter((task) => task.id !== taskId)
      ])
    )
  );
}

function reorderLists(groups: PlannerTaskGroups, lists: PlannerReorderList[]): PlannerTaskGroups {
  const taskById = new Map(flattenTaskGroups(groups).map((task) => [task.id, task]));
  const listedIds = new Set(lists.flatMap((list) => list.taskIds));

  for (const list of lists) {
    const group = groupForPlacement(list.plannedDate, list.backlogWeekStart);
    const ordered = list.taskIds.flatMap((taskId) => {
      const task = taskById.get(taskId);
      return task ? [task] : [];
    });
    const unlisted = (groups[group] ?? []).filter(
      (task) => taskGroup(task) === group && !listedIds.has(task.id)
    );

    // An older failed deletion can make an item reappear while a newer reorder
    // is still pending. Keep that item at its prior index instead of dropping it.
    for (const task of unlisted) {
      const priorIndex = groups[group]?.findIndex((candidate) => candidate.id === task.id) ?? -1;
      ordered.splice(Math.max(0, Math.min(priorIndex, ordered.length)), 0, task);
    }

    const placement = placementForGroup(group);
    for (const [index, task] of ordered.entries()) {
      taskById.set(task.id, {
        ...task,
        ...placement,
        sortKey: (index + 1) * 1024
      });
    }
  }

  const dates = Object.keys(groups).filter(
    (group) => group !== BRAINDUMP_GROUP && !isWeeklyBacklogGroup(group)
  );
  const projected = normalizeGroups(groupTasks([...taskById.values()], dates));

  for (const group of Object.keys(groups)) {
    projected[group] ??= [];
  }

  return projected;
}

function reorderOrganization(
  groups: PlannerTaskGroups,
  order: PlannerOrganizationReorder
): PlannerTaskGroups {
  const braindump = groups[BRAINDUMP_GROUP] ?? [];
  const taskById = new Map(braindump.map((task) => [task.id, task]));
  const orderedIds = new Set(order.taskIds);
  const ordered = order.taskIds.flatMap((taskId) => {
    const task = taskById.get(taskId);
    return task ? [task] : [];
  });

  // Keep tasks restored by an older failed mutation at their prior relative
  // position instead of letting a newer organization reorder drop them.
  for (const task of braindump) {
    if (orderedIds.has(task.id)) continue;
    const priorIndex = braindump.findIndex((candidate) => candidate.id === task.id);
    ordered.splice(Math.max(0, Math.min(priorIndex, ordered.length)), 0, task);
  }

  return normalizeGroups({
    ...groups,
    [BRAINDUMP_GROUP]: ordered
  });
}

export function applyPlannerChange(
  groups: PlannerTaskGroups,
  change: PlannerOptimisticChange
): PlannerTaskGroups {
  switch (change.kind) {
    case "create":
      return replaceTask(groups, change.task.id, change.task);
    case "update":
      return updateTask(groups, change.taskId, change.values);
    case "delete":
      return removeTask(groups, change.taskId);
    case "reorder":
      return reorderLists(groups, change.lists);
    case "reorder-organization":
      return reorderOrganization(groups, change.order);
  }
}

export function createPlannerMutationState(
  tasks: PlannerTask[],
  dates: string[]
): PlannerMutationState {
  return {
    authoritative: groupTasks(tasks, dates),
    pending: []
  };
}

export function beginPlannerMutation(
  state: PlannerMutationState,
  layer: PlannerMutationLayer
): PlannerMutationState {
  return { ...state, pending: [...state.pending, layer] };
}

export function materializePlannerMutations(state: PlannerMutationState): PlannerTaskGroups {
  return state.pending.reduce(
    (groups, layer) => applyPlannerChange(groups, layer.change),
    state.authoritative
  );
}

export function confirmPlannerMutation(
  state: PlannerMutationState,
  mutationId: number,
  authoritativeTasks: PlannerTask[] = []
): PlannerMutationState {
  const layer = state.pending.find((candidate) => candidate.id === mutationId);
  if (!layer) return state;

  let authoritative = applyPlannerChange(state.authoritative, layer.change);
  let pending = state.pending.filter((candidate) => candidate.id !== mutationId);

  if (layer.change.kind === "create") {
    const temporaryId = layer.change.task.id;
    const persistedTask = authoritativeTasks.find((task) => task.id !== temporaryId);
    if (persistedTask) {
      authoritative = removeTask(authoritative, temporaryId);
      const persistedId = persistedTask.id;
      pending = pending.map((candidate) => ({
        ...candidate,
        keys: candidate.keys.map((key) =>
          key === plannerTaskKey(temporaryId) ? plannerTaskKey(persistedId) : key
        ),
        change:
          candidate.change.kind === "update" || candidate.change.kind === "delete"
            ? candidate.change.taskId === temporaryId
              ? { ...candidate.change, taskId: persistedId }
              : candidate.change
            : candidate.change.kind === "reorder"
              ? {
                  ...candidate.change,
                  lists: candidate.change.lists.map((list) => ({
                    ...list,
                    taskIds: list.taskIds.map((taskId) =>
                      taskId === temporaryId ? persistedId : taskId
                    )
                  }))
                }
              : candidate.change.kind === "reorder-organization"
                ? {
                    ...candidate.change,
                    order: {
                      taskIds: candidate.change.order.taskIds.map((taskId) =>
                        taskId === temporaryId ? persistedId : taskId
                      )
                    }
                  }
                : candidate.change
      }));
    }
  }

  for (const task of authoritativeTasks) {
    authoritative = replaceTask(authoritative, task.id, task);
  }

  return {
    authoritative,
    pending
  };
}

export function failPlannerMutation(
  state: PlannerMutationState,
  mutationId: number
): PlannerMutationState {
  return {
    ...state,
    pending: state.pending.filter((candidate) => candidate.id !== mutationId)
  };
}

const replicaGroupViews = new WeakMap<readonly PlannerTask[], Map<string, PlannerTask[]>>();

/**
 * One Planner group read from a replica placement group, with the Planner's own rules: checklist
 * child tasks without a placement belong only to their parent, and a day lists scheduled tasks
 * chronologically. The result is the same array for as long as the replica group is.
 */
function plannerGroupFromReplica(source: readonly PlannerTask[], group: string): PlannerTask[] {
  const views = replicaGroupViews.get(source) ?? new Map<string, PlannerTask[]>();
  const cached = views.get(group);
  if (cached) return cached;
  const projected = source.filter((task) => taskProjectionGroups(task)[0] === group);
  const view =
    group === BRAINDUMP_GROUP || isWeeklyBacklogGroup(group)
      ? projected
      : orderScheduledTasksChronologically(projected);
  views.set(group, view);
  replicaGroupViews.set(source, views);
  return view;
}

/**
 * The Planner's groups as a projection of the replica (LF-37): the replica is the only read
 * model, so no task is merged in from memory. A group and its tasks keep their identity until
 * the replica changes them, so views of unchanged days skip their work.
 */
export function plannerGroupsFromReplica(
  replica: {
    tasks: readonly PlannerTask[];
    group(placement: {
      plannedDate: string | null;
      backlogWeekStart: string | null;
    }): readonly PlannerTask[];
  },
  dates: readonly string[]
): PlannerTaskGroups {
  const names = new Set<string>([BRAINDUMP_GROUP, ...dates]);
  for (const date of dates) names.add(weeklyBacklogGroup(date));
  let previousPlacement: string | null = null;
  for (const task of replica.tasks) {
    const placement = `${task.plannedDate}|${task.backlogWeekStart}`;
    if (placement === previousPlacement) continue;
    previousPlacement = placement;
    names.add(taskGroup(task));
  }
  const groups: PlannerTaskGroups = {};
  for (const name of names) {
    groups[name] = plannerGroupFromReplica(replica.group(placementForGroup(name)), name);
  }
  return groups;
}

export function mergePlannerRange(
  state: PlannerMutationState,
  tasks: PlannerTask[],
  dates: string[]
): PlannerMutationState {
  const replacedGroups = new Set([BRAINDUMP_GROUP, ...dates]);
  for (const date of dates) replacedGroups.add(weeklyBacklogGroup(date));
  const outsideRange = flattenTaskGroups(state.authoritative).filter(
    (task) => task.listId != null && !replacedGroups.has(taskGroup(task))
  );
  const allDates = Array.from(
    new Set([
      ...Object.keys(state.authoritative).filter(
        (group) => group !== BRAINDUMP_GROUP && !isWeeklyBacklogGroup(group)
      ),
      ...dates
    ])
  );

  return {
    ...state,
    authoritative: groupTasks(
      Array.from(new Map([...outsideRange, ...tasks].map((task) => [task.id, task])).values()),
      allDates
    )
  };
}

export function appendPlannerRangePage(
  state: PlannerMutationState,
  tasks: PlannerTask[],
  dates: string[]
): PlannerMutationState {
  const allDates = Array.from(
    new Set([
      ...Object.keys(state.authoritative).filter(
        (group) => group !== BRAINDUMP_GROUP && !isWeeklyBacklogGroup(group)
      ),
      ...dates
    ])
  );
  const mergedTasks = new Map(
    flattenTaskGroups(state.authoritative).map((task) => [task.id, task])
  );
  for (const task of tasks) mergedTasks.set(task.id, task);
  return {
    ...state,
    authoritative: groupTasks([...mergedTasks.values()], allDates)
  };
}

export function mergePlannerDestinationRange(
  state: PlannerMutationState,
  tasks: PlannerTask[],
  destinationGroups: string[]
): PlannerMutationState {
  const planningDates = destinationGroups.filter(
    (group) => group !== BRAINDUMP_GROUP && !isWeeklyBacklogGroup(group)
  );
  const refreshed = groupTasks(tasks, planningDates);
  const authoritative = { ...state.authoritative };
  for (const group of destinationGroups) {
    authoritative[group] = refreshed[group] ?? [];
  }
  return {
    ...state,
    authoritative
  };
}

/**
 * Values a command reported for a task, without a version older than the one held. A lower
 * version comes from a response that arrived after a later pull or command, and a task's
 * version never moves back: commands that pin it would then act on stale content.
 */
function withoutOlderVersion<Values extends { version?: number | undefined }>(
  heldVersion: number | undefined,
  values: Values
): Values {
  return heldVersion !== undefined && values.version !== undefined && heldVersion > values.version
    ? { ...values, version: heldVersion }
    : values;
}

/** A task with metadata a command reported merged in; its version never moves back. */
export function mergeReportedTaskValues<Task extends { version?: number | undefined }>(
  task: Task,
  values: Partial<Task>
): Task {
  return { ...task, ...withoutOlderVersion(task.version, values) };
}

export function mergePlannerTaskMetadata(
  state: PlannerMutationState,
  taskId: string,
  values: Partial<
    Pick<
      PlannerTask,
      | "version"
      | "checklistProgress"
      | "labels"
      | "labelIds"
      | "recurrenceStatus"
      | "recurrenceFutureDates"
      | "recurrencePreviewTemplate"
      | "reminder"
      | "attachmentPreview"
      | "status"
      | "statusOptions"
      | "workSessions"
    >
  >
): PlannerMutationState {
  const held = Object.values(state.authoritative)
    .flat()
    .find((task) => task.id === taskId);
  return {
    ...state,
    authoritative: updateTask(
      state.authoritative,
      taskId,
      withoutOlderVersion(held?.version, values)
    )
  };
}

export function plannerTaskKey(taskId: string): string {
  return `task:${taskId}`;
}

export function plannerListKey(
  plannedDate: string | null,
  backlogWeekStart: string | null = null
): string {
  return `list:${groupForPlacement(plannedDate, backlogWeekStart)}`;
}

export function plannerOrganizationKey(): string {
  return "organization:braindump";
}

export function resolvePlannerTaskId(
  taskId: string,
  resolvedTaskIds: ReadonlyMap<string, string>
): string {
  let resolved = taskId;
  const visited = new Set<string>();

  while (resolvedTaskIds.has(resolved) && !visited.has(resolved)) {
    visited.add(resolved);
    resolved = resolvedTaskIds.get(resolved)!;
  }

  return resolved;
}

export function resolvePlannerTaskReference(
  groups: PlannerTaskGroups,
  task: PlannerTask,
  resolvedTaskIds: ReadonlyMap<string, string>
): PlannerTask {
  const resolvedId = resolvePlannerTaskId(task.id, resolvedTaskIds);
  const currentTask =
    flattenTaskGroups(groups).find((candidate) => candidate.id === resolvedId) ??
    flattenTaskGroups(groups).find((candidate) => candidate.id === task.id) ??
    task;

  return currentTask.id === resolvedId ? currentTask : { ...currentTask, id: resolvedId };
}

export function preparePlannerTaskFromReplicaSnapshot(
  task: PlannerTask,
  snapshot: {
    tasks: readonly PlannerTask[];
    pendingCreates: readonly { taskId: string }[];
  },
  missingMessage = "This task could not be prepared for the property change."
): PlannerTask {
  if (snapshot.pendingCreates.some(({ taskId }) => taskId === task.id)) {
    throw new Error(PLANNER_TASK_STILL_SAVING_MESSAGE);
  }
  const syncedTask = snapshot.tasks.find(({ id }) => id === task.id);
  if (!syncedTask) {
    throw new Error(missingMessage);
  }
  return mergePlannerReplicaSnapshotTask(syncedTask, task);
}

export function mergePlannerReplicaSnapshotTask(
  replicaTask: PlannerTask,
  currentTask?: PlannerTask
): PlannerTask {
  if (!currentTask) return replicaTask;

  const replicaVersion = replicaTask.version ?? 0;
  const currentVersion = currentTask.version ?? 0;
  if (replicaVersion >= currentVersion) return replicaTask;

  return {
    ...replicaTask,
    version: currentTask.version,
    listId: currentTask.listId,
    organizationSortKey: currentTask.organizationSortKey,
    dueDate: currentTask.dueDate,
    dueTime: currentTask.dueTime,
    checklistProgress: currentTask.checklistProgress,
    labels: currentTask.labels,
    labelIds: currentTask.labelIds,
    recurrenceStatus: currentTask.recurrenceStatus,
    recurrenceFutureDates: currentTask.recurrenceFutureDates,
    recurrencePreviewTemplate: currentTask.recurrencePreviewTemplate,
    reminder: currentTask.reminder
  };
}

export type PlannerMutationQueue = {
  <T>(keys: string[], operation: () => Promise<T>): Promise<T>;
  /**
   * Resolve once every operation already queued under `keys` has settled, without adding an
   * entry to the queue. A canonical (online) call uses this to observe the local commands that
   * precede it while leaving later local commands free to run during its network work.
   */
  whenSettled(keys: string[]): Promise<void>;
};

export function createPlannerMutationQueue(): PlannerMutationQueue {
  const tails = new Map<string, Promise<unknown>>();

  function enqueue<T>(keys: string[], operation: () => Promise<T>): Promise<T> {
    const uniqueKeys = Array.from(new Set(keys));
    const blockers = Array.from(
      new Set(uniqueKeys.flatMap((key) => (tails.get(key) ? [tails.get(key)!] : [])))
    );
    const queued = Promise.allSettled(blockers).then(operation);

    for (const key of uniqueKeys) tails.set(key, queued);
    const cleanup = () => {
      for (const key of uniqueKeys) {
        if (tails.get(key) === queued) tails.delete(key);
      }
    };
    void queued.then(cleanup, cleanup);

    return queued;
  }

  async function whenSettled(keys: string[]): Promise<void> {
    const blockers = Array.from(
      new Set(Array.from(new Set(keys)).flatMap((key) => (tails.get(key) ? [tails.get(key)!] : [])))
    );
    await Promise.allSettled(blockers);
  }

  return Object.assign(enqueue, { whenSettled });
}

/**
 * Why a task is being prepared for a canonical (online) call: `read` loads server-backed panel
 * data and needs only a server-acknowledged task; `write` changes a server-backed property and
 * first synchronizes the replica.
 */
export type TaskPreparationIntent = "read" | "write";

export const PLANNER_TASK_STILL_SAVING_MESSAGE =
  "This task is still being saved. Try again when synchronization finishes.";
export const PLANNER_TASK_CREATE_NEEDS_ATTENTION_MESSAGE =
  "This task could not be saved yet. Review it in the sync queue, then try again.";

type PlannerReplicaCreateAcknowledgementSnapshot = {
  tasks: readonly PlannerTask[];
  pendingCreates: readonly { taskId: string; status?: string }[];
  conflicts?: readonly { taskId: string; status?: string; mutation?: { kind?: string } }[];
};

export type PlannerReplicaCreateAcknowledgementSource<
  Snapshot extends PlannerReplicaCreateAcknowledgementSnapshot
> = {
  sync(): Promise<Snapshot>;
  /**
   * Says whether the server was reached. When present it is used instead of `sync()`, so a sync
   * deferred by backoff or a server `Retry-After` is waited out rather than treated as done.
   */
  attemptSync?(): Promise<{ status: string; snapshot: Snapshot; retryInMs?: number }>;
  getSnapshot(): Snapshot;
  subscribe(listener: () => void): () => void;
};

export type PlannerReplicaCreateAcknowledgementOptions = {
  /**
   * Delays between follow-up synchronization attempts while the create is still queued. Their
   * total is the time budget: a server-backed property change waits no longer than that before
   * it reports the task as still saving, including while a sync is deferred.
   */
  retryDelaysMs?: readonly number[];
  online?: () => boolean;
};

const CREATE_ACKNOWLEDGEMENT_RETRY_DELAYS_MS = [250, 750, 1500, 3000, 5000] as const;

function createIsPending(snapshot: PlannerReplicaCreateAcknowledgementSnapshot, taskId: string) {
  return snapshot.pendingCreates.find((create) => create.taskId === taskId) ?? null;
}

function createNeedsAttention(
  snapshot: PlannerReplicaCreateAcknowledgementSnapshot,
  taskId: string
): boolean {
  if (createIsPending(snapshot, taskId)?.status === "needs_attention") return true;
  return Boolean(
    snapshot.conflicts?.some(
      (conflict) =>
        conflict.taskId === taskId &&
        conflict.status !== "paused" &&
        conflict.mutation?.kind === "create"
    )
  );
}

/**
 * Wait until the server acknowledges a task created through the replica, so a server-backed
 * property (status, checklist, reminder, recurrence, List labels, attachments) can be applied to
 * it instead of failing with "still being saved".
 *
 * `replica.sync()` joins any synchronization already in flight, and that one may have started
 * before the create entered the outbox. A still-pending create therefore triggers fresh
 * synchronization attempts, bounded by `retryDelaysMs`, and resolves early when another tab's
 * synchronization acknowledges it. A create that needs attention, or one still queued while
 * offline, fails immediately with the existing message.
 */
export async function waitForPlannerReplicaCreateAcknowledgement<
  Snapshot extends PlannerReplicaCreateAcknowledgementSnapshot
>(
  replica: PlannerReplicaCreateAcknowledgementSource<Snapshot>,
  taskId: string,
  options: PlannerReplicaCreateAcknowledgementOptions = {}
): Promise<Snapshot> {
  const online =
    options.online ?? (() => typeof navigator === "undefined" || navigator.onLine !== false);
  const retryDelays = options.retryDelaysMs ?? CREATE_ACKNOWLEDGEMENT_RETRY_DELAYS_MS;
  const budgetMs = retryDelays.reduce((total, delay) => total + delay, 0);
  const syncOnce = async (): Promise<{
    status: string;
    snapshot: Snapshot;
    retryInMs?: number;
  }> => {
    try {
      if (replica.attemptSync) return await replica.attemptSync();
      return { status: "synced", snapshot: await replica.sync() };
    } catch {
      // The replica publishes its durable error state; the bounded wait decides the outcome.
      return { status: "failed", snapshot: replica.getSnapshot() };
    }
  };

  let result = await syncOnce();
  let waitedMs = 0;
  for (let attempt = 0; ; attempt += 1) {
    const snapshot = result.snapshot;
    if (!createIsPending(snapshot, taskId)) return snapshot;
    if (createNeedsAttention(snapshot, taskId)) {
      throw new Error(PLANNER_TASK_CREATE_NEEDS_ATTENTION_MESSAGE);
    }
    const retryDelay = retryDelays[attempt];
    if (
      retryDelay === undefined ||
      result.status === "offline" ||
      result.status === "unavailable" ||
      !online()
    ) {
      throw new Error(PLANNER_TASK_STILL_SAVING_MESSAGE);
    }
    // A deferred sync cannot reach the server before its window ends; wait for that instead of
    // treating the deferred attempt as done, but never beyond the overall budget.
    const delay =
      result.status === "deferred" ? Math.max(retryDelay, result.retryInMs ?? 0) : retryDelay;
    if (waitedMs + delay > budgetMs) throw new Error(PLANNER_TASK_STILL_SAVING_MESSAGE);
    waitedMs += delay;

    await new Promise<void>((resolve) => {
      let unsubscribe = () => {};
      const timeoutId = setTimeout(() => {
        unsubscribe();
        resolve();
      }, delay);
      const resolveWhenAcknowledged = () => {
        if (createIsPending(replica.getSnapshot(), taskId)) return;
        clearTimeout(timeoutId);
        unsubscribe();
        resolve();
      };
      unsubscribe = replica.subscribe(resolveWhenAcknowledged);
      // An acknowledgement published before the listener subscribed is not missed.
      resolveWhenAcknowledged();
    });
    const latest = replica.getSnapshot();
    result = createIsPending(latest, taskId)
      ? await syncOnce()
      : { status: "synced", snapshot: latest };
  }
}
