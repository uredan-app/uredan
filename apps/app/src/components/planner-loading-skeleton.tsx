const PULSE = "animate-pulse bg-muted motion-reduce:animate-none";

function PlannerTaskSkeleton() {
  return (
    <div
      data-loading-task-row
      className="rounded-lg bg-card px-3 py-3 shadow-sm"
      aria-hidden="true"
    >
      <div className={`h-4 w-3/4 rounded ${PULSE}`} />
      <div className="mt-3 flex gap-2">
        <div className={`size-6 rounded-md ${PULSE}`} />
        <div className={`h-6 w-16 rounded-md ${PULSE}`} />
      </div>
    </div>
  );
}

function PlannerColumnSkeleton({ braindump = false }: { braindump?: boolean }) {
  return (
    <section
      data-loading-region={braindump ? "planner-braindump" : "planner-day"}
      className={
        braindump
          ? "hidden h-full w-[20rem] shrink-0 rounded-xl border border-border bg-background/80 p-3 backdrop-blur-xl md:block"
          : "h-full w-[min(86vw,19.5rem)] shrink-0 rounded-xl border border-border bg-background/80 p-3 backdrop-blur-xl md:w-[18rem] 2xl:w-[19.5rem]"
      }
      aria-hidden="true"
    >
      <div className="flex min-h-10 items-center justify-between gap-3">
        <div className={`h-5 ${braindump ? "w-24" : "w-20"} rounded ${PULSE}`} />
        <div className={`size-8 rounded-md ${PULSE}`} />
      </div>
      <div className="mt-2 grid gap-2">
        <div className="rounded-lg bg-card px-3 py-3 shadow-sm">
          <div className={`h-5 w-28 rounded ${PULSE}`} />
        </div>
        <PlannerTaskSkeleton />
        <PlannerTaskSkeleton />
      </div>
    </section>
  );
}

export function PlannerLoadingSkeleton() {
  return (
    <main
      className="uredan-app-canvas min-h-[calc(100dvh-3rem-env(safe-area-inset-top))] overflow-hidden p-2 text-foreground sm:p-4 md:h-[calc(100dvh-3rem-env(safe-area-inset-top)-1px)] md:min-h-0"
      data-uredan-theme-scope
      aria-label="Loading Planner"
    >
      <div className="mb-3 flex items-center justify-between gap-3 px-1" aria-hidden="true">
        <div className={`h-8 w-40 rounded-md ${PULSE}`} />
        <div className="flex gap-2">
          <div className={`size-9 rounded-md ${PULSE}`} />
          <div className={`size-9 rounded-md ${PULSE}`} />
        </div>
      </div>
      <div className="flex h-[calc(100dvh-7.25rem-env(safe-area-inset-top))] min-h-0 gap-3 overflow-hidden">
        <PlannerColumnSkeleton braindump />
        <PlannerColumnSkeleton />
        <div className="hidden md:block">
          <PlannerColumnSkeleton />
        </div>
        <div className="hidden lg:block">
          <PlannerColumnSkeleton />
        </div>
      </div>
      <span className="sr-only" role="status">
        Loading Planner…
      </span>
    </main>
  );
}
