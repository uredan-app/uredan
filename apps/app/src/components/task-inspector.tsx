"use client";

import { errorMessage } from "@/lib/error-message";
import { BRAINDUMP_GROUP, taskGroup, type PlannerTask, type TaskPriority } from "@/lib/planner";
import { taskSystemConflictMessage } from "@/lib/task-system-request";
import {
  Button,
  InlineError,
  Input,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
  TaskDayPicker,
  TaskDurationPicker,
  TaskListIcon,
  TaskPriorityPicker,
  Textarea,
  type TaskDayOption,
  type TaskListIconName
} from "@uredan/ui";
import { ArrowLeftIcon, LoaderCircleIcon, Trash2Icon, XIcon } from "lucide-react";
import { type KeyboardEvent, useId, useRef, useState } from "react";

import type { UpdateTaskInput } from "./planner-types";
import { TaskAdvancedProperties } from "./task-advanced-properties";

type TaskInspectorProps = {
  task: PlannerTask;
  today: string;
  timeZone: string;
  mode: "mock" | "live";
  online: boolean;
  dayOptions: TaskDayOption[];
  dueDayOptions: TaskDayOption[];
  listOptions: Array<{ id: string; name: string; icon: TaskListIconName | null }>;
  readOnly: boolean;
  planningDisabled?: boolean;
  planningDisabledReason?: string;
  prepareTask?: (task: PlannerTask) => Promise<PlannerTask>;
  onSuggestDuration?: () => Promise<number>;
  onSuggestLabels?: () => Promise<readonly string[]>;
  onClose: () => void;
  onUpdate: (task: PlannerTask, values: UpdateTaskInput) => Promise<void>;
  onMove: (task: PlannerTask, destination: string | null) => Promise<void>;
  onSetDue: (task: PlannerTask, dueDate: string | null, dueTime: string | null) => Promise<void>;
  onAssignList: (task: PlannerTask, listId: string | null) => Promise<void>;
  onAdvancedMetadataChange: (
    taskId: string,
    values: Partial<
      Pick<
        PlannerTask,
        "version" | "checklistProgress" | "labels" | "labelIds" | "recurrenceStatus" | "reminder"
      >
    >
  ) => void;
  onDelete: (task: PlannerTask) => void | Promise<void>;
};

type TaskInspectorDraft = {
  title: string;
  notes: string;
  plannedMinutes: string;
  priority: TaskPriority;
  listId: string | null;
  placementGroup: string | null;
  dueDate: string | null;
  dueTime: string;
};

type TaskInspectorField = keyof TaskInspectorDraft;

type TaskInspectorSaveError = {
  field: TaskInspectorField;
  message: string;
};

function taskInspectorError(error: unknown, fallback: string): string {
  return (
    taskSystemConflictMessage(error, { draftPreserved: true }) ?? errorMessage(error, fallback)
  );
}

function createDraft(task: PlannerTask): TaskInspectorDraft {
  return {
    title: task.title,
    notes: task.notes ?? "",
    plannedMinutes:
      task.plannedMinutes === undefined || task.plannedMinutes === null
        ? ""
        : String(task.plannedMinutes),
    priority: task.priority,
    listId: task.listId ?? null,
    placementGroup: taskGroup(task) === BRAINDUMP_GROUP ? null : taskGroup(task),
    dueDate: task.dueDate ?? null,
    dueTime: task.dueTime ?? ""
  };
}

