"use client";

import {
  ClipboardListIcon,
  ClockIcon,
  ExternalLinkIcon,
  LayersIcon,
  Link2OffIcon,
  LockIcon,
  PauseIcon,
  RefreshCwIcon,
  Trash2Icon,
  UnplugIcon,
  type LucideIcon
} from "lucide-react";

import { cn } from "../lib/utils";
import { GmailIcon } from "./gmail-icon";
import { GoogleCalendarIcon } from "./google-calendar-icon";
import { GitHubIcon } from "./github-icon";

/** Compact canonical-task origin projected by the browser and offline replica. */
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

/** Retained Linear source read from the versioned generic source-link projection. */
export type LinearTaskSourceDisplay = Readonly<{
  resourceKind: "issue" | "project";
  title: string;
  identifier: string | null;
  workspaceName: string | null;
  accountLabels: readonly string[];
  externalHref: string | null;
  connectionState: "connected" | "disconnected";
  sourceState: "available" | "unavailable";
  relationshipMode: "created_from" | "attached";
  capturedAt: string;
  lastConfirmedAt: string;
}>;

/** Retained Azure DevOps source read from the versioned generic source-link projection. */
export type AzureDevOpsTaskSourceDisplay = Readonly<{
  itemKind: "work_item" | "pull_request";
  number: number;
  title: string;
  typeLabel: string;
  stateLabel: string;
  organizationName: string;
  projectName: string;
  repositoryName: string | null;
  accountLabels: readonly string[];
  externalHref: string | null;
  connectionState: "connected" | "disconnected";
  sourceState: "available" | "unavailable";
  relationshipMode: "created_from" | "attached";
  capturedAt: string;
  lastConfirmedAt: string;
}>;

export type TaskSourceProvider = "google_calendar" | "github" | "gmail" | "linear" | "azure_devops";
export type TaskSourceItemKind =
  "event" | "issue" | "pull_request" | "discussion" | "message" | "project" | "work_item";

export const taskSourceStates = [
  "healthy",
  "syncing",
  "stale",
  "paused",
  "permission_required",
  "disconnected",
  "unavailable",
  "deleted_at_source",
  "unlinked"
] as const;
export type TaskSourceState = (typeof taskSourceStates)[number];

/**
 * Provider-neutral source presentation. It carries only already-projected,
 * owner-safe fields: never link or installation IDs, payloads, or error detail.
 */
export type TaskSourceDisplay = Readonly<{
  provider: TaskSourceProvider;
  itemKind: TaskSourceItemKind;
  relationship: "origin" | "linked";
  state: TaskSourceState;
  identity: string | null;
  summary: string | null;
  scope: string | null;
  href: string | null;
  capturedAt: string | null;
  lastConfirmedAt: string | null;
  confirmation: "live" | "at_capture";
}>;

export type TaskSourceIndicatorProps = {
  sources: readonly TaskSourceDisplay[];
  taskTitle: string;
  presentation?: "compact" | "detail";
  /** Local reason the source action is temporarily unavailable, such as offline. */
  linkDisabledReason?: string;
  className?: string;
};

const providerLabels: Record<TaskSourceProvider, string> = {
  google_calendar: "Google Calendar",
  github: "GitHub",
  gmail: "Gmail",
  linear: "Linear",
  azure_devops: "Azure DevOps"
};

const itemLabels: Record<TaskSourceItemKind, string> = {
  event: "event",
  issue: "issue",
  pull_request: "pull request",
  discussion: "discussion",
  message: "message",
  project: "project",
  work_item: "work item"
};

const stateLabels: Record<TaskSourceState, string | null> = {
  healthy: null,
  syncing: "checking source",
  stale: "showing last confirmed details",
  paused: "sync paused",
  permission_required: "permission required",
  disconnected: "disconnected",
  unavailable: "source link unavailable",
  deleted_at_source: "deleted at source",
  unlinked: "unlinked"
};

