const PULSE = "animate-pulse bg-muted motion-reduce:animate-none";

function HeaderSkeleton() {
  return (
    <header
      data-loading-region="app-header"
      className="border-b border-border bg-background/80 pt-[env(safe-area-inset-top)] backdrop-blur-xl"
      aria-hidden="true"
    >
      <div className="relative flex h-16 items-center gap-3 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:pl-[max(1.25rem,env(safe-area-inset-left))] sm:pr-[max(1.25rem,env(safe-area-inset-right))]">
        <div className={`size-8 shrink-0 rounded-full ${PULSE}`} />
        <div className="hidden items-center gap-2 lg:flex">
          <div className={`h-8 w-24 rounded-md ${PULSE}`} />
          <div className={`h-8 w-20 rounded-md ${PULSE}`} />
        </div>
        <div className="flex min-w-0 flex-1 items-center justify-center gap-2 lg:absolute lg:left-1/2 lg:flex-none lg:-translate-x-1/2">
          <div className={`size-8 rounded-md ${PULSE}`} />
          <div className={`h-5 w-28 rounded-md ${PULSE}`} />
          <div className={`size-8 rounded-md ${PULSE}`} />
        </div>
        <div className={`hidden h-8 w-24 rounded-md sm:block ${PULSE}`} />
        <div className={`size-9 shrink-0 rounded-full ${PULSE}`} />
      </div>
    </header>
  );
}

function TaskRowSkeleton() {
  return (
    <div
      data-loading-task-row
      className="rounded-lg bg-card px-3 py-3 shadow-sm"
      aria-hidden="true"
    >
      <div className={`h-4 w-4/5 rounded ${PULSE}`} />
      <div className="mt-3 flex gap-2">
        <div className={`size-6 rounded-md ${PULSE}`} />
        <div className={`h-6 w-14 rounded-md ${PULSE}`} />
        <div className={`h-6 w-10 rounded-md ${PULSE}`} />
      </div>
    </div>
  );
}

function PlannerColumnSkeleton({ backlog = false }: { backlog?: boolean }) {
  return (
    <section
      data-loading-region={backlog ? "planner-backlog" : "planner-day"}
      className="w-[18rem] shrink-0 2xl:w-[19.5rem]"
      aria-hidden="true"
    >
      <div className="flex min-h-12 items-center justify-between gap-3 px-1 py-1.5">
        <div className="grid gap-1.5">
          <div className={`h-4 w-20 rounded ${PULSE}`} />
          <div className={`h-3 w-14 rounded ${PULSE}`} />
        </div>
        <div className={`h-3 w-8 rounded ${PULSE}`} />
      </div>
      <div className="grid gap-2 px-1 py-2">
        <div className="rounded-lg bg-card px-3 py-3 shadow-sm">
          <div className={`h-5 w-28 rounded ${PULSE}`} />
        </div>
        <TaskRowSkeleton />
        <TaskRowSkeleton />
      </div>
    </section>
  );
}

function BraindumpSkeleton() {
  return (
    <aside
      data-loading-region="planner-braindump"
      className="hidden h-full w-80 shrink-0 rounded-xl border border-border bg-background/80 p-3 backdrop-blur-xl md:block"
      aria-hidden="true"
    >
      <div className="flex min-h-10 items-center justify-between gap-3">
        <div className={`h-5 w-24 rounded ${PULSE}`} />
        <div className={`size-8 rounded-md ${PULSE}`} />
      </div>
      <div className="mt-2 grid gap-2">
        <div className="rounded-lg bg-card px-3 py-3 shadow-sm">
          <div className={`h-5 w-28 rounded ${PULSE}`} />
        </div>
        <TaskRowSkeleton />
        <TaskRowSkeleton />
      </div>
    </aside>
  );
}

export default function PlannerLoading() {
  return (
    <main
      className="uredan-app-canvas flex min-h-dvh flex-col text-foreground md:h-dvh md:min-h-0 md:overflow-hidden"
      data-uredan-theme-scope
      aria-label="Loading planner"
    >
      <HeaderSkeleton />

      <div
        data-loading-region="planner-mobile-strip"
        className="flex gap-2 overflow-hidden border-b border-border bg-background/80 px-2 py-2 backdrop-blur-xl md:hidden"
        aria-hidden="true"
      >
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className={`h-14 min-w-[5.25rem] rounded-lg ${PULSE}`} />
        ))}
      </div>

      <div className="mx-auto flex w-full max-w-[192rem] flex-1 flex-col overflow-hidden pb-[calc(5.25rem+env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] sm:pl-[max(1rem,env(safe-area-inset-left))] sm:pr-[max(1rem,env(safe-area-inset-right))] md:min-h-0 md:pb-4 md:pt-3">
        <div className="grid gap-2 px-1 py-2 md:hidden" aria-hidden="true">
          <div className="rounded-lg bg-card px-3 py-3 shadow-sm">
            <div className={`h-5 w-32 rounded ${PULSE}`} />
          </div>
          <TaskRowSkeleton />
          <TaskRowSkeleton />
          <TaskRowSkeleton />
        </div>

        <div
          data-loading-region="planner-layout"
          className="hidden min-h-0 flex-1 gap-3 overflow-hidden md:flex"
        >
          <BraindumpSkeleton />
          <div className="flex min-w-0 flex-1 gap-3 overflow-hidden">
            <PlannerColumnSkeleton backlog />
            {Array.from({ length: 3 }, (_, index) => (
              <PlannerColumnSkeleton key={index} />
            ))}
          </div>
        </div>
      </div>

      <div
        data-loading-region="mobile-navigation"
        className="fixed inset-x-0 bottom-0 h-[calc(4.25rem+env(safe-area-inset-bottom))] border-t border-border bg-background/80 backdrop-blur-xl md:hidden"
        aria-hidden="true"
      />
      <span className="sr-only" role="status">
        Loading your planner…
      </span>
    </main>
  );
}
