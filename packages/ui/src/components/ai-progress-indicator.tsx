"use client";

import { LoaderCircleIcon } from "lucide-react";

import { cn } from "../lib/utils";

export type AiProgressIndicatorProps = {
  /** Accessible description of the work in progress, such as "Estimating planned time". */
  label: string;
  /**
   * Hides the indicator from assistive technology. Use inside a control that
   * already announces the same pending work through its own accessible name.
   */
  decorative?: boolean;
  className?: string;
};

/**
 * Quiet, reduced-motion-safe progress glyph for bounded AI reasoning that the
 * product performs on the user's behalf. It carries no provider branding and no
 * determinate percentage because the work is short and cannot be measured.
 */
function AiProgressIndicator({ label, decorative = false, className }: AiProgressIndicatorProps) {
  return (
    <span
      role={decorative ? undefined : "status"}
      aria-hidden={decorative || undefined}
      data-ai-progress-indicator
      className={cn("inline-flex shrink-0 items-center text-muted-foreground", className)}
    >
      <LoaderCircleIcon
        className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
        aria-hidden="true"
      />
      {decorative ? null : <span className="sr-only">{label}</span>}
    </span>
  );
}

export { AiProgressIndicator };