const stateDescriptions: Record<TaskSourceState, string | null> = {
  healthy: null,
  syncing: "Checking the source…",
  stale: "Showing last confirmed details.",
  paused: "Sync paused. Resume it in Integrations.",
  permission_required: "Permission required. Review access in Integrations.",
  disconnected:
    "Disconnected. Source link unavailable until you reconnect the account in Integrations.",
  unavailable: "Source link unavailable. Review the connection and selected scope in Integrations.",
  deleted_at_source: "Deleted at source. The task stays in Uredan.",
  unlinked: "Unlinked. The task stays in Uredan."
};

// States in which the last validated provider URL remains a safe action.
const linkableStates = new Set<TaskSourceState>(["healthy", "syncing", "stale", "paused"]);

const stateGlyphs: Record<Exclude<TaskSourceState, "healthy">, LucideIcon> = {
  syncing: RefreshCwIcon,
  stale: ClockIcon,
  paused: PauseIcon,
  permission_required: LockIcon,
  disconnected: UnplugIcon,
  unavailable: Link2OffIcon,
  deleted_at_source: Trash2Icon,
  unlinked: Link2OffIcon
};

export function taskSourceProviderLabel(provider: TaskSourceProvider): string {
  return providerLabels[provider];
}

export function taskSourceRelationshipCopy(
  source: Pick<TaskSourceDisplay, "provider" | "relationship">
) {
  const provider = providerLabels[source.provider];
  return source.relationship === "origin" ? `From ${provider}` : `Linked to ${provider}`;
}

function sourceHeading(source: TaskSourceDisplay): string {
  return `${providerLabels[source.provider]} ${itemLabels[source.itemKind]}`;
}

function sourceDetail(source: TaskSourceDisplay): string {
  return [source.identity, source.summary].filter(Boolean).join(" · ");
}

function moreSources(count: number): string {
  return count > 0 ? ` Plus ${count} more source${count === 1 ? "" : "s"} in task details.` : "";
}

export function taskSourceAccessibleName(
  source: TaskSourceDisplay,
  taskTitle: string,
  options: { action?: boolean; additionalSources?: number } = {}
): string {
  const state = stateLabels[source.state];
  const detail =
    sourceDetail(source) || (options.additionalSources ? providerLabels[source.provider] : "");
  return `${options.action ? "Open " : ""}${sourceHeading(source)}${state ? `, ${state}` : ""}${
    detail ? `: ${detail}` : ""
  }${options.additionalSources ? ` +${options.additionalSources}` : ""} for ${taskTitle}. ${taskSourceRelationshipCopy(source)}.${moreSources(
    options.additionalSources ?? 0
  )}`;
}

function sourceTitle(source: TaskSourceDisplay, action: boolean, additionalSources: number) {
  const state = stateLabels[source.state];
  const detail = sourceDetail(source);
  return `${action ? "Open " : ""}${sourceHeading(source)}${state ? `, ${state}` : ""}${
    detail ? `: ${detail}` : ""
  }${additionalSources > 0 ? ` (+${additionalSources} more)` : ""}`;
}

