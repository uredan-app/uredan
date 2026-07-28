"use client";

import {
  BRAINDUMP_GROUP,
  flattenTaskGroups,
  getPlannerDayLabel,
  getPlannerWeekDates,
  getPlannerWeekLabel,
  getPlannerWeekStart,
  isWeeklyBacklogGroup,
  placementForGroup,
  taskGroup,
  weeklyBacklogGroup,
  type PlannerTask
} from "@/lib/planner";
import {
  beginPlannerMutation,
  confirmPlannerMutation,
  createPlannerMutationQueue,
  createPlannerMutationState,
  failPlannerMutation,
  materializePlannerMutations,
  mergePlannerRange,
  plannerListKey,
  plannerTaskKey,
  resolvePlannerTaskId,
  resolvePlannerTaskReference,
  type PlannerMutationState,
  type PlannerOptimisticChange,
  type PlannerReorderList,
  type PlannerTaskGroups
} from "@/lib/planner-mutations";
import { millisecondsUntilNextDateInTimeZone } from "@/lib/zoned-date";
import { move } from "@dnd-kit/helpers";
import {
  DragDropProvider,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  useDroppable
} from "@dnd-kit/react";
import { useSortable } from "@dnd-kit/react/sortable";
import { KeyboardSensor, PointerActivationConstraints, PointerSensor } from "@dnd-kit/dom";
import { Logo } from "@nunc/brand";
import {
  BraindumpPanel,
  Button,
  calculateRemainingMinutes,
  DayColumn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  TaskCard,
  TaskDayPicker,
  TrialBanner,
  cn,
  type PricingPlanKey,
  type TaskDayOption
} from "@nunc/ui";
import { addDays, format, parseISO } from "date-fns";
import {
  CalendarDaysIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleUserRoundIcon,
  CreditCardIcon,
  InboxIcon,
  LogOutIcon,
  PlusIcon,
  SettingsIcon,
  SparklesIcon
} from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { PricingDialog } from "./pricing-dialog";
import type { CreateTaskInput, PlannerClientProps, UpdateTaskInput } from "./planner-types";
import { TaskDeleteDialog } from "./task-delete-dialog";
import { TaskInspector } from "./task-inspector";

type TaskGroups = PlannerTaskGroups;
type MobileView = "planner" | "braindump";

type MoveUndo = {
  task: PlannerTask;
  group: string;
  index: number;
};

const LOCAL_STORAGE_VERSION = 1;

function formatAccessibleDate(date: string): string {
  return format(parseISO(date), "EEEE, MMMM d, yyyy");
}

function initials(name: string | null | undefined, email: string): string {
  const source = name?.trim() || email.split("@")[0] || "N";
  return source
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

function taskGroupLabel(group: string): string {
  if (group === BRAINDUMP_GROUP) return "Braindump";
  if (isWeeklyBacklogGroup(group)) {
    const { backlogWeekStart } = placementForGroup(group);
    return `Backlog for the week of ${format(parseISO(backlogWeekStart!), "MMMM d")}`;
  }
  return format(parseISO(group), "EEEE, MMMM d, yyyy");
}

function createTaskDayOptions(dates: string[], today: string): TaskDayOption[] {
  const tomorrow = format(addDays(parseISO(today), 1), "yyyy-MM-dd");
  const nextWeek = format(addDays(parseISO(today), 7), "yyyy-MM-dd");
  const weekStart = getPlannerWeekStart(dates[0] ?? today);
  const currentWeekStart = getPlannerWeekStart(today);

  return [
    { value: today, label: "Today" },
    { value: tomorrow, label: "Tomorrow" },
    { value: nextWeek, label: "In one week" },
    {
      value: weeklyBacklogGroup(weekStart),
      label:
        weekStart === currentWeekStart
          ? "This week’s backlog"
          : `${format(parseISO(weekStart), "MMM d")} backlog`
    },
    {
      value: null,
      label: "Braindump"
    }
  ];
}

function createTaskId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function findTask(groups: TaskGroups, taskId: string): PlannerTask | undefined {
  return Object.values(groups)
    .flat()
    .find((task) => task.id === taskId);
}

function addEmptyDateGroups(groups: TaskGroups, dates: string[]): TaskGroups {
  const next = { ...groups };
  if (!next[BRAINDUMP_GROUP]) next[BRAINDUMP_GROUP] = [];
  for (const weekStart of new Set(dates.map(getPlannerWeekStart))) {
    const backlogGroup = weeklyBacklogGroup(weekStart);
    if (!next[backlogGroup]) next[backlogGroup] = [];
  }
  for (const date of dates) {
    if (!next[date]) next[date] = [];
  }
  return next;
}

function addDates(current: ReadonlySet<string>, dates: string[]): ReadonlySet<string> {
  const next = new Set(current);
  let changed = false;
  for (const date of dates) {
    if (next.has(date)) continue;
    next.add(date);
    changed = true;
  }
  return changed ? next : current;
}

function removeDates(current: ReadonlySet<string>, dates: string[]): ReadonlySet<string> {
  const next = new Set(current);
  let changed = false;
  for (const date of dates) {
    changed = next.delete(date) || changed;
  }
  return changed ? next : current;
}

function toReorderLists(groups: TaskGroups, groupNames: string[]): PlannerReorderList[] {
  return Array.from(new Set(groupNames)).map((group) => {
    const placement = placementForGroup(group);
    return {
      ...placement,
      taskIds: (groups[group] ?? []).map((task) => task.id)
    };
  });
}

function normalizeMovedGroups(groups: TaskGroups): TaskGroups {
  return Object.fromEntries(
    Object.entries(groups).map(([group, tasks]) => [
      group,
      tasks.map((task, index) => ({
        ...task,
        ...placementForGroup(group),
        sortKey: (index + 1) * 1024
      }))
    ])
  );
}

function placeTaskInGroup(
  groups: TaskGroups,
  task: PlannerTask,
  destinationGroup: string,
  requestedIndex?: number
): TaskGroups {
  const next = Object.fromEntries(
    Object.entries(groups).map(([group, tasks]) => [
      group,
      tasks.filter((candidate) => candidate.id !== task.id)
    ])
  ) as TaskGroups;
  const destinationTasks = [...(next[destinationGroup] ?? [])];
  const insertionIndex =
    requestedIndex === undefined
      ? destinationTasks.length
      : Math.max(0, Math.min(requestedIndex, destinationTasks.length));

  destinationTasks.splice(insertionIndex, 0, {
    ...task,
    ...placementForGroup(destinationGroup)
  });
  next[destinationGroup] = destinationTasks;
  return normalizeMovedGroups(next);
}

function toOptimisticTaskUpdate(values: UpdateTaskInput): Partial<PlannerTask> {
  const update: Partial<PlannerTask> = {};

  if (values.title !== undefined) update.title = values.title;
  if (values.priority !== undefined) update.priority = values.priority;
  if (values.plannedDate !== undefined) update.plannedDate = values.plannedDate;
  if (values.backlogWeekStart !== undefined) {
    update.backlogWeekStart = values.backlogWeekStart;
  }
  if (values.completed !== undefined) update.completed = values.completed;
  if ("notes" in values) update.notes = values.notes ?? undefined;
  if ("plannedMinutes" in values) {
    update.plannedMinutes = values.plannedMinutes ?? undefined;
  }

  return update;
}

function isStoredTask(value: unknown): value is PlannerTask {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<PlannerTask>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.title === "string" &&
    typeof candidate.completed === "boolean" &&
    typeof candidate.rolloverCount === "number" &&
    typeof candidate.sortKey === "number" &&
    (candidate.plannedDate === null || typeof candidate.plannedDate === "string") &&
    (candidate.backlogWeekStart === undefined ||
      candidate.backlogWeekStart === null ||
      typeof candidate.backlogWeekStart === "string") &&
    ["none", "low", "medium", "high"].includes(candidate.priority ?? "")
  );
}

async function readJson<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok) {
    throw new Error(body?.error || "The request could not be completed.");
  }
  if (!body) throw new Error("The server returned an empty response.");
  return body;
}

