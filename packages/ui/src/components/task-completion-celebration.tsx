"use client";

import { type CSSProperties, useEffect, useState } from "react";

import { cn } from "../lib/utils";

const CONFETTI_COLORS = [
  "var(--primary)",
  "var(--uredan-info-text)",
  "var(--uredan-success-text)",
  "var(--uredan-warning-text)",
  "var(--uredan-error-text)"
] as const;

const CONFETTI_PIECES = Array.from({ length: 36 }, (_, index) => ({
  color: CONFETTI_COLORS[index % CONFETTI_COLORS.length],
  delay: (index % 9) * 42,
  drift: ((index * 37) % 25) - 12,
  durationOffset: (index % 7) * 55,
  left: 2 + ((index * 29) % 96),
  rotation: 420 + ((index * 53) % 520),
  round: index % 5 === 0
}));

export const TASK_COMPLETION_CONFETTI_COUNT = CONFETTI_PIECES.length;

export type TaskCompletionCelebrationProps = {
  burst: number;
  enabled?: boolean;
  durationMs?: number;
  className?: string;
};

function reducedMotionRequested(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  );
}

export function shouldShowTaskCompletionCelebration({
  burst,
  enabled,
  reducedMotion
}: {
  burst: number;
  enabled: boolean;
  reducedMotion: boolean;
}): boolean {
  return enabled && burst > 0 && !reducedMotion;
}

function TaskCompletionCelebration({
  burst,
  enabled = true,
  durationMs = 1_800,
  className
}: TaskCompletionCelebrationProps) {
  const [expiredBurst, setExpiredBurst] = useState(0);
  const visible =
    expiredBurst !== burst &&
    shouldShowTaskCompletionCelebration({
      burst,
      enabled,
      reducedMotion: reducedMotionRequested()
    });

  useEffect(() => {
    if (!visible) return;
    const timeoutId = window.setTimeout(() => setExpiredBurst(burst), durationMs);
    return () => window.clearTimeout(timeoutId);
  }, [burst, durationMs, visible]);

  if (!visible) return null;

  return (
    <div
      key={burst}
      data-slot="task-completion-celebration"
      data-celebration-burst={burst}
      className={cn("pointer-events-none fixed inset-0 z-40 overflow-hidden", className)}
      aria-hidden="true"
    >
      {CONFETTI_PIECES.map((piece, index) => (
        <span
          // The immutable index identifies one deliberately varied visual piece.
          key={index}
          className={cn("uredan-confetti-piece", piece.round && "rounded-full")}
          style={
            {
              left: `${piece.left}%`,
              "--uredan-confetti-color": piece.color,
              "--uredan-confetti-delay": `${piece.delay}ms`,
              "--uredan-confetti-drift": `${piece.drift}vw`,
              "--uredan-confetti-duration": `${Math.max(
                600,
                durationMs - piece.delay - piece.durationOffset / 2
              )}ms`,
              "--uredan-confetti-rotation": `${piece.rotation}deg`
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

export { TaskCompletionCelebration };
