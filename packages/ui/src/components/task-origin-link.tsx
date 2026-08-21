"use client";

import { cn } from "../lib/utils";
import { GoogleCalendarIcon } from "./google-calendar-icon";
import { GitHubIcon } from "./github-icon";

export type TaskOrigin =
  | Readonly<{
      kind: "google_calendar";
      externalHref: string | null;
    }>
  | Readonly<{
      kind: "github";
      externalHref: string;
      repositoryOwner: string;
      repositoryName: string;
      itemNumber: number;
      itemKind: "issue" | "pull_request";
      lifecycleState: "open" | "draft" | "closed" | "merged";
      relationship: "none" | "assigned" | "review_requested" | "author";
      stale: boolean;
      linkVersion: number;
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

function safeGithubItemHref(value: string): string | null {
  try {
    const url = new URL(value);
    const parts = url.pathname.split("/").filter(Boolean);
    return url.protocol === "https:" &&
      url.hostname.toLowerCase() === "github.com" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash &&
      parts.length === 4 &&
      /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,99})$/.test(parts[0]!) &&
      /^[A-Za-z0-9._-]{1,100}$/.test(parts[1]!) &&
      ["issues", "pull"].includes(parts[2]!) &&
      /^[1-9]\d*$/.test(parts[3]!) &&
      url.pathname === `/${parts.join("/")}`
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function TaskOriginLink({ origin, taskTitle, className }: TaskOriginLinkProps) {
  const provider = origin.kind === "github" ? "GitHub" : "Google Calendar";
  const githubSummary =
    origin.kind === "github"
      ? `${origin.repositoryOwner}/${origin.repositoryName}#${origin.itemNumber} · ${
          origin.itemKind === "issue" ? "Issue" : "Pull request"
        } · ${origin.lifecycleState[0]!.toUpperCase()}${origin.lifecycleState.slice(1)}${
          origin.relationship === "review_requested"
            ? " · Review requested"
            : origin.relationship === "assigned"
              ? " · Assigned"
              : origin.relationship === "author"
                ? " · Author"
                : ""
        }${origin.stale ? " · Last confirmed" : ""}`
      : null;
  const href =
    origin.kind === "github"
      ? safeGithubItemHref(origin.externalHref)
      : safeGoogleCalendarEventHref(origin.externalHref);
  const content = (
    <>
      {origin.kind === "github" ? <GitHubIcon className="size-4" /> : <GoogleCalendarIcon />}
      <span
        className={cn(
          "uredan-task-card-action-text text-[0.6875rem]",
          origin.kind === "github" ? "max-w-64 truncate" : "hidden"
        )}
      >
        {githubSummary ?? provider}
      </span>
    </>
  );
  const classes = cn(
    "uredan-task-card-expandable-action inline-flex size-11 shrink-0 items-center justify-center gap-1 rounded-md text-muted-foreground sm:size-8",
    origin.kind === "github" && "w-auto max-w-full px-2 sm:w-auto",
    className
  );

  if (!href) {
    return (
      <span
        data-slot="task-origin"
        data-assigned="true"
        role="img"
        aria-label={
          githubSummary
            ? `Created from GitHub ${githubSummary}: ${taskTitle}`
            : `Created from ${provider}: ${taskTitle}`
        }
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
      aria-label={
        githubSummary
          ? `Open ${githubSummary} for ${taskTitle} in GitHub`
          : `Open source event for ${taskTitle} in Google Calendar`
      }
      title={
        githubSummary ? `Open ${githubSummary} in GitHub` : "Open source event in Google Calendar"
      }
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