async function postTask(input: CreateTaskInput): Promise<PlannerTask> {
  const response = await fetch("/api/tasks", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input)
  });
  const body = await readJson<{ task: PlannerTask }>(response);
  return body.task;
}

async function patchTask(taskId: string, body: Record<string, unknown>): Promise<PlannerTask> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const payload = await readJson<{ task: PlannerTask }>(response);
  return payload.task;
}

async function deleteTaskRequest(taskId: string): Promise<void> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}`, {
    method: "DELETE"
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || "The task could not be deleted.");
  }
}

async function reorderTaskLists(lists: PlannerReorderList[]): Promise<PlannerTask[]> {
  const response = await fetch("/api/tasks/reorder", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lists })
  });
  const payload = await readJson<{ tasks: PlannerTask[] }>(response);
  return payload.tasks;
}

type DropZoneProps = {
  id: string;
  label: string;
  className?: string;
  disabled?: boolean;
  busy?: boolean;
  children: ReactNode;
};

function DropZone({
  id,
  label,
  className,
  disabled = false,
  busy = false,
  children
}: DropZoneProps) {
  const { ref, isDropTarget } = useDroppable({
    id,
    type: "task-group",
    accept: "task",
    disabled,
    data: { label }
  });

  return (
    <div
      ref={ref}
      data-task-group={id}
      data-drop-target={isDropTarget || undefined}
      aria-busy={busy || undefined}
      className={cn(
        "rounded-xl outline-none transition-[background-color,box-shadow] data-[drop-target]:bg-stone-100 data-[drop-target]:shadow-[0_0_0_2px_var(--ring)] motion-reduce:transition-none",
        className
      )}
    >
      {children}
    </div>
  );
}

type SortableTaskProps = {
  task: PlannerTask;
  index: number;
  group: string;
  readOnly: boolean;
  selected: boolean;
  placementPending: boolean;
  dayOptions: TaskDayOption[];
  instructionsId: string;
  onToggle: (task: PlannerTask) => void;
  onEdit: (task: PlannerTask) => void;
  onMove: (task: PlannerTask, destination: string | null) => void | Promise<void>;
};

function SortableTask({
  task,
  index,
  group,
  readOnly,
  selected,
  placementPending,
  dayOptions,
  instructionsId,
  onToggle,
  onEdit,
  onMove
}: SortableTaskProps) {
  const { ref, handleRef, isDragging, isDropping } = useSortable({
    id: task.id,
    index,
    group,
    type: "task",
    accept: "task",
    disabled: readOnly || selected || placementPending,
    data: { title: task.title, group }
  });

  return (
    <div
      ref={ref}
      data-task-id={task.id}
      className={cn(
        "transition-opacity motion-reduce:transition-none",
        isDragging && "opacity-35",
        isDropping && "opacity-70"
      )}
    >
      <TaskCard
        task={task}
        readOnly={readOnly}
        selected={selected}
        onToggle={() => onToggle(task)}
        onEdit={() => onEdit(task)}
        planningControl={
          <TaskDayPicker
            value={group === BRAINDUMP_GROUP ? null : group}
            options={dayOptions}
            trigger="icon"
            triggerLabel={`Change date for ${task.title}`}
            disabled={readOnly || selected || placementPending}
            onSelect={(destination) => onMove(task, destination)}
          />
        }
        dragHandleRef={handleRef}
        dragHandleProps={{
          disabled: readOnly || selected || placementPending,
          "aria-describedby": instructionsId,
          "aria-label": `Move ${task.title}. Current list: ${taskGroupLabel(group)}`
        }}
      />
    </div>
  );
}

export function PlannerClient({
  initialTasks,
  initialStartDate,
  initialToday,
  entitlement,
  user,
  mode = "mock",
  billingMode = "mock",
  mutations,
  persistenceKey
}: PlannerClientProps) {
  const router = useRouter();
  const initialWeekStart = useMemo(() => getPlannerWeekStart(initialStartDate), [initialStartDate]);
  const initialDates = useMemo(() => getPlannerWeekDates(initialStartDate), [initialStartDate]);
  const [startDate, setStartDate] = useState(initialWeekStart);
  const [selectedDate, setSelectedDate] = useState(() =>
    initialDates.includes(initialToday) ? initialToday : initialWeekStart
  );
  const [showWeeklyBacklog, setShowWeeklyBacklog] = useState(false);
  const dates = useMemo(() => getPlannerWeekDates(startDate), [startDate]);
  const backlogGroup = weeklyBacklogGroup(startDate);
  const dateKey = dates.join(",");
  const dateLabels = useMemo(
    () => Object.fromEntries(dates.map((date) => [date, formatAccessibleDate(date)])),
    [dates]
  );
  const [mutationState, setMutationStateValue] = useState<PlannerMutationState>(() =>
    createPlannerMutationState(initialTasks, initialDates)
  );
  const mutationStateRef = useRef(mutationState);
  const materializedGroups = useMemo(
    () => materializePlannerMutations(mutationState),
    [mutationState]
  );
  const [dragGroups, setDragGroupsValue] = useState<TaskGroups | null>(null);
  const dragGroupsRef = useRef<TaskGroups | null>(null);
  const groups = dragGroups ?? materializedGroups;
  const groupsRef = useRef(groups);
  const dragSnapshotRef = useRef<TaskGroups | null>(null);
  const mutationCounterRef = useRef(0);
  const mutationRevisionRef = useRef(0);
  const rangeRequestRef = useRef(0);
  const loadedDatesRef = useRef(new Set(initialDates));
  const [loadedDates, setLoadedDates] = useState<ReadonlySet<string>>(() => new Set(initialDates));
  const [loadingDates, setLoadingDates] = useState<ReadonlySet<string>>(() => new Set());
  const [failedDates, setFailedDates] = useState<ReadonlySet<string>>(() => new Set());
  const resolvedTaskIdsRef = useRef(new Map<string, string>());
  const [resolvedTaskIds, setResolvedTaskIds] = useState<ReadonlyMap<string, string>>(
    () => new Map()
  );
  const enqueueMutationRef = useRef(createPlannerMutationQueue());
  const [mobileView, setMobileView] = useState<MobileView>("planner");
  const inspectedTaskRef = useRef<PlannerTask | null>(null);
  const [inspectedTask, setInspectedTaskValue] = useState<PlannerTask | null>(null);
  const [deleteTaskCandidate, setDeleteTaskCandidate] = useState<PlannerTask | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [isNarrowViewport, setIsNarrowViewport] = useState(false);
  const [deletingTask, setDeletingTask] = useState(false);
  const [moveUndo, setMoveUndo] = useState<MoveUndo | null>(null);
  const [undoingMove, setUndoingMove] = useState(false);
  const placementPendingRef = useRef(false);
  const [placementPending, setPlacementPending] = useState(false);
  const [pricingOpen, setPricingOpen] = useState(false);
  const [loadingPlan, setLoadingPlan] = useState<PricingPlanKey | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragAnnouncement, setDragAnnouncement] = useState("");
  const [actionAnnouncement, setActionAnnouncement] = useState("");
  const [storageReady, setStorageReady] = useState(mode !== "mock");

  const today = initialToday;
  const readOnly = !entitlement.canWrite;
  const selectedDateLoaded = mode !== "live" || loadedDates.has(selectedDate);
  const backlogLoaded = mode !== "live" || loadedDates.has(startDate);
  const selectedPlannerGroup = showWeeklyBacklog ? backlogGroup : selectedDate;
  const selectedPlannerGroupLoaded = showWeeklyBacklog ? backlogLoaded : selectedDateLoaded;
  const instructionsId = "nunc-planner-drag-instructions";
  const localStorageKey = `nunc:planner:v${LOCAL_STORAGE_VERSION}:${
    persistenceKey ?? user.id ?? user.email
  }`;
  const usesLocalPersistence = mode === "mock" && !mutations;
  const taskDayOptions = useMemo(() => createTaskDayOptions(dates, today), [dates, today]);
  const activeInspectedTask = useMemo(
    () =>
      inspectedTask ? resolvePlannerTaskReference(groups, inspectedTask, resolvedTaskIds) : null,
    [groups, inspectedTask, resolvedTaskIds]
  );

  function setInspectedTask(task: PlannerTask | null) {
    inspectedTaskRef.current = task;
    setInspectedTaskValue(task);
  }

  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const update = () => setIsNarrowViewport(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    let timeoutId = 0;

    const scheduleRefresh = () => {
      const delay = millisecondsUntilNextDateInTimeZone(new Date(), user.timeZone);
      timeoutId = window.setTimeout(() => {
        router.refresh();
        scheduleRefresh();
      }, delay + 100);
    };

    scheduleRefresh();
    return () => window.clearTimeout(timeoutId);
  }, [router, user.timeZone]);

  const setMutationState = useCallback(
    (next: PlannerMutationState | ((current: PlannerMutationState) => PlannerMutationState)) => {
      const resolved = typeof next === "function" ? next(mutationStateRef.current) : next;
      mutationStateRef.current = resolved;
      if (!dragGroupsRef.current) {
        groupsRef.current = materializePlannerMutations(resolved);
      }
      setMutationStateValue(resolved);
    },
    []
  );

  const setDragGroups = useCallback(
    (next: TaskGroups | null | ((current: TaskGroups) => TaskGroups)) => {
      const current = dragGroupsRef.current ?? groupsRef.current;
      const resolved = typeof next === "function" ? next(current) : next;
      dragGroupsRef.current = resolved;
      groupsRef.current = resolved ?? materializePlannerMutations(mutationStateRef.current);
      setDragGroupsValue(resolved);
    },
    []
  );

  const beginMutation = useCallback(
    (change: PlannerOptimisticChange, keys: string[]): number => {
      const id = ++mutationCounterRef.current;
      mutationRevisionRef.current += 1;
      setMutationState((current) =>
        beginPlannerMutation(current, { id, keys: Array.from(new Set(keys)), change })
      );
      return id;
    },
    [setMutationState]
  );

  const confirmMutation = useCallback(
    (id: number, tasks: PlannerTask[] = []) => {
      mutationRevisionRef.current += 1;
      setMutationState((current) => confirmPlannerMutation(current, id, tasks));
    },
    [setMutationState]
  );

  const failMutation = useCallback(
    (id: number) => {
      mutationRevisionRef.current += 1;
      setMutationState((current) => failPlannerMutation(current, id));
    },
    [setMutationState]
  );

  const resolveTaskId = useCallback(
    (taskId: string): string => resolvePlannerTaskId(taskId, resolvedTaskIdsRef.current),
    []
  );

  const markDatesLoading = useCallback((nextDates: string[]) => {
    setLoadingDates((current) => addDates(current, nextDates));
    setFailedDates((current) => removeDates(current, nextDates));
  }, []);

  const markDatesLoaded = useCallback((nextDates: string[]) => {
    for (const date of nextDates) loadedDatesRef.current.add(date);
    setLoadedDates((current) => addDates(current, nextDates));
    setLoadingDates((current) => removeDates(current, nextDates));
    setFailedDates((current) => removeDates(current, nextDates));
  }, []);

  const markDatesFailed = useCallback((nextDates: string[]) => {
    const unloadedDates = nextDates.filter((date) => !loadedDatesRef.current.has(date));
    setLoadingDates((current) => removeDates(current, nextDates));
    setFailedDates((current) => addDates(current, unloadedDates));
  }, []);

  useEffect(() => {
    setMutationState((current) => ({
      ...current,
      authoritative: addEmptyDateGroups(current.authoritative, dates)
    }));
  }, [dateKey, dates, setMutationState]);

  useEffect(() => {
    if (!usesLocalPersistence) return;

    let cancelled = false;
    let restoredGroups: TaskGroups | null = null;
    let restoreFailed = false;

    try {
      const stored = window.localStorage.getItem(localStorageKey);
      if (stored) {
        const parsed: unknown = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.every(isStoredTask)) {
          restoredGroups = createPlannerMutationState(
            parsed.map((task) => ({
              ...task,
              backlogWeekStart: task.backlogWeekStart ?? null
            })),
            dates
          ).authoritative;
        }
      }
    } catch {
      restoreFailed = true;
    }

    queueMicrotask(() => {
      if (cancelled) return;
      if (restoredGroups) {
        setMutationState({ authoritative: restoredGroups, pending: [] });
      }
      if (restoreFailed) setNotice("Local preview tasks could not be restored.");
      setStorageReady(true);
    });

    return () => {
      cancelled = true;
    };
  }, [dates, localStorageKey, setMutationState, usesLocalPersistence]);

  useEffect(() => {
    if (!storageReady || !usesLocalPersistence) return;
    let saveFailed = false;
    try {
      window.localStorage.setItem(
        localStorageKey,
        JSON.stringify(flattenTaskGroups(materializedGroups))
      );
    } catch {
      saveFailed = true;
    }
    if (saveFailed) {
      queueMicrotask(() => setNotice("Local preview changes could not be saved."));
    }
  }, [localStorageKey, materializedGroups, storageReady, usesLocalPersistence]);

  useEffect(() => {
    if (mode !== "live") return;

    const unloadedDates = dates.filter((date) => !loadedDatesRef.current.has(date));
    if (startDate === initialWeekStart && unloadedDates.length === 0) return;

    const abortController = new AbortController();
    const requestId = ++rangeRequestRef.current;
    const query = new URLSearchParams({ startDate, days: "7" });
    markDatesLoading(unloadedDates);

    void (async () => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const mutationRevision = mutationRevisionRef.current;
        const { tasks } = await readJson<{ tasks: PlannerTask[] }>(
          await fetch(`/api/tasks?${query}`, { signal: abortController.signal })
        );
        if (requestId !== rangeRequestRef.current) return;
        if (mutationRevision !== mutationRevisionRef.current) continue;

        setMutationState((current) => mergePlannerRange(current, tasks, dates));
        markDatesLoaded(dates);
        setNotice(null);
        return;
      }

      throw new Error("The planner changed while the week was loading.");
    })().catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "AbortError") return;
      if (requestId !== rangeRequestRef.current) return;
      markDatesFailed(unloadedDates);
      setNotice("This week could not be loaded. Your current tasks are still visible.");
    });

    return () => abortController.abort();
  }, [
    dateKey,
    dates,
    initialWeekStart,
    markDatesFailed,
    markDatesLoaded,
    markDatesLoading,
    mode,
    setMutationState,
    startDate
  ]);

  function ensureWritable(): boolean {
    if (!readOnly) return true;
    setNotice("Your planner is read-only. Choose a plan to make changes.");
    setPricingOpen(true);
    return false;
  }

  function acquirePlacementLock(): boolean {
    if (placementPendingRef.current) return false;
    placementPendingRef.current = true;
    setPlacementPending(true);
    return true;
  }

  function releasePlacementLock() {
    placementPendingRef.current = false;
    setPlacementPending(false);
  }

  function focusTaskComposer(destination: string | null) {
    if (!ensureWritable()) return;
    const destinationGroup = destination ?? BRAINDUMP_GROUP;
    const placement = placementForGroup(destinationGroup);
    const placementDate = placement.plannedDate ?? placement.backlogWeekStart;
    if (mode === "live" && placementDate && !loadedDatesRef.current.has(placementDate)) {
      setNotice("That date is still loading. Wait for its tasks before adding another.");
      return;
    }
    setInspectedTask(null);
    if (placement.plannedDate) {
      setSelectedDate(placement.plannedDate);
      setShowWeeklyBacklog(false);
      setMobileView("planner");
    } else if (placement.backlogWeekStart) {
      setStartDate(placement.backlogWeekStart);
      setShowWeeklyBacklog(true);
      setMobileView("planner");
    } else {
      setMobileView("braindump");
    }

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLInputElement>(
            `[data-task-composer="${destinationGroup}"] input:not([disabled])`
          )
          ?.focus();
      });
    });
  }

  function openInspectTask(task: PlannerTask) {
    setInspectedTask(task);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        document.querySelector<HTMLButtonElement>("[data-task-inspector-close]")?.focus();
      });
    });
  }

  function closeInspector() {
    const taskId = activeInspectedTask?.id ?? inspectedTask?.id;
    const fallbackGroup = inspectedTask ? taskGroup(inspectedTask) : BRAINDUMP_GROUP;
    setInspectedTask(null);
    focusTask(taskId, fallbackGroup);
  }

  function requestDeleteTask(task: PlannerTask) {
    if (!ensureWritable()) return;
    setDeleteTaskCandidate(task);
    setDeleteDialogOpen(true);
  }

  function taskQueueKey(taskId: string): string {
    const alias =
      Array.from(resolvedTaskIdsRef.current.entries()).find(
        ([, savedId]) => savedId === taskId
      )?.[0] ?? taskId;
    return plannerTaskKey(alias);
  }

  function currentTask(task: PlannerTask): PlannerTask {
    return resolvePlannerTaskReference(groupsRef.current, task, resolvedTaskIdsRef.current);
  }

  function focusTask(taskId: string | undefined, fallbackGroup?: string) {
    if (!taskId) {
      if (fallbackGroup) focusGroupFallback(fallbackGroup);
      return;
    }
    const currentTaskId = resolveTaskId(taskId);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const taskControl = document.querySelector<HTMLElement>(
          `[data-task-id="${currentTaskId}"] button:not([disabled])`
        );
        if (taskControl?.getClientRects().length) {
          taskControl.focus();
          return;
        }
        if (fallbackGroup) focusGroupFallback(fallbackGroup);
      });
    });
  }

  function focusGroupFallback(group: string) {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const candidates = [
          document.querySelector<HTMLElement>(
            `[data-task-group="${group}"] input:not([disabled]), [data-task-group="${group}"] button:not([disabled])`
          ),
          document.querySelector<HTMLElement>(
            `[data-task-composer="${selectedDate}"] input:not([disabled])`
          ),
          document.querySelector<HTMLElement>("[data-planner-range-control]")
        ];
        candidates.find((candidate) => candidate?.getClientRects().length)?.focus();
      });
    });
  }

  async function createTask(
    input: CreateTaskInput,
    options: { openDetails?: boolean } = {}
  ): Promise<void> {
    if (!ensureWritable()) return;

    const group =
      input.plannedDate ??
      (input.backlogWeekStart ? weeklyBacklogGroup(input.backlogWeekStart) : BRAINDUMP_GROUP);
    const destination = groupsRef.current[group] ?? [];
    const optimisticTask: PlannerTask = {
      id: createTaskId(),
      title: input.title,
      notes: input.notes,
      plannedMinutes: input.plannedMinutes,
      priority: input.priority,
      plannedDate: input.plannedDate,
      backlogWeekStart: input.backlogWeekStart,
      completed: false,
      rolloverCount: 0,
      sortKey: (destination.at(-1)?.sortKey ?? 0) + 1024
    };
    const keys = [
      taskQueueKey(optimisticTask.id),
      plannerListKey(input.plannedDate, input.backlogWeekStart)
    ];
    const mutationId = beginMutation({ kind: "create", task: optimisticTask }, keys);

    try {
      const saved = await enqueueMutationRef.current(keys, async () =>
        mutations?.onCreateTask
          ? mutations.onCreateTask(input)
          : mode === "live"
            ? postTask(input)
            : undefined
      );
      if (saved) {
        resolvedTaskIdsRef.current.set(optimisticTask.id, saved.id);
        setResolvedTaskIds(new Map(resolvedTaskIdsRef.current));
      }
      confirmMutation(mutationId, saved ? [saved] : []);
      setNotice(null);
      setActionAnnouncement(`Created ${input.title} in ${taskGroupLabel(group)}.`);
      if (options.openDetails) openInspectTask(saved ?? optimisticTask);
    } catch {
      failMutation(mutationId);
      if (inspectedTaskRef.current?.id === optimisticTask.id) {
        focusTaskComposer(group === BRAINDUMP_GROUP ? null : group);
      }
      setNotice("The task was not created. Other planner changes were kept.");
      throw new Error("Task creation failed");
    }
  }

  async function updateTask(task: PlannerTask, values: UpdateTaskInput): Promise<void> {
    if (!ensureWritable()) return;
    const selectedTask = currentTask(task);
    const taskId = selectedTask.id;
    const keys = [
      taskQueueKey(taskId),
      plannerListKey(selectedTask.plannedDate, selectedTask.backlogWeekStart)
    ];
    const mutationId = beginMutation(
      {
        kind: "update",
        taskId,
        values: toOptimisticTaskUpdate(values)
      },
      keys
    );

    try {
      const saved = await enqueueMutationRef.current(keys, async () => {
        const persistedTaskId = resolveTaskId(taskId);
        return mutations?.onUpdateTask
          ? mutations.onUpdateTask(persistedTaskId, values)
          : mode === "live"
            ? patchTask(persistedTaskId, {
                action: "update",
                values
              })
            : undefined;
      });
      confirmMutation(mutationId, saved ? [saved] : []);
      setNotice(null);
      setActionAnnouncement(`Saved changes to ${values.title ?? selectedTask.title}.`);
    } catch {
      failMutation(mutationId);
      setNotice("The task was not updated. Newer planner changes were kept.");
      throw new Error("Task update failed");
    }
  }

  async function toggleTask(task: PlannerTask) {
    if (!ensureWritable()) return;

    const selectedTask = currentTask(task);
    const completed = !selectedTask.completed;
    const keys = [taskQueueKey(selectedTask.id)];
    const mutationId = beginMutation(
      { kind: "update", taskId: selectedTask.id, values: { completed } },
      keys
    );

    try {
      const saved = await enqueueMutationRef.current(keys, async () => {
        const persistedTaskId = resolveTaskId(selectedTask.id);
        return mutations?.onToggleTask
          ? mutations.onToggleTask(persistedTaskId, completed)
          : mutations?.onUpdateTask
            ? mutations.onUpdateTask(persistedTaskId, { completed })
            : mode === "live"
              ? patchTask(persistedTaskId, {
                  action: "complete",
                  completed
                })
              : undefined;
      });
      confirmMutation(mutationId, saved ? [saved] : []);
      setNotice(null);
      setActionAnnouncement(
        `${selectedTask.title} marked ${completed ? "complete" : "incomplete"}.`
      );
    } catch {
      failMutation(mutationId);
      setNotice("The task was not changed. Newer planner changes were kept.");
    }
  }

  async function persistReorder(
    lists: PlannerReorderList[],
    successMessage: string,
    failureMessage: string,
    options: { optimistic?: boolean; lockHeld?: boolean } = {}
  ): Promise<boolean> {
    const ownsPlacementLock = !options.lockHeld;
    if (ownsPlacementLock && !acquirePlacementLock()) {
      const message = "Another task move is still saving. Try again when it finishes.";
      setNotice(message);
      setActionAnnouncement(message);
      return false;
    }

    try {
      const unavailableDate = lists.find(
        (list) =>
          mode === "live" &&
          (list.plannedDate !== null || list.backlogWeekStart !== null) &&
          !loadedDatesRef.current.has(list.plannedDate ?? list.backlogWeekStart!)
      );
      if (unavailableDate) {
        const message = "That date is still loading. The task has not moved.";
        setNotice(message);
        setActionAnnouncement(message);
        return false;
      }

      const canonicalLists = lists.map((list) => ({
        ...list,
        taskIds: list.taskIds.map(resolveTaskId)
      }));
      const taskIds = canonicalLists.flatMap((list) => list.taskIds);
      const keys = [
        ...canonicalLists.map((list) => plannerListKey(list.plannedDate, list.backlogWeekStart)),
        ...taskIds.map(taskQueueKey)
      ];
      const optimistic = options.optimistic !== false;
      let mutationId = optimistic
        ? beginMutation({ kind: "reorder", lists: canonicalLists }, keys)
        : null;

      try {
        const savedTasks = await enqueueMutationRef.current(keys, async () => {
          const resolvedLists = canonicalLists.map((list) => ({
            ...list,
            taskIds: list.taskIds.map(resolveTaskId)
          }));
          return mutations?.onReorderTasks
            ? mutations.onReorderTasks(resolvedLists)
            : mode === "live"
              ? reorderTaskLists(resolvedLists)
              : undefined;
        });
        mutationId ??= beginMutation({ kind: "reorder", lists: canonicalLists }, keys);
        confirmMutation(mutationId, savedTasks ?? []);
        setNotice(null);
        setActionAnnouncement(successMessage);
        return true;
      } catch {
        if (mutationId !== null) failMutation(mutationId);
        setNotice(failureMessage);
        setActionAnnouncement(failureMessage);
        return false;
      }
    } finally {
      if (ownsPlacementLock) releasePlacementLock();
    }
  }

  async function loadDestinationGroup(destinationGroup: string): Promise<boolean> {
    const placement = placementForGroup(destinationGroup);
    const placementDate = placement.plannedDate ?? placement.backlogWeekStart;
    if (placementDate === null || mode !== "live" || loadedDatesRef.current.has(placementDate)) {
      return true;
    }

    const destinationDates = placement.backlogWeekStart
      ? getPlannerWeekDates(placement.backlogWeekStart)
      : [placementDate];
    markDatesLoading(destinationDates);
    try {
      const query = new URLSearchParams({
        startDate: placementDate,
        days: String(destinationDates.length)
      });
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const mutationRevision = mutationRevisionRef.current;
        const { tasks } = await readJson<{ tasks: PlannerTask[] }>(
          await fetch(`/api/tasks?${query}`)
        );
        if (mutationRevision !== mutationRevisionRef.current) continue;

        setMutationState((current) => mergePlannerRange(current, tasks, destinationDates));
        markDatesLoaded(destinationDates);
        return true;
      }
      throw new Error("The planner changed while the destination was loading.");
    } catch {
      markDatesFailed(destinationDates);
      setNotice("That destination could not be loaded. The task has not moved.");
      setActionAnnouncement("The destination could not be loaded. The task has not moved.");
      return false;
    }
  }

  async function deleteSelectedTask(task: PlannerTask) {
    if (!ensureWritable()) return;
    const selectedTask = currentTask(task);
    const group = taskGroup(selectedTask);
    const groupTasks = groupsRef.current[group] ?? [];
    const index = groupTasks.findIndex((candidate) => candidate.id === selectedTask.id);
    const focusAfterDelete =
      index >= 0 ? (groupTasks[index + 1]?.id ?? groupTasks[index - 1]?.id) : undefined;
    const deletingInspectedTask =
      activeInspectedTask?.id === selectedTask.id ||
      resolveTaskId(inspectedTask?.id ?? "") === selectedTask.id;
    const focusFallbackGroup = deletingInspectedTask
      ? inspectedTask
        ? taskGroup(inspectedTask)
        : BRAINDUMP_GROUP
      : group;
    const keys = [
      taskQueueKey(selectedTask.id),
      plannerListKey(selectedTask.plannedDate, selectedTask.backlogWeekStart)
    ];
    const mutationId = beginMutation({ kind: "delete", taskId: selectedTask.id }, keys);
    setDeletingTask(true);

    try {
      await enqueueMutationRef.current(keys, async () => {
        const persistedTaskId = resolveTaskId(selectedTask.id);
        if (mutations?.onDeleteTask) return mutations.onDeleteTask(persistedTaskId);
        if (mode === "live") return deleteTaskRequest(persistedTaskId);
      });
      confirmMutation(mutationId);
      setDeleteDialogOpen(false);
      setDeleteTaskCandidate(null);
      if (deletingInspectedTask) {
        setInspectedTask(null);
      }
      setNotice(null);
      setActionAnnouncement(`Deleted ${selectedTask.title}.`);
      if (focusAfterDelete) {
        focusTask(focusAfterDelete, focusFallbackGroup);
      } else {
        focusGroupFallback(focusFallbackGroup);
      }
    } catch {
      failMutation(mutationId);
      setNotice(`"${selectedTask.title}" was not deleted. Other planner changes were kept.`);
      setActionAnnouncement(`Delete failed. ${selectedTask.title} was restored.`);
      throw new Error("The task could not be deleted. Try again.");
    } finally {
      setDeletingTask(false);
    }
  }

  function handleDragStart(event: DragStartEvent) {
    if (readOnly || placementPendingRef.current) return;
    dragSnapshotRef.current = groupsRef.current;
    setDragGroups(groupsRef.current);
    const taskId = event.operation.source?.id;
    const task = taskId ? findTask(groupsRef.current, String(taskId)) : undefined;
    if (task) setDragAnnouncement(`Picked up ${task.title}.`);
  }

  function handleDragOver(event: DragOverEvent) {
    if (readOnly || placementPendingRef.current || !event.operation.target) return;
    const next = normalizeMovedGroups(move(groupsRef.current, event) as TaskGroups);
    setDragGroups(next);
    const taskId = event.operation.source?.id;
    const task = taskId ? findTask(next, String(taskId)) : undefined;
    if (!task) return;
    const group = taskGroup(task);
    const position = (next[group]?.findIndex((candidate) => candidate.id === task.id) ?? 0) + 1;
    setDragAnnouncement(
      `${task.title}, ${taskGroupLabel(group)}, position ${position} of ${next[group]?.length ?? 1}.`
    );
  }

  function handleDragEnd(event: DragEndEvent) {
    const previous = dragSnapshotRef.current ?? groupsRef.current;
    dragSnapshotRef.current = null;

    if (event.canceled || readOnly || placementPendingRef.current || !event.operation.source) {
      setDragGroups(null);
      setDragAnnouncement(event.canceled ? "Move cancelled." : "");
      return;
    }

    const sourceId = String(event.operation.source.id);
    const finalGroups = normalizeMovedGroups(addEmptyDateGroups(groupsRef.current, dates));
    const sourceTask = findTask(previous, sourceId);
    const movedTask = findTask(finalGroups, sourceId);
    const sourceGroup = sourceTask ? taskGroup(sourceTask) : BRAINDUMP_GROUP;
    const destinationGroup = movedTask ? taskGroup(movedTask) : BRAINDUMP_GROUP;
    const sourceIndex = (previous[sourceGroup] ?? []).findIndex(
      (candidate) => candidate.id === sourceId
    );
    const lists = toReorderLists(finalGroups, [sourceGroup, destinationGroup]);
    setDragGroups(null);

    setDragAnnouncement("");
    void persistReorder(
      lists,
      movedTask
        ? `Moved ${movedTask.title} to ${taskGroupLabel(destinationGroup)}.`
        : "Task moved.",
      "The task move failed. Newer planner changes were kept."
    ).then((saved) => {
      if (saved && sourceTask && sourceGroup !== destinationGroup) {
        setMoveUndo({
          task: sourceTask,
          group: sourceGroup,
          index: Math.max(0, sourceIndex)
        });
      }
    });
  }

  async function moveTaskToGroup(
    task: PlannerTask,
    destination: string | null,
    options: { recordUndo?: boolean; requestedIndex?: number } = {}
  ): Promise<void> {
    if (!ensureWritable()) return;
    const initialTask = currentTask(task);
    const destinationGroup = destination ?? BRAINDUMP_GROUP;
    if (taskGroup(initialTask) === destinationGroup) return;
    if (!acquirePlacementLock()) {
      const message = "Another task move is still saving. Try again when it finishes.";
      setNotice(message);
      setActionAnnouncement(message);
      throw new Error(message);
    }

    try {
      if (!(await loadDestinationGroup(destinationGroup))) {
        throw new Error("The destination could not be loaded. Try again.");
      }

      const current = groupsRef.current;
      const selectedTask = currentTask(task);
      if (taskGroup(selectedTask) === destinationGroup) return;

      const sourceGroup = taskGroup(selectedTask);
      const sourceIndex = (current[sourceGroup] ?? []).findIndex(
        (candidate) => candidate.id === selectedTask.id
      );
      const destinationPlacement = placementForGroup(destinationGroup);
      let moved = false;

      if (options.requestedIndex !== undefined) {
        const normalized = placeTaskInGroup(
          current,
          selectedTask,
          destinationGroup,
          options.requestedIndex
        );
        const lists = toReorderLists(normalized, [sourceGroup, destinationGroup]);
        moved = await persistReorder(
          lists,
          `Moved ${selectedTask.title} to ${taskGroupLabel(destinationGroup)}.`,
          "The task move failed. Newer planner changes were kept.",
          { optimistic: false, lockHeld: true }
        );
      } else {
        const keys = [
          taskQueueKey(selectedTask.id),
          plannerListKey(selectedTask.plannedDate, selectedTask.backlogWeekStart),
          plannerListKey(destinationPlacement.plannedDate, destinationPlacement.backlogWeekStart)
        ];

        try {
          const savedTask = await enqueueMutationRef.current(keys, async () => {
            const persistedTaskId = resolveTaskId(selectedTask.id);
            return mutations?.onUpdateTask
              ? mutations.onUpdateTask(persistedTaskId, destinationPlacement)
              : mode === "live"
                ? patchTask(persistedTaskId, {
                    action: "move",
                    values: destinationPlacement
                  })
                : undefined;
          });
          const movedTaskId = resolveTaskId(selectedTask.id);
          const mutationId = beginMutation(
            {
              kind: "update",
              taskId: movedTaskId,
              values: destinationPlacement
            },
            keys
          );
          confirmMutation(mutationId, savedTask ? [savedTask] : []);
          setNotice(null);
          setActionAnnouncement(
            `Moved ${selectedTask.title} to ${taskGroupLabel(destinationGroup)}.`
          );
          moved = true;
        } catch {
          const message = "The task move failed. Newer planner changes were kept.";
          setNotice(message);
          setActionAnnouncement(message);
        }
      }

      if (!moved) {
        throw new Error("The task could not be moved. Try again.");
      }

      if (options.recordUndo !== false) {
        setMoveUndo({
          task: selectedTask,
          group: sourceGroup,
          index: Math.max(0, sourceIndex)
        });
      }
      if (activeInspectedTask?.id !== selectedTask.id) focusGroupFallback(sourceGroup);
    } finally {
      releasePlacementLock();
    }
  }

  async function undoLastMove() {
    if (!moveUndo || undoingMove) return;
    const closesInspector = activeInspectedTask?.id === resolveTaskId(moveUndo.task.id);
    setUndoingMove(true);
    try {
      await moveTaskToGroup(
        moveUndo.task,
        moveUndo.group === BRAINDUMP_GROUP ? null : moveUndo.group,
        {
          recordUndo: false,
          requestedIndex: moveUndo.index
        }
      );
      setMoveUndo(null);
      if (closesInspector) {
        setInspectedTask(null);
        focusTask(moveUndo.task.id, moveUndo.group);
      }
    } finally {
      setUndoingMove(false);
    }
  }

  function shiftWeek(weeksToAdd: number) {
    const daysToAdd = weeksToAdd * 7;
    const nextStart = format(addDays(parseISO(startDate), daysToAdd), "yyyy-MM-dd");
    const nextSelected = format(addDays(parseISO(selectedDate), daysToAdd), "yyyy-MM-dd");
    setStartDate(nextStart);
    setSelectedDate(nextSelected);
  }

  function shiftSelectedDay(daysToAdd: number) {
    const nextSelected = format(addDays(parseISO(selectedDate), daysToAdd), "yyyy-MM-dd");
    const nextStart = getPlannerWeekStart(nextSelected);
    if (nextStart !== startDate) {
      setStartDate(nextStart);
    }
    setSelectedDate(nextSelected);
    setShowWeeklyBacklog(false);
    setMobileView("planner");
    setActionAnnouncement(`Showing ${formatAccessibleDate(nextSelected)}.`);
  }

  function returnToToday() {
    setStartDate(getPlannerWeekStart(today));
    setSelectedDate(today);
    setShowWeeklyBacklog(false);
    setMobileView("planner");
  }

  async function selectPlan(plan: PricingPlanKey) {
    if (billingMode === "disabled") {
      setNotice("Subscriptions are not available yet. Please try again later.");
      return;
    }

    setLoadingPlan(plan);
    try {
      const redirectUrl = mutations?.onCheckout
        ? await mutations.onCheckout(plan)
        : (
            await readJson<{ url: string }>(
              await fetch("/api/billing/checkout", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ plan })
              })
            )
          ).url;
      if (redirectUrl) {
        window.location.assign(redirectUrl);
        return;
      }
    } catch {
      setNotice("Checkout could not be opened. Please try again.");
    } finally {
      setLoadingPlan(null);
    }
  }

  async function signOut() {
    try {
      if (mutations?.onSignOut) {
        await mutations.onSignOut();
      } else {
        await fetch("/api/auth/sign-out", { method: "POST" });
        window.location.assign("/");
      }
    } catch {
      setNotice("Sign out failed. Please try again.");
    }
  }

  function openSettings() {
    if (mutations?.onOpenSettings) {
      mutations.onOpenSettings();
    } else {
      window.location.assign("/settings");
    }
  }

  const weekLabel = getPlannerWeekLabel(startDate, today);
  const userInitials = initials(user.name, user.email);
  const braindumpTasks = groups[BRAINDUMP_GROUP] ?? [];
  const backlogTasks = groups[backlogGroup] ?? [];

  return (
    <DragDropProvider
      sensors={(defaults) => [
        ...defaults.filter((sensor) => sensor !== PointerSensor),
        PointerSensor.configure({
          activationConstraints(event) {
            return event.pointerType === "touch"
              ? [
                  new PointerActivationConstraints.Delay({
                    value: 250,
                    tolerance: 5
                  })
                ]
              : [new PointerActivationConstraints.Distance({ value: 5 })];
          }
        }),
        ...(defaults.includes(KeyboardSensor) ? [] : [KeyboardSensor])
      ]}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
    >
      <div
        className="min-h-dvh bg-stone-50 text-foreground"
        data-planner-ready={storageReady ? "true" : "false"}
      >
        <p id={instructionsId} className="sr-only">
          To move a task, focus its drag handle and press Space or Enter. Use the arrow keys to
          choose a position, then press Space or Enter again to drop. Press Escape to cancel.
        </p>
        <p className="sr-only" role="status" aria-live="assertive" aria-atomic="true">
          {dragAnnouncement}
        </p>
        <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {actionAnnouncement}
        </p>

        <header className="sticky top-0 z-40 border-b border-border bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur">
          <div className="flex h-16 items-center gap-3 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:pl-[max(1.25rem,env(safe-area-inset-left))] sm:pr-[max(1.25rem,env(safe-area-inset-right))]">
            <span className="flex items-center gap-2">
              <Logo appearance="auto" timeZone={user.timeZone} size={30} title="Nunc" />
              <span className="hidden text-xl font-semibold tracking-[-0.035em] sm:inline">
                nunc
              </span>
            </span>

            <div className="hidden h-6 w-px bg-border sm:block" />

            <div className="flex min-w-0 flex-1 items-center justify-center gap-1 sm:justify-start">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Go to previous week"
                onClick={() => shiftWeek(-1)}
              >
                <ChevronLeftIcon />
              </Button>
              <button
                data-planner-range-control
                type="button"
                onClick={returnToToday}
                title="Return to this week and Today"
                className="min-w-0 rounded-md px-3 py-2 text-center outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring sm:min-w-36"
              >
                <span className="block truncate text-sm font-semibold">{weekLabel}</span>
              </button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Go to next week"
                onClick={() => shiftWeek(1)}
              >
                <ChevronRightIcon />
              </Button>
            </div>

            <Button
              type="button"
              size="sm"
              onClick={() => focusTaskComposer(selectedPlannerGroup)}
              disabled={readOnly || !selectedPlannerGroupLoaded}
              className="hidden sm:inline-flex"
            >
              <PlusIcon />
              New task
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger
                className="grid size-9 place-content-center rounded-full border border-border bg-stone-100 text-xs font-semibold outline-none hover:bg-stone-200 focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`Open account menu for ${user.email}`}
              >
                {userInitials}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>
                  <span className="block max-w-52 truncate text-foreground">
                    {user.name || "Your account"}
                  </span>
                  <span className="block max-w-52 truncate font-normal">{user.email}</span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setPricingOpen(true)}>
                  <CreditCardIcon />
                  Plans and billing
                </DropdownMenuItem>
                <DropdownMenuItem onClick={openSettings}>
                  <SettingsIcon />
                  Settings
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => void signOut()}>
                  <LogOutIcon />
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-[192rem] flex-col gap-3 pb-[calc(5.25rem+env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] pt-3 sm:pl-[max(1rem,env(safe-area-inset-left))] sm:pr-[max(1rem,env(safe-area-inset-right))] md:pb-4">
          {entitlement.state !== "active" ? (
            <TrialBanner
              status={entitlement.state}
              trialEndsAt={entitlement.trialEndsAt}
              onUpgrade={() => setPricingOpen(true)}
              compact
            />
          ) : null}

          {notice ? (
            <div
              role="alert"
              className="flex items-center justify-between gap-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950"
            >
              <span>{notice}</span>
              <button
                type="button"
                className="shrink-0 rounded px-1.5 py-1 text-xs font-medium hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700"
                onClick={() => setNotice(null)}
              >
                Dismiss
              </button>
            </div>
          ) : null}

          {moveUndo ? (
            <div
              role="status"
              className="flex items-center justify-between gap-4 rounded-lg border border-border bg-background px-3 py-2 text-sm"
            >
              <span>
                Moved {moveUndo.task.title}. You can undo this move without leaving your plan.
              </span>
              <span className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={undoingMove || placementPending}
                  onClick={() => void undoLastMove()}
                >
                  {undoingMove ? "Undoing…" : "Undo"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={undoingMove || placementPending}
                  onClick={() => setMoveUndo(null)}
                >
                  Dismiss
                </Button>
              </span>
            </div>
          ) : null}

          <nav
            aria-label="Choose a planning list"
            className={cn(
              "scrollbar-none -mx-2 flex snap-x gap-1 overflow-x-auto border-y border-border bg-background px-2 py-2 md:hidden",
              (mobileView !== "planner" || activeInspectedTask) && "hidden"
            )}
          >
            <button
              type="button"
              aria-label={`Weekly backlog for ${format(parseISO(startDate), "MMMM d, yyyy")}`}
              aria-current={showWeeklyBacklog ? "page" : undefined}
              onClick={() => {
                setShowWeeklyBacklog(true);
                setMobileView("planner");
              }}
              className={cn(
                "min-w-[5.25rem] snap-start rounded-lg px-3 py-2.5 text-center outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                showWeeklyBacklog
                  ? "bg-stone-900 text-white"
                  : "bg-transparent text-muted-foreground hover:bg-stone-100"
              )}
            >
              <span className="block text-xs font-semibold">Backlog</span>
            </button>
            {dates.map((date) => {
              const active = !showWeeklyBacklog && date === selectedDate;
              const dateLoaded = mode !== "live" || loadedDates.has(date);
              const remainingMinutes = dateLoaded
                ? calculateRemainingMinutes(groups[date] ?? [])
                : null;
              return (
                <button
                  key={date}
                  type="button"
                  aria-label={dateLabels[date] ?? date}
                  aria-description={
                    remainingMinutes === null
                      ? "Planned time loading"
                      : `${remainingMinutes} remaining planned minutes`
                  }
                  aria-current={active ? "date" : undefined}
                  onClick={() => {
                    setSelectedDate(date);
                    setShowWeeklyBacklog(false);
                    setMobileView("planner");
                  }}
                  className={cn(
                    "min-w-[5.25rem] snap-start rounded-lg px-3 py-2.5 text-center outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                    active
                      ? "bg-stone-900 text-white"
                      : "bg-transparent text-muted-foreground hover:bg-stone-100"
                  )}
                >
                  <span className="block text-xs font-semibold">
                    {getPlannerDayLabel(date, today)}
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      "mt-0.5 block text-[0.6875rem] tabular-nums",
                      active ? "text-white/75" : "text-muted-foreground"
                    )}
                  >
                    {remainingMinutes === null ? "—" : `${remainingMinutes}m`}
                  </span>
                </button>
              );
            })}
          </nav>

          <div className="grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-3 md:grid-cols-[minmax(0,1fr)_20rem]">
            <section
              aria-label="Weekly planner"
              className={cn(
                "min-h-0 min-w-0",
                mobileView === "planner" && !activeInspectedTask ? "block" : "hidden md:block"
              )}
            >
              <div className="flex min-h-[calc(100dvh-12rem)] min-w-0 max-w-full gap-3 overflow-x-auto pb-2 [contain:layout] md:snap-x">
                <DropZone
                  id={backlogGroup}
                  label={`Weekly backlog for ${format(parseISO(startDate), "MMMM d, yyyy")}`}
                  busy={!backlogLoaded && loadingDates.has(startDate)}
                  disabled={
                    placementPending ||
                    !backlogLoaded ||
                    (isNarrowViewport &&
                      (Boolean(activeInspectedTask) ||
                        mobileView !== "planner" ||
                        !showWeeklyBacklog))
                  }
                  className={cn(
                    "min-h-0 w-full max-w-full shrink-0 md:w-[18rem] md:snap-start 2xl:w-[19.5rem]",
                    showWeeklyBacklog ? "block" : "hidden md:block"
                  )}
                >
                  <DayColumn
                    destinationId={backlogGroup}
                    dateLabel="Backlog"
                    dateAccessibleLabel={`Weekly backlog for ${format(
                      parseISO(startDate),
                      "MMMM d, yyyy"
                    )}`}
                    tasks={backlogTasks}
                    readOnly={readOnly || !backlogLoaded}
                    emptyTitle="Nothing waiting this week"
                    emptyDescription="Keep flexible work here until it belongs on a day."
                    onAddTask={
                      backlogLoaded
                        ? (title, options) =>
                            createTask(
                              {
                                title,
                                priority: "none",
                                plannedDate: null,
                                backlogWeekStart: startDate
                              },
                              options
                            )
                        : undefined
                    }
                    renderTask={(task, index) => (
                      <SortableTask
                        key={task.id}
                        task={task as PlannerTask}
                        index={index}
                        group={backlogGroup}
                        readOnly={readOnly || !backlogLoaded}
                        selected={activeInspectedTask?.id === task.id}
                        placementPending={placementPending}
                        dayOptions={taskDayOptions}
                        instructionsId={instructionsId}
                        onToggle={(selectedTask) => void toggleTask(selectedTask as PlannerTask)}
                        onEdit={(selectedTask) => openInspectTask(selectedTask as PlannerTask)}
                        onMove={(selectedTask, destination) =>
                          moveTaskToGroup(selectedTask as PlannerTask, destination)
                        }
                      />
                    )}
                    className="h-full min-h-[calc(100dvh-12rem)]"
                  >
                    {!backlogLoaded ? (
                      <div
                        className="m-auto max-w-52 px-4 py-10 text-center text-sm leading-6 text-muted-foreground"
                        role={failedDates.has(startDate) ? "alert" : "status"}
                        aria-live="polite"
                      >
                        {failedDates.has(startDate)
                          ? "This backlog could not be loaded. Change weeks to retry."
                          : "Loading backlog…"}
                      </div>
                    ) : null}
                  </DayColumn>
                </DropZone>
                {dates.map((date) => {
                  const dayTasks = groups[date] ?? [];
                  const dateLoaded = mode !== "live" || loadedDates.has(date);
                  const dateFailed = !dateLoaded && failedDates.has(date);
                  const dateLoading =
                    !dateLoaded && (loadingDates.has(date) || !failedDates.has(date));
                  return (
                    <DropZone
                      key={date}
                      id={date}
                      label={dateLabels[date] ?? date}
                      busy={dateLoading}
                      disabled={
                        placementPending ||
                        !dateLoaded ||
                        (isNarrowViewport &&
                          (Boolean(activeInspectedTask) ||
                            mobileView !== "planner" ||
                            showWeeklyBacklog ||
                            date !== selectedDate))
                      }
                      className={cn(
                        "min-h-0 w-full max-w-full shrink-0 md:w-[18rem] md:snap-start 2xl:w-[19.5rem]",
                        !showWeeklyBacklog && date === selectedDate ? "block" : "hidden md:block"
                      )}
                    >
                      <DayColumn
                        destinationId={date}
                        dateLabel={getPlannerDayLabel(date, today)}
                        dateAccessibleLabel={dateLabels[date] ?? date}
                        tasks={dayTasks}
                        isToday={date === today}
                        readOnly={readOnly || !dateLoaded}
                        onSwipePrevious={isNarrowViewport ? () => shiftSelectedDay(-1) : undefined}
                        onSwipeNext={isNarrowViewport ? () => shiftSelectedDay(1) : undefined}
                        onAddTask={
                          dateLoaded
                            ? (title, options) =>
                                createTask(
                                  {
                                    title,
                                    priority: "none",
                                    plannedDate: date,
                                    backlogWeekStart: null
                                  },
                                  options
                                )
                            : undefined
                        }
                        renderTask={(task, index) => (
                          <SortableTask
                            key={task.id}
                            task={task as PlannerTask}
                            index={index}
                            group={date}
                            readOnly={readOnly || !dateLoaded}
                            selected={activeInspectedTask?.id === task.id}
                            placementPending={placementPending}
                            dayOptions={taskDayOptions}
                            instructionsId={instructionsId}
                            onToggle={(selectedTask) =>
                              void toggleTask(selectedTask as PlannerTask)
                            }
                            onEdit={(selectedTask) => openInspectTask(selectedTask as PlannerTask)}
                            onMove={(selectedTask, destination) =>
                              moveTaskToGroup(selectedTask as PlannerTask, destination)
                            }
                          />
                        )}
                        className="h-full min-h-[calc(100dvh-12rem)]"
                      >
                        {!dateLoaded ? (
                          <div
                            className="m-auto max-w-52 px-4 py-10 text-center text-sm leading-6 text-muted-foreground"
                            role={dateFailed ? "alert" : "status"}
                            aria-live="polite"
                          >
                            {dateFailed
                              ? "Tasks for this day could not be loaded. Change weeks to retry."
                              : "Loading tasks…"}
                          </div>
                        ) : null}
                      </DayColumn>
                    </DropZone>
                  );
                })}
              </div>
            </section>

            {activeInspectedTask ? (
              <div
                className={cn(
                  "min-h-[calc(100dvh-12rem)] md:sticky md:top-[5.75rem] md:block",
                  entitlement.state === "active"
                    ? "md:h-[calc(100dvh-7rem)]"
                    : "md:h-[calc(100dvh-10rem)]"
                )}
              >
                <TaskInspector
                  key={inspectedTask?.id ?? activeInspectedTask.id}
                  task={activeInspectedTask}
                  dayOptions={taskDayOptions}
                  readOnly={readOnly}
                  planningDisabled={placementPending}
                  onClose={closeInspector}
                  onUpdate={updateTask}
                  onMove={moveTaskToGroup}
                  onDelete={requestDeleteTask}
                />
              </div>
            ) : (
              <DropZone
                id={BRAINDUMP_GROUP}
                label="Braindump"
                disabled={placementPending || (isNarrowViewport && mobileView !== "braindump")}
                className={cn(
                  "min-h-[calc(100dvh-12rem)] md:sticky md:top-[5.75rem] md:block",
                  entitlement.state === "active"
                    ? "md:h-[calc(100dvh-7rem)]"
                    : "md:h-[calc(100dvh-10rem)]",
                  mobileView === "braindump" ? "block" : "hidden"
                )}
              >
                <BraindumpPanel
                  destinationId={BRAINDUMP_GROUP}
                  tasks={braindumpTasks}
                  readOnly={readOnly}
                  onAddTask={(title, options) =>
                    createTask(
                      {
                        title,
                        priority: "none",
                        plannedDate: null,
                        backlogWeekStart: null
                      },
                      options
                    )
                  }
                  renderTask={(task, index) => (
                    <SortableTask
                      key={task.id}
                      task={task as PlannerTask}
                      index={index}
                      group={BRAINDUMP_GROUP}
                      readOnly={readOnly}
                      selected={false}
                      placementPending={placementPending}
                      dayOptions={taskDayOptions}
                      instructionsId={instructionsId}
                      onToggle={(selectedTask) => void toggleTask(selectedTask as PlannerTask)}
                      onEdit={(selectedTask) => openInspectTask(selectedTask as PlannerTask)}
                      onMove={(selectedTask, destination) =>
                        moveTaskToGroup(selectedTask as PlannerTask, destination)
                      }
                    />
                  )}
                  className="h-full min-h-[calc(100dvh-12rem)] md:min-h-0"
                />
              </DropZone>
            )}
          </div>
        </main>

        {!activeInspectedTask ? (
          <nav
            aria-label="Mobile navigation"
            className="fixed inset-x-0 bottom-0 z-50 grid h-[calc(4.25rem+env(safe-area-inset-bottom))] grid-cols-3 border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] backdrop-blur md:hidden"
          >
            <button
              type="button"
              aria-current={mobileView === "planner" ? "page" : undefined}
              onClick={() => {
                setInspectedTask(null);
                setMobileView("planner");
              }}
              className={cn(
                "flex flex-col items-center justify-center gap-1 rounded-md text-[0.6875rem] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                mobileView === "planner" ? "text-foreground" : "text-muted-foreground"
              )}
            >
              <CalendarDaysIcon className="size-5" aria-hidden="true" />
              Planner
            </button>
            <button
              type="button"
              aria-current={mobileView === "braindump" ? "page" : undefined}
              onClick={() => {
                setInspectedTask(null);
                setMobileView("braindump");
              }}
              className={cn(
                "relative flex flex-col items-center justify-center gap-1 rounded-md text-[0.6875rem] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                mobileView === "braindump" ? "text-foreground" : "text-muted-foreground"
              )}
            >
              <InboxIcon className="size-5" aria-hidden="true" />
              Braindump
              {braindumpTasks.length > 0 ? (
                <span className="absolute left-1/2 top-1 ml-2 grid min-w-4 place-content-center rounded-full bg-stone-900 px-1 text-[0.625rem] leading-4 text-white">
                  {braindumpTasks.length}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={openSettings}
              className="flex flex-col items-center justify-center gap-1 rounded-md text-[0.6875rem] font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <CircleUserRoundIcon className="size-5" aria-hidden="true" />
              Account
            </button>
          </nav>
        ) : null}

        {!activeInspectedTask ? (
          <Button
            type="button"
            size="icon-lg"
            aria-label="Create a task"
            onClick={() =>
              focusTaskComposer(mobileView === "planner" ? selectedPlannerGroup : null)
            }
            disabled={readOnly || (mobileView === "planner" && !selectedPlannerGroupLoaded)}
            className="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] right-[max(1rem,env(safe-area-inset-right))] z-30 size-12 rounded-full shadow-lg md:hidden"
          >
            <PlusIcon className="size-5" />
          </Button>
        ) : null}

        {readOnly && !activeInspectedTask ? (
          <button
            type="button"
            onClick={() => setPricingOpen(true)}
            className="fixed bottom-[calc(5.4rem+env(safe-area-inset-bottom))] left-[max(1rem,env(safe-area-inset-left))] z-30 inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-2 text-xs font-medium shadow-md outline-none focus-visible:ring-2 focus-visible:ring-ring md:hidden"
          >
            <SparklesIcon className="size-3.5" aria-hidden="true" />
            Restore access
          </button>
        ) : null}

        <TaskDeleteDialog
          open={deleteDialogOpen}
          task={deleteTaskCandidate}
          deleting={deletingTask}
          onOpenChange={(open) => {
            setDeleteDialogOpen(open);
            if (!open && !deletingTask) {
              const taskId = deleteTaskCandidate?.id;
              setDeleteTaskCandidate(null);
              requestAnimationFrame(() => {
                const deleteButton = document.querySelector<HTMLButtonElement>(
                  "[data-task-inspector-delete]"
                );
                if (deleteButton) {
                  deleteButton.focus();
                } else {
                  focusTask(taskId);
                }
              });
            }
          }}
          onConfirm={deleteSelectedTask}
        />

        <PricingDialog
          open={pricingOpen}
          loadingPlan={loadingPlan}
          billingAvailable={billingMode !== "disabled"}
          onOpenChange={setPricingOpen}
          onSelectPlan={selectPlan}
        />
      </div>
    </DragDropProvider>
  );
}

export type {
  CreateTaskInput,
  PlannerClientProps,
  PlannerMutationCallbacks,
  PlannerUser,
  ReorderList,
  ReorderedTask,
  UpdateTaskInput
} from "./planner-types";
