"use client";

import { Button } from "@uredan/ui";

export default function PlannerError({
  reset
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main
      className="uredan-app-canvas grid min-h-dvh place-items-center pb-[max(1.25rem,env(safe-area-inset-bottom))] pl-[max(1.25rem,env(safe-area-inset-left))] pr-[max(1.25rem,env(safe-area-inset-right))] pt-[max(1.25rem,env(safe-area-inset-top))]"
      data-uredan-theme-scope
    >
      <section className="max-w-md rounded-xl border bg-card p-8 text-center text-card-foreground shadow-sm">
        <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
          Planner unavailable
        </p>
        <h1 className="mt-3 text-xl font-semibold">We couldn’t load this moment.</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Your tasks are still safe. Try loading the planner again.
        </p>
        <Button className="mt-6" onClick={reset}>
          Try again
        </Button>
      </section>
    </main>
  );
}
