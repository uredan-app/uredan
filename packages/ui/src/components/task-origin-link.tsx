"use client";

import { cn } from "../lib/utils";
import { GmailIcon } from "./gmail-icon";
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
      itemKind: "issue" | "pull_request" | "discussion";
      lifecycleState: "open" | "draft" | "closed" | "merged";
      relationship: "none" | "assigned" | "review_requested" | "author";
      stale: boolean;
      linkVersion: number;
    }>
  | Readonly<{
      kind: "gmail";
      linkId: string;
      externalHref: string | null;
      accountLabel: string | null;
      connectionState: "connected" | "disconnected";
      sourceState: "available" | "unavailable";
      draftThreadAvailable: boolean;
      capturedAt: string;
      lastConfirmedAt: string;
      linkVersion: number;
    }>;

export type TaskOriginLinkProps = {
  origin: TaskOrigin;
  taskTitle: string;
  presentation?: "compact" | "detail";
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
      ["issues", "pull", "discussions"].includes(parts[2]!) &&
      /^[1-9]\d*$/.test(parts[3]!) &&
      url.pathname === `/${parts.join("/")}`
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function safeGmailThreadHref(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const keys = [...url.searchParams.keys()];
    const allowedKeys = new Set(["view", "th", "search", "source", "tf"]);
    const valuesAreBounded = [...url.searchParams.values()].every(
      (candidate) =>
        candidate.length <= 512 &&
        ![...candidate].some((character) => {
          const code = character.charCodeAt(0);
          return code <= 31 || code === 127;
        }) &&
        !candidate.includes("://")
    );
    return url.protocol === "https:" &&
      url.hostname.toLowerCase() === "mail.google.com" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.hash &&
      /^\/mail\/u\/(?:0|[1-9]\d*)\/$/.test(url.pathname) &&
      keys.length >= 2 &&
      keys.every((key) => allowedKeys.has(key)) &&
      new Set(keys).size === keys.length &&
      url.searchParams.get("view") === "pt" &&
      /^[A-Za-z0-9_-]{1,256}$/.test(url.searchParams.get("th") ?? "") &&
      valuesAreBounded
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function formatCapturedAt(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf())) return "time unavailable";
  return new Intl.DateTimeFormat("en", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short"
  }).format(date);
}

function gmailDetail(origin: Extract<TaskOrigin, { kind: "gmail" }>): string {
  const values = [origin.accountLabel ?? "Gmail account"];
  if (origin.connectionState === "disconnected") values.push("Disconnected");
  values.push(`Captured ${formatCapturedAt(origin.capturedAt)}`);
  values.push(`Last confirmed at capture ${formatCapturedAt(origin.lastConfirmedAt)}`);
  return values.join(" · ");
}

function TaskOriginLink({
  origin,
  taskTitle,
  presentation = "compact",
  className
}: TaskOriginLinkProps) {
  const provider =
    origin.kind === "github" ? "GitHub" : origin.kind === "gmail" ? "Gmail" : "Google Calendar";
  const githubSummary =
    origin.kind === "github"
      ? `${origin.repositoryOwner}/${origin.repositoryName}#${origin.itemNumber} · ${
          origin.itemKind === "issue"
            ? "Issue"
            : origin.itemKind === "pull_request"
              ? "Pull request"
              : "Discussion"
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
  const gmailSummary = origin.kind === "gmail" ? gmailDetail(origin) : null;
  const href =
    origin.kind === "github"
      ? safeGithubItemHref(origin.externalHref)
      : origin.kind === "gmail"
        ? origin.connectionState === "connected" && origin.sourceState === "available"
          ? safeGmailThreadHref(origin.externalHref)
          : null
        : safeGoogleCalendarEventHref(origin.externalHref);
  const gmailUnavailable = origin.kind === "gmail" && !href;
  const content = (
    <>
      {origin.kind === "github" ? (
        <GitHubIcon className="size-4" />
      ) : origin.kind === "gmail" ? (
        <GmailIcon />
      ) : (
        <GoogleCalendarIcon />
      )}
      <span
        className={cn(
          "text-[0.6875rem]",
          origin.kind !== "gmail" && "uredan-task-card-action-text",
          origin.kind === "google_calendar"
            ? "hidden"
            : presentation === "detail" && origin.kind === "gmail"
              ? "grid min-w-0 gap-0.5 text-left"
              : "max-w-64 truncate"
        )}
      >
        {origin.kind === "gmail" && presentation === "detail" ? (
          <>
            <span className="text-xs font-medium text-foreground">
              {gmailUnavailable ? "Gmail · Source link unavailable" : "Open in Gmail"}
            </span>
            <span className="truncate text-[0.6875rem] text-muted-foreground">{gmailSummary}</span>
          </>
        ) : (
          (githubSummary ?? provider)
        )}
      </span>
    </>
  );
  const classes = cn(
    "uredan-task-card-expandable-action inline-flex size-11 shrink-0 items-center justify-center gap-1 rounded-md text-muted-foreground sm:size-8",
    origin.kind !== "google_calendar" && "w-auto max-w-full px-2 sm:w-auto",
    presentation === "detail" && origin.kind === "gmail" && "h-auto min-h-11 py-2 sm:h-auto",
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
            : origin.kind === "gmail"
              ? `Gmail source link unavailable for ${taskTitle}. ${gmailSummary}`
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
          : origin.kind === "gmail"
            ? `Open Gmail source for ${taskTitle}. ${gmailSummary}`
            : `Open source event for ${taskTitle} in Google Calendar`
      }
      title={
        githubSummary
          ? `Open ${githubSummary} in GitHub`
          : origin.kind === "gmail"
            ? "Open in Gmail"
            : "Open source event in Google Calendar"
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
