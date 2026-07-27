"use client";

import {
  BRAINDUMP_GROUP,
  flattenTaskGroups,
  getPlannerDates,
  groupTasks,
  type PlannerTask
} from "@/lib/planner";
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
  DayColumn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  TaskCard,
  TrialBanner,
  cn,
  type PricingPlanKey
} from "@nunc/ui";
import { addDays, format, isSameYear, parseISO } from "date-fns";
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
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { PricingDialog } from "./pricing-dialog";
import type { CreateTaskInput, PlannerClientProps, ReorderedTask } from "./planner-types";
import { TaskEditorDialog } from "./task-editor-dialog";

type TaskGroups = Record<string, PlannerTask[]>;
type MobileView = "planner" | "braindump";

const LOCAL_STORAGE_VERSION = 1;

function getTodayInTimeZone(timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function formatWindowLabel(dates: string[]): string {
  const first = parseISO(dates[0] ?? "");
  const last = parseISO(dates.at(-1) ?? "");
  if (Number.isNaN(first.getTime()) || Number.isNaN(last.getTime())) return "";

  if (isSameYear(first, last) && first.getMonth() === last.getMonth()) {
    return `${format(first, "MMMM d")}–${format(last, "d, yyyy")}`;
  }
  if (isSameYear(first, last)) {
    return `${format(first, "MMM d")} – ${format(last, "MMM d, yyyy")}`;
  }
  return `${format(first, "MMM d, yyyy")} – ${format(last, "MMM d, yyyy")}`;
}

function formatDayLabel(date: string): string {
  return format(parseISO(date), "EEEE");
}

function formatDayDescription(date: string): string {
  return format(parseISO(date), "MMMM d");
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
  return group === BRAINDUMP_GROUP ? "Braindump" : format(parseISO(group), "EEEE, MMMM d");
}

function createTaskId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function replaceTask(
  groups: TaskGroups,
  taskId: string,
  task: PlannerTask,
  dates: string[]
): TaskGroups {
  const tasks = flattenTaskGroups(groups).filter((candidate) => candidate.id !== taskId);
  return groupTasks([...tasks, task], dates);
}

function removeTask(groups: TaskGroups, taskId: string, dates: string[]): TaskGroups {
  return groupTasks(
    flattenTaskGroups(groups).filter((candidate) => candidate.id !== taskId),
    dates
  );
}

function findTask(groups: TaskGroups, taskId: string): PlannerTask | undefined {
  return Object.values(groups)
    .flat()
    .find((task) => task.id === taskId);
}

function addEmptyDateGroups(groups: TaskGroups, dates: string[]): TaskGroups {
  const next = { ...groups };
  if (!next[BRAINDUMP_GROUP]) next[BRAINDUMP_GROUP] = [];
  for (const date of dates) {
    if (!next[date]) next[date] = [];
  }
  return next;
}

function toReorderedTasks(groups: TaskGroups): ReorderedTask[] {
  return flattenTaskGroups(groups).map(({ id, plannedDate, sortKey }) => ({
    id,
    plannedDate,
    sortKey
  }));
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

type DropZoneProps = {
  id: string;
  label: string;
  className?: string;
  children: ReactNode;
};

function DropZone({ id, label, className, children }: DropZoneProps) {
  const { ref, isDropTarget } = useDroppable({
    id,
    type: "task-group",
    accept: "task",
    data: { label }
  });

  return (
    <div
      ref={ref}
      data-drop-target={isDropTarget || undefined}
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
  instructionsId: string;
  onToggle: (task: PlannerTask) => void;
  onEdit: (task: PlannerTask) => void;
};

function SortableTask({
  task,
  index,
  group,
  readOnly,
  instructionsId,
  onToggle,
  onEdit
}: SortableTaskProps) {
  const { ref, handleRef, isDragging, isDropping } = useSortable({
    id: task.id,
    index,
    group,
    type: "task",
    accept: "task",
    disabled: readOnly,
    data: { title: task.title, group }
  });

  return (
    <div
      ref={ref}
      className={cn(
        "transition-opacity motion-reduce:transition-none",
        isDragging && "opacity-35",
        isDropping && "opacity-70"
      )}
    >
      <TaskCard
        task={task}
        readOnly={readOnly}
        onToggle={() => onToggle(task)}
        onEdit={() => onEdit(task)}
        onMove={() => onEdit(task)}
        dragHandleRef={handleRef}
        dragHandleProps={{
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
  entitlement,
  user,
  mode = "mock",
  billingMode = "mock",
  mutations,
  persistenceKey
}: PlannerClientProps) {
  const [startDate, setStartDate] = useState(initialStartDate);
  const [selectedDate, setSelectedDate] = useState(initialStartDate);
  const dates = useMemo(() => getPlannerDates(startDate), [startDate]);
  const dateKey = dates.join(",");
  const dateLabels = useMemo(
    () =>
      Object.fromEntries(
        dates.map((date) => [date, `${formatDayLabel(date)}, ${formatDayDescription(date)}`])
      ),
    [dates]
  );
  const [groups, setGroupsState] = useState<TaskGroups>(() =>
    groupTasks(initialTasks, getPlannerDates(initialStartDate))
  );
  const groupsRef = useRef(groups);
  const dragSnapshotRef = useRef<TaskGroups | null>(null);
  const [mobileView, setMobileView] = useState<MobileView>("planner");
  const [editingTask, setEditingTask] = useState<PlannerTask | null>(null);
  const [editorDefaultDate, setEditorDefaultDate] = useState<string | null>(initialStartDate);
  const [editorOpen, setEditorOpen] = useState(false);
  const [savingTask, setSavingTask] = useState(false);
  const [pricingOpen, setPricingOpen] = useState(false);
  const [loadingPlan, setLoadingPlan] = useState<PricingPlanKey | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragAnnouncement, setDragAnnouncement] = useState("");
  const [storageReady, setStorageReady] = useState(mode !== "mock");

  const today = useMemo(() => getTodayInTimeZone(user.timeZone), [user.timeZone]);
  const readOnly = !entitlement.canWrite;
  const instructionsId = "nunc-planner-drag-instructions";
  const localStorageKey = `nunc:planner:v${LOCAL_STORAGE_VERSION}:${
    persistenceKey ?? user.id ?? user.email
  }`;
  const usesLocalPersistence = mode === "mock";

  const setGroups = useCallback((next: TaskGroups | ((current: TaskGroups) => TaskGroups)) => {
    const resolved = typeof next === "function" ? next(groupsRef.current) : next;
    groupsRef.current = resolved;
    setGroupsState(resolved);
  }, []);

  useEffect(() => {
    setGroups((current) => addEmptyDateGroups(current, dates));
  }, [dateKey, dates, setGroups]);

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
          restoredGroups = groupTasks(parsed, dates);
        }
      }
    } catch {
      restoreFailed = true;
    }

    queueMicrotask(() => {
      if (cancelled) return;
      if (restoredGroups) setGroups(restoredGroups);
      if (restoreFailed) setNotice("Local preview tasks could not be restored.");
      setStorageReady(true);
    });

    return () => {
      cancelled = true;
    };
  }, [dates, localStorageKey, setGroups, usesLocalPersistence]);

  useEffect(() => {
    if (!storageReady || !usesLocalPersistence) return;
    let saveFailed = false;
    try {
      window.localStorage.setItem(localStorageKey, JSON.stringify(flattenTaskGroups(groups)));
    } catch {
      saveFailed = true;
    }
    if (saveFailed) {
      queueMicrotask(() => setNotice("Local preview changes could not be saved."));
    }
  }, [groups, localStorageKey, storageReady, usesLocalPersistence]);

  useEffect(() => {
    if (mode !== "live" || startDate === initialStartDate) return;

    const abortController = new AbortController();
    const query = new URLSearchParams({ startDate, days: "7" });

    void fetch(`/api/tasks?${query}`, { signal: abortController.signal })
      .then((response) => readJson<{ tasks: PlannerTask[] }>(response))
      .then(({ tasks }) => {
        const dateSet = new Set(dates);
        const outsideWindow = flattenTaskGroups(groupsRef.current).filter(
          (task) => task.plannedDate !== null && !dateSet.has(task.plannedDate)
        );
        setGroups(groupTasks([...outsideWindow, ...tasks], dates));
        setNotice(null);
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setNotice("This date range could not be loaded. Your current tasks are still visible.");
      });

    return () => abortController.abort();
  }, [dateKey, dates, initialStartDate, mode, setGroups, startDate]);

  function ensureWritable(): boolean {
    if (!readOnly) return true;
    setNotice("Your planner is read-only. Choose a plan to make changes.");
    setPricingOpen(true);
    return false;
  }

  function openCreateTask(plannedDate: string | null) {
    if (!ensureWritable()) return;
    setEditingTask(null);
    setEditorDefaultDate(plannedDate);
    setEditorOpen(true);
  }

  function openEditTask(task: PlannerTask) {
    setEditingTask(task);
    setEditorDefaultDate(task.plannedDate);
    setEditorOpen(true);
  }

  async function createTask(input: CreateTaskInput) {
    if (!ensureWritable()) return;

    const previous = groupsRef.current;
    const group = input.plannedDate ?? BRAINDUMP_GROUP;
    const destination = previous[group] ?? [];
    const optimisticTask: PlannerTask = {
      id: createTaskId(),
      title: input.title,
      notes: input.notes,
      plannedMinutes: input.plannedMinutes,
      priority: input.priority,
      plannedDate: input.plannedDate,
      completed: false,
      rolloverCount: 0,
      sortKey: (destination.at(-1)?.sortKey ?? 0) + 1024
    };

    setGroups(replaceTask(previous, optimisticTask.id, optimisticTask, dates));

    try {
      const saved = mutations?.onCreateTask
        ? await mutations.onCreateTask(input)
        : mode === "live"
          ? await postTask(input)
          : undefined;
      if (saved) {
        setGroups((current) => replaceTask(current, optimisticTask.id, saved, dates));
      }
      setNotice(null);
    } catch {
      setGroups((current) => removeTask(current, optimisticTask.id, dates));
      setNotice("The task was not created. Your previous planner has been restored.");
      throw new Error("Task creation failed");
    }
  }

  async function saveEditor(input: CreateTaskInput) {
    setSavingTask(true);
    try {
      if (!editingTask) {
        await createTask(input);
      } else {
        const previous = groupsRef.current;
        const optimistic: PlannerTask = { ...editingTask, ...input };
        setGroups(replaceTask(previous, editingTask.id, optimistic, dates));

        try {
          const saved = mutations?.onUpdateTask
            ? await mutations.onUpdateTask(editingTask.id, {
                ...input,
                notes: input.notes ?? null,
                plannedMinutes: input.plannedMinutes ?? null
              })
            : mode === "live"
              ? await (async () => {
                  const updated = await patchTask(editingTask.id, {
                    action: "update",
                    values: {
                      title: input.title,
                      notes: input.notes ?? null,
                      plannedMinutes: input.plannedMinutes ?? null,
                      priority: input.priority
                    }
                  });
                  return input.plannedDate !== editingTask.plannedDate
                    ? patchTask(editingTask.id, {
                        action: "move",
                        values: { plannedDate: input.plannedDate }
                      })
                    : updated;
                })()
              : undefined;
          if (saved) {
            setGroups((current) => replaceTask(current, editingTask.id, saved, dates));
          }
          setNotice(null);
        } catch {
          setGroups(previous);
          setNotice("The task was not updated. Your previous planner has been restored.");
          throw new Error("Task update failed");
        }
      }
      setEditorOpen(false);
    } finally {
      setSavingTask(false);
    }
  }

  async function toggleTask(task: PlannerTask) {
    if (!ensureWritable()) return;

    const previous = groupsRef.current;
    const optimistic = { ...task, completed: !task.completed };
    setGroups(replaceTask(previous, task.id, optimistic, dates));

    try {
      const saved = mutations?.onToggleTask
        ? await mutations.onToggleTask(task.id, optimistic.completed)
        : mutations?.onUpdateTask
          ? await mutations.onUpdateTask(task.id, { completed: optimistic.completed })
          : mode === "live"
            ? await patchTask(task.id, {
                action: "complete",
                completed: optimistic.completed
              })
            : undefined;
      if (saved) {
        setGroups((current) => replaceTask(current, task.id, saved, dates));
      }
      setNotice(null);
    } catch {
      setGroups(previous);
      setNotice("The task was not changed. Your previous planner has been restored.");
    }
  }

  function handleDragStart(event: DragStartEvent) {
    if (readOnly) return;
    dragSnapshotRef.current = groupsRef.current;
    const taskId = event.operation.source?.id;
    const task = taskId ? findTask(groupsRef.current, String(taskId)) : undefined;
    if (task) setDragAnnouncement(`Picked up ${task.title}.`);
  }

  function handleDragOver(event: DragOverEvent) {
    if (readOnly || !event.operation.target) return;
    setGroups((current) => move(current, event) as TaskGroups);
  }

  function handleDragEnd(event: DragEndEvent) {
    const previous = dragSnapshotRef.current ?? groupsRef.current;
    dragSnapshotRef.current = null;

    if (event.canceled || readOnly || !event.operation.source) {
      setGroups(previous);
      setDragAnnouncement(event.canceled ? "Move cancelled." : "");
      return;
    }

    const sourceId = String(event.operation.source.id);
    const finalGroups = addEmptyDateGroups(groupsRef.current, dates);
    const movedTask = findTask(finalGroups, sourceId);
    setGroups(finalGroups);

    if (movedTask) {
      setDragAnnouncement(
        `Moved ${movedTask.title} to ${taskGroupLabel(movedTask.plannedDate ?? BRAINDUMP_GROUP)}.`
      );
    }

    const persistMove = async () => {
      if (mutations?.onReorderTasks) {
        return mutations.onReorderTasks(toReorderedTasks(finalGroups));
      }
      if (mode !== "live") return undefined;

      const previousById = new Map(toReorderedTasks(previous).map((task) => [task.id, task]));
      const changed = toReorderedTasks(finalGroups).filter((task) => {
        const oldTask = previousById.get(task.id);
        return (
          !oldTask || oldTask.plannedDate !== task.plannedDate || oldTask.sortKey !== task.sortKey
        );
      });

      const saved = await Promise.all(
        changed.map((task) =>
          patchTask(task.id, {
            action: "move",
            values: {
              plannedDate: task.plannedDate,
              sortKey: task.sortKey
            }
          })
        )
      );
      const savedById = new Map(saved.map((task) => [task.id, task]));
      return flattenTaskGroups(finalGroups).map((task) => savedById.get(task.id) ?? task);
    };

    if (mode !== "live" && !mutations?.onReorderTasks) return;

    void Promise.resolve(persistMove())
      .then((savedTasks) => {
        if (savedTasks) setGroups(groupTasks(savedTasks, dates));
        setNotice(null);
      })
      .catch(() => {
        setGroups(previous);
        setNotice("The task move failed. Your previous order has been restored.");
        setDragAnnouncement("The move failed and was undone.");
      });
  }

  function shiftWindow(daysToAdd: number) {
    const nextStart = format(addDays(parseISO(startDate), daysToAdd), "yyyy-MM-dd");
    const nextSelected = format(addDays(parseISO(selectedDate), daysToAdd), "yyyy-MM-dd");
    setStartDate(nextStart);
    setSelectedDate(nextSelected);
  }

  function returnToToday() {
    setStartDate(today);
    setSelectedDate(today);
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

  const windowLabel = formatWindowLabel(dates);
  const userInitials = initials(user.name, user.email);
  const braindumpTasks = groups[BRAINDUMP_GROUP] ?? [];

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
      <div className="min-h-dvh bg-stone-50 text-foreground">
        <p id={instructionsId} className="sr-only">
          To move a task, focus its drag handle and press Space or Enter. Use the arrow keys to
          choose a position, then press Space or Enter again to drop. Press Escape to cancel.
        </p>
        <p className="sr-only" role="status" aria-live="assertive" aria-atomic="true">
          {dragAnnouncement}
        </p>

        <header className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur">
          <div className="flex h-16 items-center gap-3 px-3 sm:px-5">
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
                aria-label="Previous seven days"
                onClick={() => shiftWindow(-7)}
              >
                <ChevronLeftIcon />
              </Button>
              <button
                type="button"
                onClick={returnToToday}
                className="min-w-0 rounded-md px-2 py-1 text-center outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring sm:min-w-48"
              >
                <span className="block truncate text-sm font-semibold">{windowLabel}</span>
                <span className="hidden text-[0.6875rem] text-muted-foreground sm:block">
                  Rolling seven-day plan
                </span>
              </button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Next seven days"
                onClick={() => shiftWindow(7)}
              >
                <ChevronRightIcon />
              </Button>
            </div>

            <Button
              type="button"
              size="sm"
              onClick={() => openCreateTask(selectedDate)}
              disabled={readOnly}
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

        <main className="mx-auto flex w-full max-w-[192rem] flex-col gap-3 px-2 pb-24 pt-3 sm:px-4 md:pb-4">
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

          <nav
            aria-label="Choose a day"
            className={cn(
              "scrollbar-none -mx-2 flex snap-x gap-1 overflow-x-auto border-y border-border bg-background px-2 py-2 md:hidden",
              mobileView === "braindump" && "hidden"
            )}
          >
            {dates.map((date) => {
              const active = date === selectedDate;
              return (
                <button
                  key={date}
                  type="button"
                  aria-current={active ? "date" : undefined}
                  onClick={() => {
                    setSelectedDate(date);
                    setMobileView("planner");
                  }}
                  className={cn(
                    "min-w-[4.4rem] snap-start rounded-lg px-3 py-2 text-center outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                    active
                      ? "bg-stone-900 text-white"
                      : "bg-transparent text-muted-foreground hover:bg-stone-100"
                  )}
                >
                  <span className="block text-[0.6875rem] font-medium uppercase tracking-wide">
                    {format(parseISO(date), "EEE")}
                  </span>
                  <span className="mt-0.5 block text-sm font-semibold">
                    {format(parseISO(date), "d")}
                  </span>
                </button>
              );
            })}
          </nav>

          <div className="grid min-h-0 min-w-0 flex-1 gap-3 md:grid-cols-[minmax(0,1fr)_20rem]">
            <section
              aria-label="Seven-day planner"
              className={cn(
                "min-h-0 min-w-0",
                mobileView === "braindump" ? "hidden md:block" : "block"
              )}
            >
              <div className="flex min-h-[calc(100dvh-12rem)] min-w-0 max-w-full gap-3 overflow-x-auto pb-2 md:snap-x">
                {dates.map((date) => {
                  const dayTasks = groups[date] ?? [];
                  return (
                    <DropZone
                      key={date}
                      id={date}
                      label={dateLabels[date] ?? date}
                      className={cn(
                        "min-h-0 w-full max-w-full shrink-0 md:w-[18rem] md:snap-start 2xl:w-[19.5rem]",
                        date === selectedDate ? "block" : "hidden md:block"
                      )}
                    >
                      <DayColumn
                        dateLabel={formatDayLabel(date)}
                        dateDescription={formatDayDescription(date)}
                        tasks={dayTasks}
                        isToday={date === today}
                        readOnly={readOnly}
                        onAddTask={(title) =>
                          createTask({
                            title,
                            priority: "none",
                            plannedDate: date
                          })
                        }
                        renderTask={(task, index) => (
                          <SortableTask
                            key={task.id}
                            task={task as PlannerTask}
                            index={index}
                            group={date}
                            readOnly={readOnly}
                            instructionsId={instructionsId}
                            onToggle={(selectedTask) =>
                              void toggleTask(selectedTask as PlannerTask)
                            }
                            onEdit={(selectedTask) => openEditTask(selectedTask as PlannerTask)}
                          />
                        )}
                        className="h-full min-h-[calc(100dvh-12rem)]"
                      />
                    </DropZone>
                  );
                })}
              </div>
            </section>

            <DropZone
              id={BRAINDUMP_GROUP}
              label="Braindump"
              className={cn(
                "min-h-[calc(100dvh-12rem)] md:sticky md:top-[5.75rem] md:block md:h-[calc(100dvh-7rem)]",
                mobileView === "braindump" ? "block" : "hidden"
              )}
            >
              <BraindumpPanel
                tasks={braindumpTasks}
                readOnly={readOnly}
                onAddTask={(title) =>
                  createTask({
                    title,
                    priority: "none",
                    plannedDate: null
                  })
                }
                renderTask={(task, index) => (
                  <SortableTask
                    key={task.id}
                    task={task as PlannerTask}
                    index={index}
                    group={BRAINDUMP_GROUP}
                    readOnly={readOnly}
                    instructionsId={instructionsId}
                    onToggle={(selectedTask) => void toggleTask(selectedTask as PlannerTask)}
                    onEdit={(selectedTask) => openEditTask(selectedTask as PlannerTask)}
                  />
                )}
                className="h-full min-h-[calc(100dvh-12rem)] md:min-h-0"
              />
            </DropZone>
          </div>
        </main>

        <nav
          aria-label="Mobile navigation"
          className="fixed inset-x-0 bottom-0 z-50 grid h-[4.25rem] grid-cols-3 border-t border-border bg-background/95 px-2 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
        >
          <button
            type="button"
            aria-current={mobileView === "planner" ? "page" : undefined}
            onClick={() => setMobileView("planner")}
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
            onClick={() => setMobileView("braindump")}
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

        <Button
          type="button"
          size="icon-lg"
          aria-label="Create a task"
          onClick={() => openCreateTask(mobileView === "planner" ? selectedDate : null)}
          disabled={readOnly}
          className="fixed bottom-[5.25rem] right-4 z-30 size-12 rounded-full shadow-lg md:hidden"
        >
          <PlusIcon className="size-5" />
        </Button>

        {readOnly ? (
          <button
            type="button"
            onClick={() => setPricingOpen(true)}
            className="fixed bottom-[5.4rem] left-4 z-30 inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-2 text-xs font-medium shadow-md outline-none focus-visible:ring-2 focus-visible:ring-ring md:hidden"
          >
            <SparklesIcon className="size-3.5" aria-hidden="true" />
            Restore access
          </button>
        ) : null}

        <TaskEditorDialog
          key={`${editingTask?.id ?? "new"}:${editorDefaultDate ?? "braindump"}:${
            editorOpen ? "open" : "closed"
          }`}
          open={editorOpen}
          task={editingTask}
          defaultDate={editorDefaultDate}
          dates={dates}
          dateLabels={dateLabels}
          saving={savingTask}
          readOnly={readOnly}
          onOpenChange={setEditorOpen}
          onSave={saveEditor}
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
  ReorderedTask,
  UpdateTaskInput
} from "./planner-types";
