"use client";

import { cn } from "../lib/utils";
import { GoogleCalendarIcon } from "./google-calendar-icon";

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
      <GoogleCalendarIcon />
      <span className="uredan-task-card-action-text hidden text-[0.6875rem]">Google Calendar</span>
    </>
  );
  const classes = cn(
    "uredan-task-card-expandable-action inline-flex size-11 shrink-0 items-center justify-center gap-1 rounded-md text-muted-foreground sm:size-8",
    className
  );

  if (!href) {
    return (
      <span
        data-slot="task-origin"
        data-assigned="true"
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
      data-assigned="true"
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
