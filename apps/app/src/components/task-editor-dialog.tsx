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
  Input,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
  Textarea
} from "@nunc/ui";
import { type FormEvent, useId, useState } from "react";

import type { CreateTaskInput } from "./planner-types";

type TaskEditorDialogProps = {
  open: boolean;
  task: PlannerTask | null;
  defaultDate: string | null;
  dates: string[];
  dateLabels: Record<string, string>;
  saving: boolean;
  readOnly: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (input: CreateTaskInput) => void | Promise<void>;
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
  dates,
  dateLabels,
  saving,
  readOnly,
  onOpenChange,
  onSave
}: TaskEditorDialogProps) {
  const fieldPrefix = useId();
  const [form, setForm] = useState<TaskFormState>(() => createFormState(task, defaultDate));

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = form.title.trim();
    if (!title || readOnly || saving) return;

    const parsedMinutes = form.plannedMinutes ? Number(form.plannedMinutes) : undefined;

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
    } catch {
      // The planner announces the mutation error and keeps the form open for retry.
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{task ? "Edit task" : "Create a task"}</DialogTitle>
          <DialogDescription>
            Give the task enough shape to make starting easy. You can always refine it later.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(event) => void handleSubmit(event)} className="space-y-5">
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
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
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

            <div className="space-y-2">
              <span id={`${fieldPrefix}-date`} className="block text-sm font-medium">
                Plan for
              </span>
              <Select
                value={form.plannedDate}
                onValueChange={(value) =>
                  setForm((current) => ({
                    ...current,
                    plannedDate: value ?? "braindump"
                  }))
                }
                disabled={readOnly || saving}
              >
                <SelectTrigger aria-labelledby={`${fieldPrefix}-date`} className="w-full min-w-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end">
                  <SelectGroup>
                    <SelectLabel>Destination</SelectLabel>
                    <SelectItem value="braindump">Braindump</SelectItem>
                    {dates.map((date) => (
                      <SelectItem key={date} value={date}>
                        {dateLabels[date]}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={readOnly || saving || !form.title.trim()}>
              {saving ? "Saving…" : task ? "Save changes" : "Create task"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
