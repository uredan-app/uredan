"use client";

import { AlertCircleIcon, CheckCircle2Icon, Clock3Icon, LockKeyholeIcon } from "lucide-react";

import { cn } from "../lib/utils";
import { Button } from "./button";

export type EntitlementStatus = "trialing" | "active" | "past_due" | "expired" | "read_only";

export type TrialBannerProps = {
  status: EntitlementStatus;
  trialEndsAt?: Date | string | number;
  now?: Date | string | number;
  onUpgrade?: () => void;
  compact?: boolean;
  className?: string;
};

export type TrialTimeRemaining = {
  expired: boolean;
  totalMilliseconds: number;
  days: number;
  hours: number;
  minutes: number;
  label: string;
};

function toTimestamp(value: Date | string | number): number {
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

function getTrialTimeRemaining(
  trialEndsAt: Date | string | number,
  now: Date | string | number = Date.now()
): TrialTimeRemaining {
  const totalMilliseconds = Math.max(0, toTimestamp(trialEndsAt) - toTimestamp(now));
  const totalMinutes = Math.ceil(totalMilliseconds / 60_000);
  const days = Math.floor(totalMinutes / 1_440);
  const hours = Math.floor((totalMinutes % 1_440) / 60);
  const minutes = totalMinutes % 60;
  const expired = totalMilliseconds === 0;

  let label = "Trial ended";
  if (!expired && days > 0) {
    label = `${days}d ${hours}h left`;
  } else if (!expired && hours > 0) {
    label = `${hours}h ${minutes}m left`;
  } else if (!expired) {
    label = `${Math.max(1, minutes)}m left`;
  }

  return { expired, totalMilliseconds, days, hours, minutes, label };
}

const bannerContent = {
  active: {
    title: "You’re subscribed",
    description: "Your planner has full access.",
    action: null,
    icon: CheckCircle2Icon
  },
  past_due: {
    title: "Payment needs attention",
    description: "Update your billing details to keep full planner access after the grace period.",
    action: "Manage billing",
    icon: AlertCircleIcon
  },
  expired: {
    title: "Your free trial has ended",
    description: "Your tasks are safe and readable. Choose a plan to continue making changes.",
    action: "Choose a plan",
    icon: LockKeyholeIcon
  },
  read_only: {
    title: "Your planner is read-only",
    description: "Your tasks are safe. Restore a subscription to create, edit, or move them.",
    action: "View plans",
    icon: LockKeyholeIcon
  }
} as const;

function TrialBanner({
  status,
  trialEndsAt,
  now,
  onUpgrade,
  compact = false,
  className
}: TrialBannerProps) {
  const trialRemaining =
    status === "trialing" && trialEndsAt ? getTrialTimeRemaining(trialEndsAt, now) : null;
  const content =
    status === "trialing"
      ? {
          title: "Your free trial is active",
          description: trialRemaining
            ? `${trialRemaining.label}. No card required.`
            : "You have full access during your 3-day trial. No card required.",
          action: "Choose a plan",
          icon: Clock3Icon
        }
      : bannerContent[status];
  const Icon = content.icon;
  const urgent = status === "past_due" || status === "expired";

  return (
    <section
      data-slot="trial-banner"
      role={urgent ? "alert" : "status"}
      className={cn(
        "flex w-full self-stretch items-center gap-3 rounded-lg border border-border bg-muted text-foreground",
        compact ? "px-3 py-2.5" : "px-4 py-3",
        urgent && "border-warning-border bg-warning-surface",
        className
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "grid size-8 shrink-0 place-content-center rounded-full bg-background text-muted-foreground shadow-sm [&_svg]:size-4",
          urgent && "text-warning-foreground"
        )}
      >
        <Icon />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{content.title}</p>
        {!compact ? (
          <p className="mt-0.5 text-xs leading-5 text-foreground">{content.description}</p>
        ) : null}
      </div>
      {content.action && onUpgrade ? (
        <Button
          type="button"
          size="sm"
          variant={urgent ? "default" : "outline"}
          onClick={onUpgrade}
          className="shrink-0"
        >
          {content.action}
        </Button>
      ) : null}
    </section>
  );
}

export { TrialBanner, getTrialTimeRemaining };
