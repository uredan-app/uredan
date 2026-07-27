"use client";

import { errorMessage } from "@/lib/error-message";
import { BRAINDUMP_GROUP, type PlannerTask } from "@/lib/planner";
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
  SelectValue
} from "@nunc/ui";
import { addDays, format, parseISO } from "date-fns";
import { type FormEvent, useId, useMemo, useState } from "react";

export type TaskMoveDestination = {
  plannedDate: string | null;
  relativeTaskId?: string;
  placement?: "before" | "after";
};

type TaskMoveDialogProps = {
  open: boolean;
  task: PlannerTask | null;
  tasks: PlannerTask[];
  today: string;
  error?: string | null;
  onOpenChange: (open: boolean) => void;
  onMove: (task: PlannerTask, destination: TaskMoveDestination) => void | Promise<void>;
};

function destinationValue(task: PlannerTask | null, today: string): string {
  return task?.plannedDate ?? today;
}

export function TaskMoveDialog({
  open,
  task,
  tasks,
  today,
  error,
  onOpenChange,
  onMove
}: TaskMoveDialogProps) {
  const fieldId = useId();
  const [plannedDate, setPlannedDate] = useState(() => destinationValue(task, today));
  const [position, setPosition] = useState("end");
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const displayedError = error ?? moveError;
  const destinationTasks = useMemo(
    () =>
      tasks
        .filter(
          (candidate) =>
            candidate.id !== task?.id &&
            (candidate.plannedDate ?? BRAINDUMP_GROUP) ===
              (plannedDate === BRAINDUMP_GROUP ? BRAINDUMP_GROUP : plannedDate)
        )
        .sort((left, right) => left.sortKey - right.sortKey),
    [plannedDate, task?.id, tasks]
  );
  const tomorrow = format(addDays(parseISO(today), 1), "yyyy-MM-dd");

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen && moving) return;
    setMoveError(null);
    onOpenChange(nextOpen);
  }

  async function move(destination: TaskMoveDestination) {
    if (!task || moving) return;
    setMoveError(null);
    setMoving(true);
    try {
      await onMove(task, destination);
    } catch (moveFailure) {
      setMoveError(errorMessage(moveFailure, "The task could not be moved. Try again."));
    } finally {
      setMoving(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!plannedDate) return;
    const [placement, relativeTaskId] = position.split(":");
    await move({
      plannedDate: plannedDate === BRAINDUMP_GROUP ? null : plannedDate,
      relativeTaskId: relativeTaskId || undefined,
      placement: placement === "before" || placement === "after" ? placement : undefined
    });
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange} dismissible={!moving}>
      <DialogContent className="sm:max-w-lg" closeButtonDisabled={moving}>
        <DialogHeader>
          <DialogTitle>Move task</DialogTitle>
          <DialogDescription>
            Choose a destination and exact position without dragging
            {task ? ` “${task.title}”` : " this task"}.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-2 sm:grid-cols-3">
          <Button
            type="button"
            variant="outline"
            disabled={!task || moving}
            onClick={() => void move({ plannedDate: today })}
          >
            Today
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!task || moving}
            onClick={() => void move({ plannedDate: tomorrow })}
          >
            Tomorrow
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!task || moving}
            onClick={() => void move({ plannedDate: null })}
          >
            Braindump
          </Button>
        </div>

        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <div className="space-y-2">
            <label htmlFor={`${fieldId}-date`} className="text-sm font-medium">
              Calendar date
            </label>
            <Input
              id={`${fieldId}-date`}
              type="date"
              value={plannedDate === BRAINDUMP_GROUP ? "" : plannedDate}
              disabled={!task || moving}
              required
              onChange={(event) => {
                setPlannedDate(event.currentTarget.value);
                setPosition("end");
                setMoveError(null);
              }}
            />
          </div>

          <div className="space-y-2">
            <span id={`${fieldId}-position`} className="block text-sm font-medium">
              Position
            </span>
            <Select
              value={position}
              onValueChange={(value) => {
                setPosition(value ?? "end");
                setMoveError(null);
              }}
              disabled={!task || moving}
            >
              <SelectTrigger aria-labelledby={`${fieldId}-position`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="start">
                <SelectGroup>
                  <SelectLabel>Place task</SelectLabel>
                  <SelectItem value="end">At the end</SelectItem>
                  {destinationTasks.flatMap((candidate) => [
                    <SelectItem key={`before:${candidate.id}`} value={`before:${candidate.id}`}>
                      Before {candidate.title}
                    </SelectItem>,
                    <SelectItem key={`after:${candidate.id}`} value={`after:${candidate.id}`}>
                      After {candidate.title}
                    </SelectItem>
                  ])}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          {displayedError ? <InlineError>{displayedError}</InlineError> : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={moving}
              onClick={() => handleOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!task || moving || !plannedDate}>
              {moving ? "Moving…" : "Move task"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
