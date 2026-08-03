"use client";

import {
  formatPlannedMinutes,
  formatWeeklyReviewPeriod,
  type WeeklyReviewPrompt
} from "@/lib/weekly-review";
import { Button, InlineError, cn } from "@uredan/ui";
import { format, parseISO } from "date-fns";
import { CheckCircle2Icon, Clock3Icon } from "lucide-react";
import { useEffect, useRef } from "react";

export function WeeklyReviewStep({
  prompt,
  completionPending,
  completionError,
  onContinue,
  onSkip,
  onRetry
}: {
  prompt: WeeklyReviewPrompt;
  completionPending: boolean;
  completionError: string | null;
  onContinue(): void;
  onSkip(): void;
  onRetry(): void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const periodStart = prompt.status === "ready" ? prompt.summary.periodStart : prompt.periodStart;
  const periodEnd = prompt.status === "ready" ? prompt.summary.periodEnd : prompt.periodEnd;

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <section
      data-weekly-review-step
      aria-labelledby="weekly-review-heading"
      className="mx-auto flex min-h-[100dvh] w-full max-w-5xl items-start px-[max(0.75rem,env(safe-area-inset-left))] pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] sm:px-[max(1.5rem,env(safe-area-inset-left))] sm:py-[max(2rem,env(safe-area-inset-top))] md:items-center"
    >
      <div className="grid w-full gap-8 md:grid-cols-[minmax(15rem,19rem)_minmax(0,1fr)] md:gap-12">
        <div className="flex min-w-0 flex-col items-start">
          <p className="text-xs font-medium text-muted-foreground">Weekly review · Step 1</p>
          <h1
            ref={headingRef}
            id="weekly-review-heading"
            tabIndex={-1}
            className="mt-2 rounded-sm text-2xl font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:text-[1.75rem]"
          >
            Last week in review
          </h1>
          <p className="mt-2 text-sm tabular-nums text-muted-foreground">
            {formatWeeklyReviewPeriod(periodStart, periodEnd)}
          </p>

          {prompt.status === "ready" ? (
            <>
              <h2 className="mt-8 text-lg font-semibold">Completed work</h2>
              <div className="mt-3 grid w-full grid-cols-2 gap-3">
                <div className="rounded-lg border border-border bg-background/80 p-4">
                  <p className="text-2xl font-semibold tabular-nums">
                    {prompt.summary.completedCount}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {prompt.summary.completedCount === 1 ? "task completed" : "tasks completed"}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-background/80 p-4">
                  <p className="text-2xl font-semibold tabular-nums">
                    {prompt.summary.plannedMinutes > 0
                      ? formatPlannedMinutes(prompt.summary.plannedMinutes)
                      : "—"}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">planned estimates</p>
                </div>
              </div>
              <p className="mt-3 text-xs leading-5 text-muted-foreground">
                Planned time is counted only on completed tasks with an estimate.
              </p>
            </>
          ) : (
            <div role="alert" className="mt-8 rounded-lg border border-border bg-muted p-4">
              <p className="font-medium">Last week’s summary could not load.</p>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                Your Planner is still available. Try the summary again or skip it for now.
              </p>
            </div>
          )}

          <div className="mt-8 flex w-full flex-col gap-2 sm:flex-row md:mt-10 md:flex-col">
            {prompt.status === "error" ? (
              <Button
                type="button"
                className="w-full"
                disabled={completionPending}
                onClick={onRetry}
              >
                Try again
              </Button>
            ) : (
              <Button
                type="button"
                className="w-full"
                disabled={completionPending}
                onClick={onContinue}
              >
                {completionPending ? "Saving…" : "Continue to planner"}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              className="w-full"
              disabled={completionPending}
              onClick={onSkip}
            >
              Skip for now
            </Button>
          </div>
          {completionError ? (
            <InlineError className="mt-3" role="alert">
              {completionError}
            </InlineError>
          ) : null}
        </div>

        <div className="min-w-0">
          <h2 className="text-lg font-semibold">Worked on</h2>
          {prompt.status === "ready" ? (
            prompt.summary.items.length > 0 ? (
              <>
                <ul className="mt-3 space-y-2" aria-label="Tasks completed last week">
                  {prompt.summary.items.map((item) => (
                    <li
                      key={item.id}
                      className="rounded-lg border border-border bg-card px-4 py-3 shadow-sm"
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <CheckCircle2Icon
                          aria-hidden="true"
                          className="mt-0.5 size-5 shrink-0 text-success"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="break-words text-sm font-medium leading-5">{item.title}</p>
                          <div
                            className={cn(
                              "mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground",
                              item.plannedMinutes === null && "mt-1"
                            )}
                          >
                            <span>Completed {format(parseISO(item.completedDate), "EEEE")}</span>
                            {item.plannedMinutes !== null ? (
                              <span className="inline-flex items-center gap-1 tabular-nums">
                                <Clock3Icon aria-hidden="true" className="size-3.5" />
                                {formatPlannedMinutes(item.plannedMinutes)} planned
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
                {prompt.summary.truncated ? (
                  <p className="mt-3 text-xs leading-5 text-muted-foreground">
                    This is a partial summary because the weekly review reached its safe task limit.
                  </p>
                ) : null}
              </>
            ) : (
              <div className="mt-3 rounded-lg border border-border bg-background/80 px-4 py-8 text-center">
                <p className="text-sm font-medium">No completed tasks to review from last week.</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Continue when you are ready to plan this week.
                </p>
              </div>
            )
          ) : (
            <div className="mt-3 rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
              Completed tasks will appear here when the summary loads.
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
