"use client";

import { ArrowDownIcon, ArrowUpIcon, CheckIcon, InboxIcon, RotateCcwIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "./dialog";
import { InlineError } from "./inline-error";
import { formatPlannedDuration, TaskDurationPicker } from "./task-property-controls";

export const dailyPlanningSteps = ["review", "choose", "estimate", "balance", "order"] as const;
export type DailyPlanningStep = (typeof dailyPlanningSteps)[number];

export type DailyPlanningRitualTask = {
  id: string;
  title: string;
  plannedMinutes: number | null;
  rolloverCount: number;
  completed?: boolean;
  source: "today" | "braindump";
};

export type DailyPlanningRitualProps = {
  open: boolean;
  step: DailyPlanningStep;
  completed: boolean;
  capacityMinutes: number;
  tasks: readonly DailyPlanningRitualTask[];
  busy?: boolean;
  readOnly?: boolean;
  braindumpPartial?: boolean;
  error?: string | null;
  onOpenChange: (open: boolean) => void;
  onChangeStep: (step: DailyPlanningStep) => void | Promise<void>;
  onFinish: () => void | Promise<void>;
  onAddToToday: (taskId: string) => void | Promise<void>;
  onMoveToBraindump: (taskId: string) => void | Promise<void>;
  onSetDuration: (taskId: string, minutes: number | null) => void | Promise<void>;
  onMoveTask: (taskId: string, direction: "up" | "down") => void | Promise<void>;
};

const stepContent: Record<
  DailyPlanningStep,
  { eyebrow: string; title: string; description: string }
> = {
  review: {
    eyebrow: "Review unfinished work",
    title: "Start with what carried forward",
    description:
      "Notice what rolled into today before choosing anything else. Nothing changes in this step."
  },
  choose: {
    eyebrow: "Choose today's work",
    title: "Pull in what belongs today",
    description: "Add from Braindump or return work that no longer belongs on today's plan."
  },
  estimate: {
    eyebrow: "Estimate the day",
    title: "Add the time you expect to need",
    description: "Use rough planned times. You can change these estimates at any point."
  },
  balance: {
    eyebrow: "Make room",
    title: "Compare the plan with your capacity",
    description:
      "Capacity is a planning aid, not a score. Keep an intentional overage or move work out."
  },
  order: {
    eyebrow: "Order the day",
    title: "Put the work in a useful sequence",
    description:
      "Arrange today's tasks in the order you want to approach them, then finish planning."
  }
};

function taskRow(task: DailyPlanningRitualTask, actions?: React.ReactNode) {
  return (
    <li
      key={task.id}
      className="flex min-h-12 items-center gap-3 rounded-md border border-border bg-card px-3 py-2"
    >
      <div className="min-w-0 flex-1">
        <p
          className={cn(
            "truncate text-sm font-medium",
            task.completed && "line-through opacity-65"
          )}
        >
          {task.title}
        </p>
        <p className="text-xs text-muted-foreground">
          {task.plannedMinutes
            ? formatPlannedDuration(task.plannedMinutes, "long")
            : "No planned time"}
        </p>
      </div>
      {actions}
    </li>
  );
}

function EmptyStep({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-40 place-content-center rounded-lg border border-dashed border-border p-6 text-center text-sm leading-6 text-muted-foreground">
      {children}
    </div>
  );
}

function DailyPlanningRitual({
  open,
  step,
  completed,
  capacityMinutes,
  tasks,
  busy = false,
  readOnly = false,
  braindumpPartial = false,
  error,
  onOpenChange,
  onChangeStep,
  onFinish,
  onAddToToday,
  onMoveToBraindump,
  onSetDuration,
  onMoveTask
}: DailyPlanningRitualProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const stepIndex = dailyPlanningSteps.indexOf(step);
  const todayTasks = tasks.filter((task) => task.source === "today" && !task.completed);
  const braindumpTasks = tasks.filter((task) => task.source === "braindump" && !task.completed);
  const rolledTasks = todayTasks.filter((task) => task.rolloverCount > 0);
  const plannedMinutes = todayTasks.reduce((total, task) => total + (task.plannedMinutes ?? 0), 0);
  const overage = plannedMinutes - capacityMinutes;
  const content = stepContent[step];
  const focusTargetKey = completed ? "completed" : step;

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      if (headingRef.current?.dataset.dailyPlanningHeading === focusTargetKey) {
        headingRef.current.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [focusTargetKey, open]);

  function move(next: number) {
    const nextStep = dailyPlanningSteps[next];
    if (nextStep) void onChangeStep(nextStep);
  }

  return (
    <Dialog
      open={open}
      dismissible={!busy}
      onOpenChange={(nextOpen) => {
        if (!busy) onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        data-slot="daily-planning-ritual"
        aria-busy={busy || undefined}
        closeButtonDisabled={busy}
        className="h-[calc(100dvh-1rem)] max-h-none w-[calc(100%-1rem)] max-w-5xl grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden p-4 sm:h-[min(48rem,calc(100dvh-2rem))] sm:w-[calc(100%-2rem)] sm:p-6"
      >
        {completed ? (
          <>
            <DialogHeader className="pr-10">
              <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                Today’s plan
              </p>
              <DialogTitle ref={headingRef} tabIndex={-1} data-daily-planning-heading="completed">
                Planning is complete
              </DialogTitle>
              <DialogDescription>
                Your task changes were saved as you made them. You can still edit the day directly
                in Planner.
              </DialogDescription>
            </DialogHeader>
            <div className="min-h-0 overflow-y-auto">
              {todayTasks.length ? (
                <ol className="space-y-2">{todayTasks.map((task) => taskRow(task))}</ol>
              ) : (
                <EmptyStep>A clear day is a valid plan.</EmptyStep>
              )}
            </div>
            <DialogFooter>
              <Button type="button" onClick={() => onOpenChange(false)}>
                <CheckIcon aria-hidden="true" />
                Return to Planner
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader className="pr-10">
              <div className="flex items-center justify-between gap-4">
                <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  Step {stepIndex + 1} of {dailyPlanningSteps.length} · {content.eyebrow}
                </p>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {formatPlannedDuration(plannedMinutes)} planned ·{" "}
                  {formatPlannedDuration(capacityMinutes)} capacity
                </span>
              </div>
              <DialogTitle ref={headingRef} tabIndex={-1} data-daily-planning-heading={step}>
                {content.title}
              </DialogTitle>
              <DialogDescription>{content.description}</DialogDescription>
            </DialogHeader>

            <div className="min-h-0 overflow-y-auto pr-1">
              {step === "review" ? (
                rolledTasks.length ? (
                  <ul className="space-y-2">
                    {rolledTasks.map((task) =>
                      taskRow(
                        task,
                        <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                          <RotateCcwIcon className="size-3.5" aria-hidden="true" />
                          Rolled {task.rolloverCount}×
                        </span>
                      )
                    )}
                  </ul>
                ) : (
                  <EmptyStep>No unfinished work rolled into today.</EmptyStep>
                )
              ) : null}

              {step === "choose" ? (
                <div className="grid gap-5 md:grid-cols-2">
                  <section aria-labelledby="daily-planning-today-heading">
                    <h3 id="daily-planning-today-heading" className="mb-2 text-sm font-semibold">
                      Today
                    </h3>
                    {todayTasks.length ? (
                      <ul className="space-y-2">
                        {todayTasks.map((task) =>
                          taskRow(
                            task,
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={busy || readOnly || braindumpPartial}
                              onClick={() => void onMoveToBraindump(task.id)}
                            >
                              Remove
                            </Button>
                          )
                        )}
                      </ul>
                    ) : (
                      <EmptyStep>Nothing is planned for today yet.</EmptyStep>
                    )}
                  </section>
                  <section aria-labelledby="daily-planning-braindump-heading">
                    <h3
                      id="daily-planning-braindump-heading"
                      className="mb-2 text-sm font-semibold"
                    >
                      Braindump
                    </h3>
                    {braindumpPartial ? (
                      <p className="mb-2 rounded-md bg-muted/60 px-3 py-2 text-xs leading-5 text-muted-foreground">
                        More Planner tasks are not loaded. Load all tasks in Planner before moving
                        work from this list.
                      </p>
                    ) : null}
                    {braindumpTasks.length ? (
                      <ul className="space-y-2">
                        {braindumpTasks.map((task) =>
                          taskRow(
                            task,
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busy || readOnly || braindumpPartial}
                              onClick={() => void onAddToToday(task.id)}
                            >
                              Add
                            </Button>
                          )
                        )}
                      </ul>
                    ) : (
                      <EmptyStep>
                        <span>
                          <InboxIcon className="mx-auto mb-2 size-5" aria-hidden="true" />
                          Braindump is clear.
                        </span>
                      </EmptyStep>
                    )}
                  </section>
                </div>
              ) : null}

              {step === "estimate" ? (
                todayTasks.length ? (
                  <ul className="space-y-2">
                    {todayTasks.map((task) =>
                      taskRow(
                        task,
                        <TaskDurationPicker
                          value={task.plannedMinutes}
                          taskTitle={task.title}
                          disabled={busy || readOnly}
                          onSelect={(minutes) => onSetDuration(task.id, minutes)}
                        />
                      )
                    )}
                  </ul>
                ) : (
                  <EmptyStep>Add work to today before estimating it, or skip this step.</EmptyStep>
                )
              ) : null}

              {step === "balance" ? (
                <div className="space-y-4">
                  <div className="rounded-lg bg-muted/60 p-4">
                    <p className="text-sm font-medium">
                      {overage > 0
                        ? `${formatPlannedDuration(overage, "long")} is planned beyond capacity.`
                        : overage === 0
                          ? "The remaining plan matches your capacity."
                          : `${formatPlannedDuration(-overage, "long")} remains within capacity.`}
                    </p>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">
                      Unestimated tasks are listed but add no time until you estimate them. An
                      over-capacity plan remains valid.
                    </p>
                  </div>
                  {todayTasks.length ? (
                    <ul className="space-y-2">
                      {todayTasks.map((task) =>
                        taskRow(
                          task,
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={busy || readOnly || braindumpPartial}
                            onClick={() => void onMoveToBraindump(task.id)}
                          >
                            Move out
                          </Button>
                        )
                      )}
                    </ul>
                  ) : (
                    <EmptyStep>There is no remaining work to balance.</EmptyStep>
                  )}
                </div>
              ) : null}

              {step === "order" ? (
                todayTasks.length ? (
                  <ol className="space-y-2">
                    {todayTasks.map((task, index) =>
                      taskRow(
                        task,
                        <div className="flex shrink-0 gap-1">
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Move ${task.title} up`}
                            disabled={busy || readOnly || braindumpPartial || index === 0}
                            onClick={() => void onMoveTask(task.id, "up")}
                          >
                            <ArrowUpIcon aria-hidden="true" />
                          </Button>
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Move ${task.title} down`}
                            disabled={
                              busy ||
                              readOnly ||
                              braindumpPartial ||
                              index === todayTasks.length - 1
                            }
                            onClick={() => void onMoveTask(task.id, "down")}
                          >
                            <ArrowDownIcon aria-hidden="true" />
                          </Button>
                        </div>
                      )
                    )}
                  </ol>
                ) : (
                  <EmptyStep>A clear day needs no ordering.</EmptyStep>
                )
              ) : null}
            </div>

            <div>
              {error ? <InlineError className="mb-3">{error}</InlineError> : null}
              <DialogFooter className="sm:items-center sm:justify-between">
                <div className="flex flex-col-reverse gap-2 sm:flex-row">
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy || stepIndex === 0}
                    onClick={() => move(stepIndex - 1)}
                  >
                    Back
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => onOpenChange(false)}
                  >
                    Exit
                  </Button>
                </div>
                <div className="flex flex-col-reverse gap-2 sm:flex-row">
                  {stepIndex < dailyPlanningSteps.length - 1 ? (
                    <>
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => move(stepIndex + 1)}
                      >
                        Skip step
                      </Button>
                      <Button type="button" disabled={busy} onClick={() => move(stepIndex + 1)}>
                        Continue
                      </Button>
                    </>
                  ) : (
                    <Button type="button" disabled={busy} onClick={() => void onFinish()}>
                      Finish planning
                    </Button>
                  )}
                </div>
              </DialogFooter>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export { DailyPlanningRitual };
