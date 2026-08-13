"use client";

import {
  CalendarClockIcon,
  ExternalLinkIcon,
  LoaderCircleIcon,
  PlusIcon,
  XIcon
} from "lucide-react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import type { DayTimelineEvent } from "./day-timeline";
import { taskCardSurfaceClassName } from "./task-card";

export type CalendarEventCardProps = {
  event: DayTimelineEvent;
  disabled?: boolean;
  pending?: boolean;
  onCreateTask?: (event: DayTimelineEvent) => void | Promise<void>;
  onDismiss?: (event: DayTimelineEvent) => void | Promise<void>;
  className?: string;
};

function calendarEventTimeLabel(event: DayTimelineEvent): string {
  if (event.kind === "all-day") return "All day";
  const format = (minutes: number) =>
    `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  return `${format(event.startMinutes)}–${format(event.endMinutes)}`;
}

function safeEventHref(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

function CalendarEventCard({
  event,
  disabled = false,
  pending = false,
  onCreateTask,
  onDismiss,
  className
}: CalendarEventCardProps) {
  const unavailable = disabled || pending || event.stale;
  const href = safeEventHref(event.externalHref);
  const source = event.calendarLabel?.trim() || event.providerLabel;
  const availability = event.availability === "free" ? "Free" : "Busy";

  return (
    <article
      data-slot="calendar-event-card"
      data-calendar-event-id={event.id}
      data-pending={pending || undefined}
      data-stale={event.stale || undefined}
      aria-label={`${event.title}. Calendar event, ${calendarEventTimeLabel(event)}, ${availability}`}
      style={
        event.calendarColor
          ? {
              borderLeftColor: event.calendarColor,
              backgroundColor: `${event.calendarColor}14`
            }
          : undefined
      }
      className={cn(
        taskCardSurfaceClassName,
        "border-l-[3px] border-dashed border-border bg-muted/30 px-2 py-2",
        className
      )}
    >
      <div className="flex min-w-0 items-start gap-2">
        <CalendarClockIcon
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          style={event.calendarColor ? { color: event.calendarColor } : undefined}
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <p className="text-[0.6875rem] font-semibold tabular-nums text-[color:color-mix(in_oklab,var(--uredan-planning-accent)_78%,var(--foreground))]">
            {calendarEventTimeLabel(event)}
          </p>
          <h3 className="break-words text-[0.9375rem] font-semibold leading-5">{event.title}</h3>
          <p className="mt-0.5 truncate text-[0.6875rem] text-muted-foreground">
            {source} · {availability}
            {event.stale ? ` · ${event.staleLabel || "Last confirmed"}` : ""}
          </p>
        </div>
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className="grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring sm:size-9"
            aria-label={`Open ${event.title} in ${event.providerLabel}`}
            title={`Open in ${event.providerLabel}`}
          >
            <ExternalLinkIcon className="size-4" aria-hidden="true" />
          </a>
        ) : null}
      </div>
      <div
        data-slot="calendar-event-card-actions"
        className="mt-1 flex min-h-11 items-start justify-end gap-0 sm:min-h-8"
      >
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground"
          disabled={unavailable}
          data-calendar-event-action="dismiss"
          aria-label={`Dismiss ${event.title} from Planner`}
          onClick={() => void onDismiss?.(event)}
        >
          <XIcon aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground"
          disabled={unavailable}
          data-calendar-event-action="create-task"
          aria-label={`Create task from ${event.title}`}
          aria-busy={pending || undefined}
          onClick={() => void onCreateTask?.(event)}
        >
          {pending ? (
            <LoaderCircleIcon
              className="animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
          ) : (
            <PlusIcon aria-hidden="true" />
          )}
        </Button>
      </div>
    </article>
  );
}

export { CalendarEventCard, calendarEventTimeLabel };
