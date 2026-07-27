"use client";

import type { PlannerTask, TaskPriority } from "@/lib/planner";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  InlineError,
  Input,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
  Textarea,
  cn
} from "@nunc/ui";
import { Trash2Icon } from "lucide-react";
import { type FormEvent, useId, useState } from "react";

import { errorMessage } from "@/lib/error-message";

import type { CreateTaskInput } from "./planner-types";

type TaskEditorDialogProps = {
  open: boolean;
  task: PlannerTask | null;
  defaultDate: string | null;
  today: string;
  saving: boolean;
  readOnly: boolean;
  error?: string | null;
  onOpenChange: (open: boolean) => void;
  onSave: (input: CreateTaskInput) => void | Promise<void>;
  onDelete?: (task: PlannerTask) => void;
};

type TaskFormState = {
  title: string;
  notes: string;
  plannedMinutes: string;
  priority: TaskPriority;
  plannedDate: string;
};

function createFormState(task: PlannerTask | null, defaultDate: string | null): TaskFormState {
  return {
    title: task?.title ?? "",
    notes: task?.notes ?? "",
    plannedMinutes: task?.plannedMinutes ? String(task.plannedMinutes) : "",
    priority: task?.priority ?? "none",
    plannedDate: task?.plannedDate ?? defaultDate ?? "braindump"
  };
}

