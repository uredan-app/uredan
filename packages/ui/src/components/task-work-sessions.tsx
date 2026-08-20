"use client";

import { BotIcon, ExternalLinkIcon, LoaderCircleIcon, XIcon } from "lucide-react";

import { cn } from "../lib/utils";
import { Button } from "./button";

export type TaskWorkSessionSummary = Readonly<{
  id: string;
  provider: string;
  clientName: string;
  role: "worker" | "reviewer" | "verifier";
  status: "working" | "waiting" | "completed" | "failed" | "cancelled";
  referenceUrl: string | null;
  updatedAt: string;
}>;

export type TaskWorkSessionsProps = {
  sessions: readonly TaskWorkSessionSummary[];
  variant?: "compact" | "details";
  readOnly?: boolean;
  cancelDisabledReason?: string;
  cancelPendingId?: string | null;
  onCancel?: (session: TaskWorkSessionSummary) => void;
  className?: string;
};

const activeStatuses = new Set<TaskWorkSessionSummary["status"]>(["working", "waiting"]);

function safeSessionHref(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ["https:", "codex:"].includes(url.protocol) && !url.username && !url.password
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function sessionLabel(session: TaskWorkSessionSummary): string {
  const role = session.role === "worker" ? "working" : session.role;
  return `${session.clientName}, ${role}, ${session.status}`;
}

function TaskWorkSessions({
  sessions,
  variant = "compact",
  readOnly = false,
  cancelDisabledReason,
  cancelPendingId = null,
  onCancel,
  className
}: TaskWorkSessionsProps) {
  const visible =
    variant === "compact" ? sessions.filter(({ status }) => activeStatuses.has(status)) : sessions;
  if (visible.length === 0) return null;

  if (variant === "compact") {
    const shown = visible.slice(0, 2);
    return (
      <span
        data-slot="task-work-sessions"
        className={cn("inline-flex min-w-0 items-center", className)}
      >
        {shown.map((session) => {
          const href = safeSessionHref(session.referenceUrl);
          const content = (
            <>
              <BotIcon className="size-3.5" aria-hidden="true" />
              <span aria-hidden="true" className="uredan-task-card-action-text max-w-20 truncate">
                {session.clientName}
              </span>
            </>
          );
          return href ? (
            <a
              key={session.id}
              href={href}
              target={href.startsWith("https:") ? "_blank" : undefined}
              rel={href.startsWith("https:") ? "noreferrer" : undefined}
              aria-label={`Open ${sessionLabel(session)}`}
              className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-[0.6875rem] text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8"
            >
              {content}
            </a>
          ) : (
            <span
              key={session.id}
              role="img"
              aria-label={sessionLabel(session)}
              className="inline-flex min-h-11 items-center gap-1 px-2 text-[0.6875rem] text-muted-foreground sm:min-h-8"
            >
              {content}
            </span>
          );
        })}
        {visible.length > shown.length ? (
          <span
            className="px-1 text-[0.6875rem] text-muted-foreground"
            aria-label={`${visible.length - shown.length} more work sessions`}
          >
            +{visible.length - shown.length}
          </span>
        ) : null}
      </span>
    );
  }

  return (
    <ul data-slot="task-work-sessions" className={cn("space-y-2", className)}>
      {visible.map((session) => {
        const href = safeSessionHref(session.referenceUrl);
        const active = activeStatuses.has(session.status);
        const pending = cancelPendingId === session.id;
        return (
          <li
            key={session.id}
            className="flex min-w-0 items-center gap-2 rounded-md border border-border bg-muted/35 px-3 py-2"
          >
            <BotIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{session.clientName}</span>
              <span className="block text-xs capitalize text-muted-foreground">
                {session.role} · {session.status}
              </span>
            </span>
            {href ? (
              <a
                href={href}
                target={href.startsWith("https:") ? "_blank" : undefined}
                rel={href.startsWith("https:") ? "noreferrer" : undefined}
                aria-label={`Open ${session.clientName} work session`}
                className="grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring sm:size-8"
              >
                <ExternalLinkIcon aria-hidden="true" />
              </a>
            ) : null}
            {active && onCancel ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={readOnly || pending}
                title={readOnly ? cancelDisabledReason : undefined}
                aria-label={`Cancel ${session.clientName} work session`}
                aria-busy={pending || undefined}
                onClick={() => onCancel(session)}
              >
                {pending ? (
                  <LoaderCircleIcon
                    className="animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                ) : (
                  <XIcon aria-hidden="true" />
                )}
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export { TaskWorkSessions };
