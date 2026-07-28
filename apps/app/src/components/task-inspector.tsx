"use client";

import { errorMessage } from "@/lib/error-message";
import { BRAINDUMP_GROUP, taskGroup, type PlannerTask, type TaskPriority } from "@/lib/planner";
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
  Textarea,
  type TaskDayOption
} from "@nunc/ui";
import { ArrowLeftIcon, LoaderCircleIcon, Trash2Icon, XIcon } from "lucide-react";
import { type KeyboardEvent, useId, useRef, useState } from "react";

import type { UpdateTaskInput } from "./planner-types";

type TaskInspectorProps = {
  task: PlannerTask;
  dayOptions: TaskDayOption[];
  readOnly: boolean;
  planningDisabled?: boolean;
  onClose: () => void;
  onUpdate: (task: PlannerTask, values: UpdateTaskInput) => Promise<void>;
  onMove: (task: PlannerTask, destination: string | null) => Promise<void>;
  onDelete: (task: PlannerTask) => void;
};

type TaskInspectorDraft = {
  title: string;
  notes: string;
  plannedMinutes: string;
  priority: TaskPriority;
  placementGroup: string | null;
};

type TaskInspectorField = keyof TaskInspectorDraft;

type TaskInspectorSaveError = {
  field: TaskInspectorField;
  message: string;
};

function createDraft(task: PlannerTask): TaskInspectorDraft {
  return {
    title: task.title,
    notes: task.notes ?? "",
    plannedMinutes:
      task.plannedMinutes === undefined || task.plannedMinutes === null
        ? ""
        : String(task.plannedMinutes),
    priority: task.priority,
    placementGroup: taskGroup(task) === BRAINDUMP_GROUP ? null : taskGroup(task)
  };
}

function TaskInspector({
  task,
  dayOptions,
  readOnly,
  planningDisabled = false,
  onClose,
  onUpdate,
  onMove,
  onDelete
}: TaskInspectorProps) {
  const fieldPrefix = useId();
  const titleId = `${fieldPrefix}-title`;
  const notesId = `${fieldPrefix}-notes`;
  const minutesId = `${fieldPrefix}-minutes`;
  const priorityLabelId = `${fieldPrefix}-priority-label`;
  const inspectorTitleId = `${fieldPrefix}-inspector-title`;
  const [committedDraft, setCommittedDraft] = useState(() => createDraft(task));
  const committedDraftRef = useRef(committedDraft);
  const [draft, setDraft] = useState(() => createDraft(task));
  const [pendingOperations, setPendingOperations] = useState(0);
  const [saveError, setSaveError] = useState<TaskInspectorSaveError | null>(null);
  const [hasSaved, setHasSaved] = useState(false);
  const saving = pendingOperations > 0;
  const dirty =
    draft.title !== committedDraft.title ||
    draft.notes !== committedDraft.notes ||
    draft.plannedMinutes !== committedDraft.plannedMinutes ||
    draft.priority !== committedDraft.priority ||
    draft.placementGroup !== committedDraft.placementGroup;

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
        message: errorMessage(saveFailure, "The task could not be updated. Try again.")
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

  async function savePlannedMinutes(value: string) {
    const trimmedValue = value.trim();
    const parsedValue = trimmedValue ? Number(trimmedValue) : null;

    if (parsedValue !== null && !Number.isFinite(parsedValue)) {
      setSaveError({
        field: "plannedMinutes",
        message: "Planned minutes must be a number between 1 and 1,440."
      });
      setHasSaved(false);
      return;
    }

    const plannedMinutes =
      parsedValue === null ? null : Math.min(1_440, Math.max(1, Math.round(parsedValue)));
    const normalizedValue = plannedMinutes === null ? "" : String(plannedMinutes);

    setDraft((current) => ({ ...current, plannedMinutes: normalizedValue }));
    if (normalizedValue === committedDraftRef.current.plannedMinutes) return;

    await saveUpdate("plannedMinutes", { plannedMinutes }, (current): TaskInspectorDraft => ({
      ...current,
      plannedMinutes: normalizedValue
    }));
  }

  async function savePriority(priority: TaskPriority) {
    if (priority === draft.priority && priority === committedDraftRef.current.priority) return;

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
      setSaveError({
        field: "placementGroup",
        message: errorMessage(moveFailure, "The task date could not be changed. Try again.")
      });
      throw moveFailure;
    } finally {
      finishSave();
    }
  }

  function blurOnEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      event.currentTarget.blur();
    }
  }

  function handleTitleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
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
    : saveError
      ? "Changes not saved"
      : saving
        ? "Saving…"
        : dirty
          ? "Unsaved changes"
          : hasSaved
            ? "Saved"
            : "Changes save automatically";

  return (
    <aside
      data-task-inspector
      aria-labelledby={inspectorTitleId}
      className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-background"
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

        <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-1">
          <div className="space-y-2">
            <label htmlFor={minutesId} className="text-sm font-medium">
              Planned minutes
            </label>
            <Input
              id={minutesId}
              type="number"
              min={1}
              max={1_440}
              inputMode="numeric"
              value={draft.plannedMinutes}
              placeholder="30"
              disabled={readOnly}
              onChange={(event) => {
                const plannedMinutes = event.currentTarget.value;
                setDraft((current) => ({
                  ...current,
                  plannedMinutes
                }));
                clearFieldError("plannedMinutes");
                setHasSaved(false);
              }}
              onBlur={(event) => void savePlannedMinutes(event.currentTarget.value)}
              onKeyDown={blurOnEnter}
            />
          </div>

          <div className="space-y-2">
            <span id={priorityLabelId} className="block text-sm font-medium">
              Priority
            </span>
            <Select
              value={draft.priority}
              disabled={readOnly}
              onValueChange={(value) => {
                if (value) void savePriority(value as TaskPriority);
              }}
            >
              <SelectTrigger aria-labelledby={priorityLabelId} className="w-full min-w-0">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="start">
                <SelectGroup>
                  <SelectLabel>Priority</SelectLabel>
                  <SelectItem value="none">No priority</SelectItem>
                  <SelectItem value="low">Low</SelectItem>
                  <SelectItem value="medium">Medium</SelectItem>
                  <SelectItem value="high">High</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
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
        </div>

        {readOnly ? (
          <p className="text-sm leading-6 text-muted-foreground">
            Task changes and deletion are unavailable while the planner is read-only.
          </p>
        ) : null}

        {saveError ? <InlineError>{saveError.message}</InlineError> : null}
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
          data-task-inspector-delete
          type="button"
          size="sm"
          variant="ghost"
          disabled={readOnly}
          onClick={() => onDelete(task)}
          className="text-error-foreground hover:bg-error-surface hover:text-error-foreground"
        >
          <Trash2Icon aria-hidden="true" />
          Delete task
        </Button>
      </footer>
    </aside>
  );
}

export { TaskInspector };
export type { TaskInspectorProps };
