"use client";

import { AlertTriangleIcon, CheckIcon, CircleDashedIcon, LoaderCircleIcon } from "lucide-react";
import { useEffect, useState, type Ref } from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger
} from "./popover";

export type SyncStatusActivity = {
  id: string;
  label: string;
  startedAt: string;
  finishedAt: string | null;
  status: "syncing" | "succeeded" | "failed" | "cancelled";
  counts: readonly { label: string; value: number }[];
};

export type SyncStatusProps = {
  activities: readonly SyncStatusActivity[];
  timeZone: string;
  pendingCount?: number;
  offline?: boolean;
  needsAttention?: boolean;
  onReview?: () => void;
  triggerRef?: Ref<HTMLButtonElement>;
};

function duration(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1_000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m ${seconds % 60}s`;
}

function friendlyDate(instant: string, now: number, timeZone: string) {
  const value = new Date(instant);
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  });
  const dayNumber = (instant: Date | number) => {
    const parts = day.formatToParts(instant);
    const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value);
    return Date.UTC(part("year"), part("month") - 1, part("day"));
  };
  const calendarDay = dayNumber(value);
  const today = dayNumber(now);
  const previousDay = today - 86_400_000;
  const date =
    calendarDay === today
      ? "Today"
      : calendarDay === previousDay
        ? "Yesterday"
        : new Intl.DateTimeFormat("en-US", {
            timeZone,
            month: "short",
            day: "numeric",
            year: "numeric"
          }).format(value);
  const clock = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit"
  }).format(value);
  return `${date} at ${clock}`;
}

const statusLabels = {
  syncing: "Syncing",
  succeeded: "Completed",
  failed: "Couldn’t sync",
  cancelled: "Cancelled"
};

export function SyncStatus({
  activities,
  timeZone,
  pendingCount = 0,
  offline = false,
  needsAttention = false,
  onReview,
  triggerRef
}: SyncStatusProps) {
  const active = activities.some((activity) => activity.status === "syncing");
  const [open, setOpen] = useState(false);
  const [grace, setGrace] = useState(active);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (active) {
      setGrace(true);
      return;
    }
    const timer = window.setTimeout(() => setGrace(false), 1_200);
    return () => window.clearTimeout(timer);
  }, [active]);

  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [open]);

  const visible =
    active || grace || open || pendingCount > 0 || needsAttention || Boolean(onReview);
  const hasHistory = activities.length > 0;
  return (
    <div
      data-sync-status-slot
      className="group/sync-status flex size-8 shrink-0 items-center justify-center max-md:size-11"
    >
      {hasHistory || onReview ? (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            ref={triggerRef}
            render={<Button type="button" variant="ghost" size="icon-sm" />}
            aria-label={active ? "Sync details, syncing" : "Sync details"}
            data-sync-status-trigger
            className={cn(
              "group-hover/sync-status:[transform:scale(1)] group-hover/sync-status:opacity-100 group-hover/sync-status:duration-[120ms] group-focus-within/sync-status:[transform:scale(1)] group-focus-within/sync-status:opacity-100 group-focus-within/sync-status:duration-[120ms] starting:[transform:scale(.9)] starting:opacity-0 max-md:size-11 text-muted-foreground transition-[opacity,transform] duration-[180ms] motion-reduce:transition-none",
              visible
                ? "[transform:scale(1)] opacity-100 duration-[120ms]"
                : "[transform:scale(.9)] opacity-0"
            )}
          >
            {active ? (
              <LoaderCircleIcon
                aria-hidden="true"
                className="animate-spin motion-reduce:animate-none"
              />
            ) : needsAttention || activities[0]?.status === "failed" ? (
              <AlertTriangleIcon aria-hidden="true" />
            ) : activities[0]?.status === "cancelled" ? (
              <CircleDashedIcon aria-hidden="true" />
            ) : (
              <CheckIcon aria-hidden="true" />
            )}
          </PopoverTrigger>
          <PopoverContent align="end" className="w-[min(22rem,calc(100vw-1rem))] p-3">
            <PopoverHeader>
              <PopoverTitle>Sync activity</PopoverTitle>
              <PopoverDescription>
                {active
                  ? "Updating this planner in the background."
                  : "No sync is running in this tab."}
                {pendingCount > 0
                  ? ` ${pendingCount} ${pendingCount === 1 ? "change" : "changes"} waiting${offline ? " for a connection" : " to sync"}.`
                  : ""}
              </PopoverDescription>
            </PopoverHeader>
            {hasHistory ? (
              <ul
                className="grid max-h-[min(24rem,60dvh)] gap-3 overflow-y-auto"
                aria-label="Recent sync activity"
              >
                {activities.map((activity) => (
                  <li key={activity.id} className="rounded-md border border-border p-3 text-xs">
                    <div className="flex items-start justify-between gap-3">
                      <span className="font-semibold text-foreground">{activity.label}</span>
                      <span className="shrink-0 text-muted-foreground">
                        {statusLabels[activity.status]}
                      </span>
                    </div>
                    <dl className="mt-2 grid gap-1 text-muted-foreground">
                      <div>
                        <dt className="inline">Started </dt>
                        <dd className="inline">
                          <time dateTime={activity.startedAt}>
                            {friendlyDate(activity.startedAt, now, timeZone)}
                          </time>
                        </dd>
                      </div>
                      <div>
                        <dt className="inline">
                          {activity.status === "syncing" ? "Elapsed " : "Duration "}
                        </dt>
                        <dd className="inline tabular-nums">
                          {duration(
                            (activity.finishedAt ? Date.parse(activity.finishedAt) : now) -
                              Date.parse(activity.startedAt)
                          )}
                        </dd>
                      </div>
                      {activity.finishedAt ? (
                        <div>
                          <dt className="inline">Finished </dt>
                          <dd className="inline">
                            <time dateTime={activity.finishedAt}>
                              {friendlyDate(activity.finishedAt, now, timeZone)}
                            </time>
                          </dd>
                        </div>
                      ) : null}
                      {activity.counts.map((count) => (
                        <div key={count.label} className="flex justify-between gap-3">
                          <dt>{count.label}</dt>
                          <dd className="tabular-nums text-foreground">
                            {count.value.toLocaleString("en-US")}
                          </dd>
                        </div>
                      ))}
                    </dl>
                    {activity.counts.length === 0 ? (
                      <p className="mt-2 text-muted-foreground">
                        {activity.status === "syncing" ? "Waiting for data…" : "No data received."}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">No sync activity yet.</p>
            )}
            <p className="mt-3 text-xs leading-5 text-muted-foreground">
              Counts show confirmed changes and records.
            </p>
            {onReview ? (
              <Button
                type="button"
                variant="outline"
                className="mt-3 w-full"
                onClick={() => {
                  setOpen(false);
                  onReview();
                }}
              >
                Review queued changes
              </Button>
            ) : null}
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  );
}