export function TaskEditorDialog({
  open,
  task,
  defaultDate,
  today,
  saving,
  readOnly,
  error,
  onOpenChange,
  onSave,
  onDelete
}: TaskEditorDialogProps) {
  const fieldPrefix = useId();
  const [form, setForm] = useState<TaskFormState>(() => createFormState(task, defaultDate));
  const [saveError, setSaveError] = useState<string | null>(null);
  const displayedError = error ?? saveError;

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen && saving) return;
    setSaveError(null);
    onOpenChange(nextOpen);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = form.title.trim();
    if (!title || readOnly || saving) return;

    const parsedMinutes = form.plannedMinutes ? Number(form.plannedMinutes) : undefined;

    setSaveError(null);
    try {
      await onSave({
        title,
        notes: form.notes.trim() || undefined,
        plannedMinutes:
          parsedMinutes && Number.isFinite(parsedMinutes)
            ? Math.min(1_440, Math.max(1, Math.round(parsedMinutes)))
            : undefined,
        priority: form.priority,
        plannedDate: form.plannedDate === "braindump" ? null : form.plannedDate
      });
    } catch (saveFailure) {
      setSaveError(
        errorMessage(
          saveFailure,
          task
            ? "The task could not be updated. Try again."
            : "The task could not be created. Try again."
        )
      );
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange} dismissible={!saving}>
      <DialogContent
        className="max-h-[calc(100dvh-1rem)] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden p-0 sm:max-h-[min(85vh,48rem)] sm:max-w-xl"
        closeButtonDisabled={saving}
      >
        <DialogHeader className="shrink-0 border-b border-border px-5 py-4 pr-14 sm:px-6 sm:py-5 sm:pr-14">
          <DialogTitle>{task ? "Edit task" : "Create a task"}</DialogTitle>
          <DialogDescription>
            <span className="block sm:inline">Give the task enough shape to make</span>{" "}
            <span className="block sm:inline">starting easy. You can always refine it</span>{" "}
            <span className="block sm:inline">later.</span>
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(event) => void handleSubmit(event)} className="flex min-h-0 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4 sm:space-y-5 sm:px-6 sm:py-5">
            <div className="space-y-2">
              <label htmlFor={`${fieldPrefix}-title`} className="text-sm font-medium">
                Task
              </label>
              <Input
                id={`${fieldPrefix}-title`}
                value={form.title}
                onChange={(event) =>
                  setForm((current) => ({ ...current, title: event.currentTarget.value }))
                }
                placeholder="What needs your attention?"
                autoFocus
                required
                maxLength={240}
                disabled={readOnly || saving}
              />
            </div>

            <div className="space-y-2">
              <label htmlFor={`${fieldPrefix}-notes`} className="text-sm font-medium">
                Notes <span className="font-normal text-muted-foreground">optional</span>
              </label>
              <Textarea
                id={`${fieldPrefix}-notes`}
                value={form.notes}
                onChange={(event) =>
                  setForm((current) => ({ ...current, notes: event.currentTarget.value }))
                }
                placeholder="A useful next step, link, or reminder"
                maxLength={2_000}
                disabled={readOnly || saving}
                className="min-h-20 sm:min-h-24"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <label htmlFor={`${fieldPrefix}-duration`} className="text-sm font-medium">
                  Minutes
                </label>
                <Input
                  id={`${fieldPrefix}-duration`}
                  type="number"
                  min={1}
                  max={1_440}
                  inputMode="numeric"
                  value={form.plannedMinutes}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      plannedMinutes: event.currentTarget.value
                    }))
                  }
                  placeholder="30"
                  disabled={readOnly || saving}
                />
              </div>

              <div className="space-y-2">
                <span id={`${fieldPrefix}-priority`} className="block text-sm font-medium">
                  Priority
                </span>
                <Select
                  value={form.priority}
                  onValueChange={(value) =>
                    setForm((current) => ({ ...current, priority: value as TaskPriority }))
                  }
                  disabled={readOnly || saving}
                >
                  <SelectTrigger
                    aria-labelledby={`${fieldPrefix}-priority`}
                    className="w-full min-w-0"
                  >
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

            <fieldset className="space-y-3">
              <legend className="text-sm font-medium">Plan for</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                <Button
                  type="button"
                  variant={form.plannedDate === "braindump" ? "default" : "outline"}
                  aria-pressed={form.plannedDate === "braindump"}
                  disabled={readOnly || saving}
                  onClick={() => setForm((current) => ({ ...current, plannedDate: "braindump" }))}
                >
                  Braindump
                </Button>
                <Button
                  type="button"
                  variant={form.plannedDate !== "braindump" ? "default" : "outline"}
                  aria-pressed={form.plannedDate !== "braindump"}
                  disabled={readOnly || saving}
                  onClick={() =>
                    setForm((current) => ({
                      ...current,
                      plannedDate:
                        current.plannedDate === "braindump"
                          ? (defaultDate ?? today)
                          : current.plannedDate
                    }))
                  }
                >
                  Calendar date
                </Button>
              </div>
              {form.plannedDate !== "braindump" ? (
                <div className="space-y-2">
                  <label htmlFor={`${fieldPrefix}-date`} className="text-sm text-muted-foreground">
                    Date
                  </label>
                  <Input
                    id={`${fieldPrefix}-date`}
                    type="date"
                    value={form.plannedDate}
                    required
                    disabled={readOnly || saving}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        plannedDate: event.currentTarget.value
                      }))
                    }
                  />
                </div>
              ) : null}
            </fieldset>

            {readOnly ? (
              <p className="text-sm text-muted-foreground">
                Task changes and deletion are unavailable while the planner is read-only.
              </p>
            ) : null}

            {displayedError ? <InlineError>{displayedError}</InlineError> : null}
          </div>

          <DialogFooter
            className={cn(
              "shrink-0 flex-col border-t border-border bg-background px-4 py-3 sm:flex-row sm:px-6 sm:py-4",
              task && onDelete ? "sm:justify-between" : "sm:justify-end"
            )}
          >
            {task && onDelete ? (
              <Button
                type="button"
                variant="destructive"
                disabled={readOnly || saving}
                onClick={() => onDelete(task)}
                className="w-full sm:w-auto"
              >
                <Trash2Icon />
                Delete
              </Button>
            ) : null}
            <div className="flex w-full gap-2 sm:w-auto">
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => handleOpenChange(false)}
                className="flex-1 sm:flex-none"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={readOnly || saving || !form.title.trim()}
                className="flex-1 sm:flex-none"
              >
                {saving ? "Saving…" : task ? "Save changes" : "Create task"}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
