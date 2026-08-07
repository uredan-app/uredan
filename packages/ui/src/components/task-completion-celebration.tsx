"use client";

import { useEffect, useMemo, useState } from "react";
import Confetti from "react-confetti-boom";

import { cn } from "../lib/utils";
import type { TaskCompletionOrigin } from "./task-card";

const CONFETTI_COLOR_TOKENS = [
  "--uredan-info",
  "--uredan-success",
  "--uredan-warning",
  "--uredan-error-text",
  "--uredan-planning-accent"
] as const;

const FALLBACK_CONFETTI_COLORS = ["#0284c7", "#15803d", "#d97706", "#b91c1c", "#78716c"];

export const TASK_COMPLETION_CONFETTI_COUNT = 36;

export type TaskCompletionCelebrationProps = {
  burst: number;
  enabled?: boolean;
  durationMs?: number;
  origin?: TaskCompletionOrigin;
  className?: string;
};

function resolveHexCustomProperty(
  styles: CSSStyleDeclaration,
  property: string,
  visited = new Set<string>()
): string | null {
  if (visited.has(property)) return null;
  visited.add(property);

  const value = styles.getPropertyValue(property).trim();
  if (/^#[\da-f]{6}$/i.test(value)) return value;

  const reference = value.match(/^var\(\s*(--[^,\s)]+)/)?.[1];
  return reference ? resolveHexCustomProperty(styles, reference, visited) : null;
}

function resolveTaskCompletionColors(): string[] {
  if (typeof document === "undefined") return FALLBACK_CONFETTI_COLORS;
  const themeScope =
    document.querySelector<HTMLElement>("[data-uredan-theme-scope]") ?? document.documentElement;
  const styles = window.getComputedStyle(themeScope);
  return CONFETTI_COLOR_TOKENS.map(
    (token, index) => resolveHexCustomProperty(styles, token) ?? FALLBACK_CONFETTI_COLORS[index]!
  );
}

export function normalizeTaskCompletionOrigin(
  origin: TaskCompletionOrigin | undefined,
  viewportWidth: number,
  viewportHeight: number
): TaskCompletionOrigin {
  if (!origin || viewportWidth <= 0 || viewportHeight <= 0) return { x: 0.5, y: 0.5 };
  return {
    x: Math.max(0, Math.min(1, origin.x / viewportWidth)),
    y: Math.max(0, Math.min(1, origin.y / viewportHeight))
  };
}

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
  origin,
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
  const normalizedOrigin = normalizeTaskCompletionOrigin(
    origin,
    typeof window === "undefined" ? 0 : window.innerWidth,
    typeof window === "undefined" ? 0 : window.innerHeight
  );
  const colors = useMemo(
    () => (visible ? resolveTaskCompletionColors() : FALLBACK_CONFETTI_COLORS),
    [visible]
  );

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
      data-celebration-origin-x={normalizedOrigin.x.toFixed(4)}
      data-celebration-origin-y={normalizedOrigin.y.toFixed(4)}
      className={cn("pointer-events-none fixed inset-0 z-40 overflow-hidden", className)}
      aria-hidden="true"
    >
      <Confetti
        key={burst}
        mode="boom"
        x={normalizedOrigin.x}
        y={normalizedOrigin.y}
        particleCount={TASK_COMPLETION_CONFETTI_COUNT}
        shapeSize={7}
        deg={270}
        spreadDeg={42}
        launchSpeed={1.1}
        opacityDeltaMultiplier={2.5}
        colors={colors}
        className="pointer-events-none"
        style={{ position: "fixed", inset: 0, width: "100vw", height: "100dvh" }}
      />
    </div>
  );
}

export { TaskCompletionCelebration };