/** Defense in depth: mappers apply exact provider validators before this. */
function safeExternalHref(value: string | null): string | null {
  if (!value || value.length > 4096) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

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

function safeLinearHref(source: LinearTaskSourceDisplay): string | null {
  if (
    source.connectionState !== "connected" ||
    source.sourceState !== "available" ||
    !source.externalHref
  )
    return null;
  try {
    const value = source.externalHref;
    const url = new URL(value);
    return value.length <= 2048 &&
      url.origin === "https://linear.app" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash &&
      value === url.toString() &&
      url.pathname.split("/")[2] === source.resourceKind &&
      /^\/[A-Za-z0-9][A-Za-z0-9-]{0,99}\/(?:issue\/[A-Za-z][A-Za-z0-9]*-[1-9][0-9]*(?:\/[A-Za-z0-9][A-Za-z0-9-]{0,249})?|project\/[A-Za-z0-9][A-Za-z0-9-]{0,249}(?:\/overview)?)$/.test(
        url.pathname
      )
      ? value
      : null;
  } catch {
    return null;
  }
}

function safeAzureDevOpsHref(source: AzureDevOpsTaskSourceDisplay): string | null {
  if (
    source.connectionState !== "connected" ||
    source.sourceState !== "available" ||
    !source.externalHref
  )
    return null;
  try {
    const value = source.externalHref;
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const suffix =
      source.itemKind === "work_item"
        ? /\/_workitems\/edit\/([1-9]\d*)$/
        : /\/_git\/[^/]+\/pullrequest\/([1-9]\d*)$/;
    return value.length <= 2048 &&
      url.protocol === "https:" &&
      (host === "dev.azure.com" ||
        /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.visualstudio\.com$/.test(host)) &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash &&
      suffix.exec(url.pathname)?.[1] === String(source.number)
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

const githubLifecycleLabels = {
  open: "Open",
  draft: "Draft",
  closed: "Closed",
  merged: "Merged"
} as const;
const githubRelationshipLabels = {
  none: null,
  assigned: "Assigned",
  review_requested: "Review requested",
  author: "Author"
} as const;

/** Maps the compact canonical-task origin onto the shared source contract. */
export function taskSourceFromOrigin(origin: TaskOrigin): TaskSourceDisplay {
  if (origin.kind === "google_calendar") {
    return {
      provider: "google_calendar",
      itemKind: "event",
      relationship: "origin",
      // Calendar provenance has no sync relationship, so it is never unhealthy.
      state: "healthy",
      identity: null,
      summary: null,
      scope: null,
      href: safeGoogleCalendarEventHref(origin.externalHref),
      capturedAt: null,
      lastConfirmedAt: null,
      confirmation: "live"
    };
  }
  if (origin.kind === "github") {
    const href = safeGithubItemHref(origin.externalHref);
    return {
      provider: "github",
      itemKind: origin.itemKind,
      relationship: "origin",
      state: !href ? "unavailable" : origin.stale ? "stale" : "healthy",
      identity: `${origin.repositoryOwner}/${origin.repositoryName}#${origin.itemNumber}`,
      summary: [
        githubLifecycleLabels[origin.lifecycleState],
        githubRelationshipLabels[origin.relationship]
      ]
        .filter(Boolean)
        .join(" · "),
      scope: null,
      href,
      capturedAt: null,
      lastConfirmedAt: null,
      confirmation: "live"
    };
  }
  const href =
    origin.connectionState === "connected" && origin.sourceState === "available"
      ? safeGmailThreadHref(origin.externalHref)
      : null;
  return {
    provider: "gmail",
    itemKind: "message",
    relationship: "origin",
    state:
      origin.connectionState === "disconnected" ? "disconnected" : href ? "healthy" : "unavailable",
    identity: null,
    summary: null,
    scope: origin.accountLabel ?? "Gmail account",
    href,
    capturedAt: origin.capturedAt,
    lastConfirmedAt: origin.lastConfirmedAt,
    confirmation: "at_capture"
  };
}

/** Maps a retained Linear source from the generic v2 read onto the shared contract. */
export function taskSourceFromLinear(source: LinearTaskSourceDisplay): TaskSourceDisplay {
  const href = safeLinearHref(source);
  const scope = [source.workspaceName, ...source.accountLabels].filter(Boolean).join(" · ");
  return {
    provider: "linear",
    itemKind: source.resourceKind,
    relationship: source.relationshipMode === "created_from" ? "origin" : "linked",
    state:
      source.connectionState === "disconnected" ? "disconnected" : href ? "healthy" : "unavailable",
    identity: `${source.identifier ? `${source.identifier} · ` : ""}${source.title}`,
    summary: null,
    scope: scope || null,
    href,
    capturedAt: source.capturedAt,
    lastConfirmedAt: source.lastConfirmedAt,
    confirmation: "live"
  };
}

/** Maps a retained Azure DevOps source from the generic v3 read onto the shared contract. */
export function taskSourceFromAzureDevOps(source: AzureDevOpsTaskSourceDisplay): TaskSourceDisplay {
  const href = safeAzureDevOpsHref(source);
  const location = [source.organizationName, source.projectName, source.repositoryName]
    .filter(Boolean)
    .join(" / ");
  return {
    provider: "azure_devops",
    itemKind: source.itemKind,
    relationship: source.relationshipMode === "created_from" ? "origin" : "linked",
    state:
      source.connectionState === "disconnected" ? "disconnected" : href ? "healthy" : "unavailable",
    identity: `${source.itemKind === "pull_request" ? "PR" : source.typeLabel} #${source.number} · ${source.title}`,
    summary: source.stateLabel,
    scope: [location, ...source.accountLabels].filter(Boolean).join(" · ") || null,
    href,
    capturedAt: source.capturedAt,
    lastConfirmedAt: source.lastConfirmedAt,
    confirmation: "live"
  };
}

function formatInstant(value: string): string {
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

function sourceHref(source: TaskSourceDisplay, linkDisabledReason?: string): string | null {
  if (linkDisabledReason || !linkableStates.has(source.state)) return null;
  return safeExternalHref(source.href);
}

function ProviderMark({ provider }: { provider: TaskSourceProvider }) {
  if (provider === "github") return <GitHubIcon className="size-4 shrink-0" />;
  if (provider === "gmail") return <GmailIcon />;
  if (provider === "linear") return <LayersIcon aria-hidden="true" className="size-4 shrink-0" />;
  if (provider === "azure_devops")
    return <ClipboardListIcon aria-hidden="true" className="size-4 shrink-0" />;
  return <GoogleCalendarIcon />;
}

function SourceMark({ source }: { source: TaskSourceDisplay }) {
  const Glyph = source.state === "healthy" ? null : stateGlyphs[source.state];
  return (
    <span aria-hidden="true" className="relative inline-flex shrink-0">
      <ProviderMark provider={source.provider} />
      {Glyph ? (
        <span
          data-task-source-state-glyph={source.state}
          className="absolute -right-1.5 -bottom-1.5 inline-flex size-3 items-center justify-center rounded-full bg-card text-foreground ring-1 ring-border"
        >
          <Glyph aria-hidden="true" className="size-2" />
        </span>
      ) : null}
    </span>
  );
}

function CompactIndicator({
  sources,
  taskTitle,
  linkDisabledReason,
  className
}: Omit<TaskSourceIndicatorProps, "presentation">) {
  const primary = sources[0]!;
  const additional = sources.length - 1;
  const href = sourceHref(primary, linkDisabledReason);
  const name = taskSourceAccessibleName(primary, taskTitle, {
    action: Boolean(href),
    additionalSources: additional
  });
  const content = (
    <>
      <SourceMark source={primary} />
      <span className="uredan-task-card-action-text max-w-64 truncate text-[0.6875rem]">
        {sourceDetail(primary) || providerLabels[primary.provider]}
      </span>
      {additional > 0 ? (
        <span aria-hidden="true" className="text-[0.6875rem] tabular-nums">
          +{additional}
        </span>
      ) : null}
    </>
  );
  const classes = cn(
    "uredan-task-card-expandable-action inline-flex h-11 min-w-11 max-w-full shrink-0 items-center justify-center gap-1 rounded-md px-2 text-muted-foreground sm:h-8 sm:min-w-8",
    className
  );
  const shared = {
    "data-slot": "task-source",
    "data-assigned": "true",
    "data-source-provider": primary.provider,
    "data-source-state": primary.state,
    "aria-label": name,
    title: sourceTitle(primary, Boolean(href), additional)
  } as const;

  if (!href) {
    return (
      <span role="img" className={classes} {...shared}>
        {content}
      </span>
    );
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={cn(
        classes,
        "outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      )}
      {...shared}
    >
      {content}
    </a>
  );
}

function SourceDetail({
  source,
  taskTitle,
  linkDisabledReason
}: {
  source: TaskSourceDisplay;
  taskTitle: string;
  linkDisabledReason?: string;
}) {
  const provider = providerLabels[source.provider];
  const href = sourceHref(source, linkDisabledReason);
  const sourceLinkable = Boolean(sourceHref(source));
  const notices = [
    stateDescriptions[source.state],
    sourceLinkable && linkDisabledReason ? linkDisabledReason : null
  ].filter(Boolean);
  const context = [source.summary, source.scope].filter(Boolean).join(" · ");
  const times = [
    source.capturedAt ? `Captured ${formatInstant(source.capturedAt)}` : null,
    source.lastConfirmedAt
      ? `Last confirmed${source.confirmation === "at_capture" ? " at capture" : ""} ${formatInstant(
          source.lastConfirmedAt
        )}`
      : null
  ]
    .filter(Boolean)
    .join(" · ");
  const item = itemLabels[source.itemKind];

  return (
    <div
      data-slot="task-source"
      data-source-provider={source.provider}
      data-source-state={source.state}
      className="flex min-w-0 gap-2"
    >
      <span className="mt-0.5 text-muted-foreground">
        <SourceMark source={source} />
      </span>
      <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-1 text-xs">
        <p className="text-muted-foreground">
          {taskSourceRelationshipCopy(source)} · {item[0]!.toUpperCase()}
          {item.slice(1)}
        </p>
        {source.identity ? (
          <p className="max-w-full font-medium break-words text-foreground">{source.identity}</p>
        ) : null}
        {context ? <p className="max-w-full break-words text-muted-foreground">{context}</p> : null}
        {notices.map((notice) => (
          <p key={notice} className="max-w-full break-words text-foreground">
            {notice}
          </p>
        ))}
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            // The name starts with the visible text so speech input and screen
            // readers agree on it (WCAG 2.5.3 label in name).
            aria-label={`Open in ${provider}, ${taskSourceAccessibleName(source, taskTitle)}`}
            className="inline-flex min-h-11 min-w-11 max-w-full items-center gap-1 justify-self-start rounded-md font-medium text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8"
          >
            Open in {provider}
            <ExternalLinkIcon aria-hidden="true" className="size-3 shrink-0" />
          </a>
        ) : null}
        {times ? <p className="max-w-full break-words text-muted-foreground">{times}</p> : null}
      </div>
    </div>
  );
}

/**
 * One provider-neutral source indicator for every canonical task projection.
 * Compact rows show the primary source mark plus `+N`; details list every source.
 */
export function TaskSourceIndicator({
  sources,
  taskTitle,
  presentation = "compact",
  linkDisabledReason,
  className
}: TaskSourceIndicatorProps) {
  if (sources.length === 0) return null;
  if (presentation === "compact") {
    return (
      <CompactIndicator
        sources={sources}
        taskTitle={taskTitle}
        linkDisabledReason={linkDisabledReason}
        className={className}
      />
    );
  }
  if (sources.length === 1) {
    return (
      <div className={cn("min-w-0", className)}>
        <SourceDetail
          source={sources[0]!}
          taskTitle={taskTitle}
          linkDisabledReason={linkDisabledReason}
        />
      </div>
    );
  }
  return (
    <ul aria-label={`${sources.length} sources`} className={cn("grid min-w-0 gap-3", className)}>
      {sources.map((source, index) => (
        <li key={`${source.provider}:${source.identity ?? ""}:${index}`} className="min-w-0">
          <SourceDetail
            source={source}
            taskTitle={taskTitle}
            linkDisabledReason={linkDisabledReason}
          />
        </li>
      ))}
    </ul>
  );
}
