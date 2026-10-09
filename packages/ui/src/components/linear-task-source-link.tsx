"use client";

import { LayersIcon } from "lucide-react";
import { cn } from "../lib/utils";

/** Retained source presentation, separate from the frozen TaskOrigin contract. */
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
export type LinearTaskSourceLinkProps = {
  source: LinearTaskSourceDisplay;
  taskTitle: string;
  className?: string;
  linkDisabledReason?: string;
};

function safeHref(source: LinearTaskSourceDisplay): string | null {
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

function timestamp(value: string): string {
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

export function LinearTaskSourceLink({
  source,
  taskTitle,
  className,
  linkDisabledReason
}: LinearTaskSourceLinkProps) {
  const availableHref = safeHref(source);
  const href = linkDisabledReason ? null : availableHref;
  const kind = source.resourceKind === "issue" ? "Issue" : "Project";
  const title = `${source.identifier ? `${source.identifier} · ` : ""}${source.title}`;
  const context = [
    source.workspaceName,
    ...source.accountLabels,
    source.connectionState === "disconnected" ? "Disconnected" : null
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div data-slot="linear-task-source" className={cn("flex min-w-0 gap-2", className)}>
      <LayersIcon aria-hidden="true" className="mt-2 size-4 shrink-0 text-muted-foreground" />
      <div className="grid min-w-0 flex-1 gap-1 text-xs">
        <p className="text-muted-foreground">
          Linear · {kind} ·{" "}
          {source.relationshipMode === "created_from" ? "Captured from Linear" : "Linked to Linear"}
        </p>
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open ${kind.toLowerCase()} ${title} for ${taskTitle} in Linear`}
            className="inline-flex min-h-11 min-w-11 max-w-full items-center rounded-md py-1 font-medium break-words text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8"
          >
            <span className="min-w-0 break-words">{title}</span>
          </a>
        ) : (
          <p className="font-medium break-words text-foreground">{title}</p>
        )}
        {context ? <p className="break-words text-muted-foreground">{context}</p> : null}
        {!href ? (
          <p className="text-muted-foreground">
            {availableHref && linkDisabledReason
              ? linkDisabledReason
              : "Source link unavailable. Review the connection and selected scope in Integrations."}
          </p>
        ) : null}
        <p className="break-words text-muted-foreground">
          Captured {timestamp(source.capturedAt)} · Last confirmed{" "}
          {timestamp(source.lastConfirmedAt)}
        </p>
      </div>
    </div>
  );
}