function TaskInspector({
  task,
  today,
  timeZone,
  mode,
  online,
  dayOptions,
  dueDayOptions,
  listOptions,
  readOnly,
  planningDisabled = false,
  planningDisabledReason,
  prepareTask,
  onSuggestDuration,
  onSuggestLabels,
  onClose,
  onUpdate,
  onMove,
  onSetDue,
  onAssignList,
  onAdvancedMetadataChange,
  onDelete
}: TaskInspectorProps) {
  const fieldPrefix = useId();
  const titleId = `${fieldPrefix}-title`;
  const notesId = `${fieldPrefix}-notes`;
  const inspectorTitleId = `${fieldPrefix}-inspector-title`;
  const [committedDraft, setCommittedDraft] = useState(() => createDraft(task));
  const committedDraftRef = useRef(committedDraft);
  const [draft, setDraft] = useState(() => createDraft(task));
  const [pendingOperations, setPendingOperations] = useState(0);
  const [saveError, setSaveError] = useState<TaskInspectorSaveError | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const selectedList = listOptions.find(({ id }) => id === draft.listId);
  const [hasSaved, setHasSaved] = useState(false);
  const dueTimeSavedBeforeBlurRef = useRef(false);
  const saving = pendingOperations > 0 || deletePending;
  const dirty =
    draft.title !== committedDraft.title ||
    draft.notes !== committedDraft.notes ||
    draft.plannedMinutes !== committedDraft.plannedMinutes ||
    draft.priority !== committedDraft.priority ||
    draft.listId !== committedDraft.listId ||
    draft.placementGroup !== committedDraft.placementGroup ||
    draft.dueDate !== committedDraft.dueDate ||
    draft.dueTime !== committedDraft.dueTime;

  function clearFieldError(field: TaskInspectorField) {
    setSaveError((current) => (current?.field === field ? null : current));
  }

  function beginSave(field: TaskInspectorField) {
    setPendingOperations((current) => current + 1);
    clearFieldError(field);
    setHasSaved(false);
  }

  function finishSave() {
    setPendingOperations((current) => Math.max(0, current - 1));
  }

  async function saveUpdate(
    field: TaskInspectorField,
    values: UpdateTaskInput,
    commit: (current: TaskInspectorDraft) => TaskInspectorDraft
  ): Promise<boolean> {
    if (readOnly) return false;

    beginSave(field);
    try {
      await onUpdate(task, values);
      const nextCommittedDraft = commit(committedDraftRef.current);
      committedDraftRef.current = nextCommittedDraft;
      setCommittedDraft(nextCommittedDraft);
      clearFieldError(field);
      setHasSaved(true);
      return true;
    } catch (saveFailure) {
      setSaveError({
        field,
        message: taskInspectorError(saveFailure, "The task could not be updated. Try again.")
      });
      return false;
    } finally {
      finishSave();
    }
  }

  async function saveTitle(value: string) {
    const title = value.trim();

    if (!title) {
      setSaveError({ field: "title", message: "A task needs a title." });
      setHasSaved(false);
      return;
    }

    setDraft((current) => ({ ...current, title }));
    if (title === committedDraftRef.current.title) return;

    await saveUpdate("title", { title }, (current): TaskInspectorDraft => ({
      ...current,
      title
    }));
  }

  async function saveNotes(value: string) {
    const notes = value.trim();
    setDraft((current) => ({ ...current, notes }));
    if (notes === committedDraftRef.current.notes) return;

    await saveUpdate("notes", { notes: notes || null }, (current): TaskInspectorDraft => ({
      ...current,
      notes
    }));
  }

  async function savePlannedMinutes(value: string): Promise<boolean> {
    const trimmedValue = value.trim();
    const parsedValue = trimmedValue ? Number(trimmedValue) : null;

    if (parsedValue !== null && !Number.isFinite(parsedValue)) {
      setSaveError({
        field: "plannedMinutes",
        message: "Planned minutes must be a number between 1 and 1,440."
      });
      setHasSaved(false);
      return false;
    }

    const plannedMinutes =
      parsedValue === null ? null : Math.min(1_440, Math.max(1, Math.round(parsedValue)));
    const normalizedValue = plannedMinutes === null ? "" : String(plannedMinutes);

    setDraft((current) => ({ ...current, plannedMinutes: normalizedValue }));
    if (normalizedValue === committedDraftRef.current.plannedMinutes) return true;

    return saveUpdate("plannedMinutes", { plannedMinutes }, (current): TaskInspectorDraft => ({
      ...current,
      plannedMinutes: normalizedValue
    }));
  }

  async function savePriority(priority: TaskPriority): Promise<boolean> {
    if (priority === draft.priority && priority === committedDraftRef.current.priority) return true;

    setDraft((current) => ({ ...current, priority }));
    const saved = await saveUpdate("priority", { priority }, (current): TaskInspectorDraft => ({
      ...current,
      priority
    }));

    if (!saved) {
      setDraft((current) =>
        current.priority === priority
          ? { ...current, priority: committedDraftRef.current.priority }
          : current
      );
    }
    return saved;
  }

  async function moveTask(destination: string | null) {
    if (readOnly || destination === committedDraftRef.current.placementGroup) return;

    const previousDestination = committedDraftRef.current.placementGroup;
    setDraft((current) => ({ ...current, placementGroup: destination }));
    beginSave("placementGroup");

    try {
      await onMove(task, destination);
      const nextCommittedDraft = { ...committedDraftRef.current, placementGroup: destination };
      committedDraftRef.current = nextCommittedDraft;
      setCommittedDraft(nextCommittedDraft);
      clearFieldError("placementGroup");
      setHasSaved(true);
    } catch (moveFailure) {
      setDraft((current) =>
        current.placementGroup === destination
          ? { ...current, placementGroup: previousDestination }
          : current
      );
      throw moveFailure;
    } finally {
      finishSave();
    }
  }

  async function assignList(listId: string | null) {
    if (readOnly || listId === committedDraftRef.current.listId) return;
    const previousListId = committedDraftRef.current.listId;
    setDraft((current) => ({ ...current, listId }));
    beginSave("listId");

    try {
      await onAssignList(task, listId);
      const nextCommittedDraft = { ...committedDraftRef.current, listId };
      committedDraftRef.current = nextCommittedDraft;
      setCommittedDraft(nextCommittedDraft);
      clearFieldError("listId");
      setHasSaved(true);
    } catch (assignFailure) {
      setDraft((current) =>
        current.listId === listId ? { ...current, listId: previousListId } : current
      );
      setSaveError({
        field: "listId",
        message: taskInspectorError(assignFailure, "The task List could not be changed. Try again.")
      });
      throw assignFailure;
    } finally {
      finishSave();
    }
  }

  async function saveDue(dueDate: string | null, dueTime: string | null): Promise<void> {
    if (readOnly) return;
    const normalizedTime = dueDate ? dueTime : null;
    if (
      dueDate === committedDraftRef.current.dueDate &&
      (normalizedTime ?? "") === committedDraftRef.current.dueTime
    ) {
      return;
    }

    beginSave("dueDate");
    try {
      await onSetDue(task, dueDate, normalizedTime);
      const nextCommittedDraft = {
        ...committedDraftRef.current,
        dueDate,
        dueTime: normalizedTime ?? ""
      };
      committedDraftRef.current = nextCommittedDraft;
      setCommittedDraft(nextCommittedDraft);
      setDraft((current) => ({
        ...current,
        dueDate,
        dueTime: normalizedTime ?? ""
      }));
      clearFieldError("dueDate");
      clearFieldError("dueTime");
      setHasSaved(true);
    } catch (dueFailure) {
      setDraft((current) => ({
        ...current,
        dueDate: committedDraftRef.current.dueDate,
        dueTime: committedDraftRef.current.dueTime
      }));
      setSaveError({
        field: "dueDate",
        message: taskInspectorError(dueFailure, "The due date could not be changed. Try again.")
      });
      throw dueFailure;
    } finally {
      finishSave();
    }
  }

  async function saveDueTime(value: string): Promise<void> {
    if (!draft.dueDate) return;
    if (value && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
      setSaveError({
        field: "dueTime",
        message: "Due time must use a valid 24-hour time."
      });
      return;
    }
    await saveDue(draft.dueDate, value || null);
  }

  async function moveToTrash(): Promise<void> {
    if (readOnly || deletePending) return;

    setDeleteError(null);
    setDeletePending(true);
    try {
      await onDelete(task);
    } catch (deleteFailure) {
      setDeleteError(
        taskInspectorError(deleteFailure, "The task could not be moved to Trash. Try again.")
      );
    } finally {
      setDeletePending(false);
    }
  }

  function blurOnEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      event.currentTarget.blur();
    }
  }

  function handleDueTimeKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Tab") {
      dueTimeSavedBeforeBlurRef.current = true;
      void saveDueTime(event.currentTarget.value).catch(() => undefined);
      return;
    }
    blurOnEnter(event);
  }

  function handleTitleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setDraft((current) => ({
        ...current,
        title: committedDraftRef.current.title
      }));
      clearFieldError("title");
      setHasSaved(false);
      return;
    }

    blurOnEnter(event);
  }

  const status = readOnly
    ? "Read only"
    : deleteError
      ? "Task not moved"
      : saveError
        ? "Changes not saved"
        : saving
          ? deletePending
            ? "Moving to Trash…"
            : "Saving…"
          : dirty
            ? "Unsaved changes"
            : hasSaved
              ? "Saved"
              : "Changes save automatically";

  return (
    <aside
      data-task-inspector
      aria-labelledby={inspectorTitleId}
      className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-background"
    >
      <header className="flex min-h-16 items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 id={inspectorTitleId} className="text-sm font-semibold">
            Task details
          </h2>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{task.title}</p>
        </div>
        <Button data-task-inspector-close type="button" size="sm" variant="ghost" onClick={onClose}>
          <ArrowLeftIcon className="md:hidden" aria-hidden="true" />
          <XIcon className="hidden md:block" aria-hidden="true" />
          <span className="md:hidden">Back</span>
          <span className="hidden md:inline">Close</span>
        </Button>
      </header>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-4">
        <div className="space-y-2">
          <label htmlFor={titleId} className="text-sm font-medium">
            Task
          </label>
          <Input
            id={titleId}
            value={draft.title}
            maxLength={240}
            disabled={readOnly}
            aria-invalid={!draft.title.trim() || undefined}
            onChange={(event) => {
              const title = event.currentTarget.value;
              setDraft((current) => ({ ...current, title }));
              clearFieldError("title");
              setHasSaved(false);
            }}
            onBlur={(event) => void saveTitle(event.currentTarget.value)}
            onKeyDown={handleTitleKeyDown}
          />
        </div>

        <div className="space-y-2">
          <label htmlFor={notesId} className="text-sm font-medium">
            Notes <span className="font-normal text-muted-foreground">optional</span>
          </label>
          <Textarea
            id={notesId}
            value={draft.notes}
            maxLength={2_000}
            disabled={readOnly}
            placeholder="A useful next step, link, or reminder"
            className="min-h-28"
            onChange={(event) => {
              const notes = event.currentTarget.value;
              setDraft((current) => ({ ...current, notes }));
              clearFieldError("notes");
              setHasSaved(false);
            }}
            onBlur={(event) => void saveNotes(event.currentTarget.value)}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <span className="block text-sm font-medium">Planned time</span>
            <TaskDurationPicker
              value={draft.plannedMinutes ? Number(draft.plannedMinutes) : null}
              disabled={readOnly}
              trigger="field"
              taskTitle={task.title}
              onSuggest={onSuggestDuration}
              selectionErrorMessage="The planned time could not be changed. Try again."
              onSelect={async (plannedMinutes) => {
                const saved = await savePlannedMinutes(
                  plannedMinutes === null ? "" : String(plannedMinutes)
                );
                if (!saved) throw new Error("Planned time was not saved.");
              }}
            />
          </div>

          <div className="space-y-2">
            <span className="block text-sm font-medium">Priority</span>
            <TaskPriorityPicker
              value={draft.priority}
              disabled={readOnly}
              trigger="field"
              taskTitle={task.title}
              selectionErrorMessage="The priority could not be changed. Try again."
              onSelect={async (priority) => {
                const saved = await savePriority(priority);
                if (!saved) throw new Error("Priority was not saved.");
              }}
            />
          </div>
        </div>

        <div className="space-y-2">
          <span className="block text-sm font-medium">List</span>
          <Select
            value={draft.listId ?? "none"}
            disabled={readOnly}
            onValueChange={(value) => {
              if (value) {
                void assignList(value === "none" ? null : value).catch(() => undefined);
              }
            }}
          >
            <SelectTrigger aria-label="Task List" className="w-full min-w-0">
              <SelectValue>
                {selectedList ? (
                  <span className="flex min-w-0 items-center gap-2">
                    <TaskListIcon icon={selectedList.icon} />
                    <span className="truncate">{selectedList.name}</span>
                  </span>
                ) : draft.listId === null ? (
                  "No list"
                ) : (
                  "Unavailable list"
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectContent align="start">
              <SelectGroup>
                <SelectLabel>List</SelectLabel>
                <SelectItem value="none">
                  <span className="flex items-center gap-2">
                    <TaskListIcon variant="none" />
                    No list
                  </span>
                </SelectItem>
                {listOptions.map((list) => (
                  <SelectItem key={list.id} value={list.id}>
                    <span className="flex items-center gap-2">
                      <TaskListIcon icon={list.icon} />
                      {list.name}
                    </span>
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          <span className="block text-sm font-medium">Plan for</span>
          <TaskDayPicker
            value={draft.placementGroup}
            options={dayOptions}
            disabled={readOnly || planningDisabled}
            triggerLabel="Change task date"
            onSelect={moveTask}
          />
          {planningDisabled && planningDisabledReason ? (
            <p className="text-xs leading-5 text-muted-foreground">{planningDisabledReason}</p>
          ) : null}
        </div>

        <div className="space-y-2">
          <span className="block text-sm font-medium">
            Due <span className="font-normal text-muted-foreground">optional</span>
          </span>
          <TaskDayPicker
            value={draft.dueDate}
            options={dueDayOptions}
            disabled={readOnly}
            triggerLabel="Set due date"
            title="Set due date"
            customDateLabel="Choose a due date"
            selectionErrorMessage="The due date could not be changed. Try again."
            onSelect={(dueDate) => saveDue(dueDate, dueDate ? draft.dueTime || null : null)}
          />
          {draft.dueDate ? (
            <div className="space-y-2">
              <label htmlFor={`${fieldPrefix}-due-time`} className="text-xs text-muted-foreground">
                Due time
              </label>
              <Input
                id={`${fieldPrefix}-due-time`}
                type="time"
                value={draft.dueTime}
                disabled={readOnly}
                onChange={(event) => {
                  const dueTime = event.currentTarget.value;
                  setDraft((current) => ({ ...current, dueTime }));
                  clearFieldError("dueTime");
                  setHasSaved(false);
                }}
                onBlur={(event) => {
                  if (dueTimeSavedBeforeBlurRef.current) {
                    dueTimeSavedBeforeBlurRef.current = false;
                    return;
                  }
                  void saveDueTime(event.currentTarget.value).catch(() => undefined);
                }}
                onKeyDown={handleDueTimeKeyDown}
              />
            </div>
          ) : null}
        </div>

        <TaskAdvancedProperties
          task={task}
          today={today}
          timeZone={timeZone}
          mode={mode}
          readOnly={readOnly}
          online={online}
          prepareTask={prepareTask}
          onSuggestLabels={onSuggestLabels}
          onTaskMetadataChange={onAdvancedMetadataChange}
        />

        {readOnly ? (
          <p className="text-sm leading-6 text-muted-foreground">
            Task changes and moving to Trash are unavailable while the planner is read-only.
          </p>
        ) : null}

        {saveError ? <InlineError>{saveError.message}</InlineError> : null}
        {deleteError ? <InlineError>{deleteError}</InlineError> : null}
      </div>

      <footer className="flex items-center justify-between gap-3 border-t border-border px-4 py-3">
        <p
          role={saving ? "status" : undefined}
          aria-live="polite"
          className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
        >
          {saving ? (
            <LoaderCircleIcon
              className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
          ) : null}
          <span className="truncate">{status}</span>
        </p>
        <Button
          data-task-inspector-trash
          type="button"
          size="sm"
          variant="ghost"
          disabled={readOnly || deletePending}
          onClick={() => void moveToTrash()}
          className="text-error-foreground hover:bg-error-surface hover:text-error-foreground"
        >
          <Trash2Icon aria-hidden="true" />
          {deletePending ? "Moving…" : "Move to Trash"}
        </Button>
      </footer>
    </aside>
  );
}

export { TaskInspector };
export type { TaskInspectorProps };
