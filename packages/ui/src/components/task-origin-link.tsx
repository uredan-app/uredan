"use client";

import { CalendarDaysIcon, ExternalLinkIcon } from "lucide-react";

import { cn } from "../lib/utils";

export type TaskOrigin = Readonly<{
  kind: "google_calendar";
  externalHref: string | null;
}>;

export type TaskOriginLinkProps = {
  origin: TaskOrigin;
  taskTitle: string;
  className?: string;
};

function safeGoogleCalendarEventHref(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.hash &&
      ["calendar.google.com", "www.google.com"].includes(url.hostname.toLowerCase()) &&
      url.pathname === "/calendar/event"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function TaskOriginLink({ origin, taskTitle, className }: TaskOriginLinkProps) {
  const href = safeGoogleCalendarEventHref(origin.externalHref);
  const content = (
    <>
      <CalendarDaysIcon className="size-3.5 shrink-0" aria-hidden="true" />
      <span>Google Calendar</span>
      {href ? <ExternalLinkIcon className="size-3 shrink-0" aria-hidden="true" /> : null}
    </>
  );
  const classes = cn(
    "inline-flex min-h-11 items-center gap-1 rounded-md px-1.5 text-[0.6875rem] text-muted-foreground sm:min-h-8",
    className
  );

  if (!href) {
    return (
      <span
        data-slot="task-origin"
        role="img"
        aria-label={`Created from Google Calendar: ${taskTitle}`}
        className={classes}
      >
        {content}
      </span>
    );
  }

  return (
    <a
      data-slot="task-origin"
      href={href}
      target="_blank"
      rel="noreferrer"
      aria-label={`Open source event for ${taskTitle} in Google Calendar`}
      title="Open source event in Google Calendar"
      className={cn(
        classes,
        "outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      )}
    >
      {content}
    </a>
  );
}

export { TaskOriginLink };
