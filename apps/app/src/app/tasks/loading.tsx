const PULSE = "animate-pulse bg-muted motion-reduce:animate-none";

function HeaderSkeleton() {
  return (
    <header
      data-loading-region="app-header"
      className="border-b border-border bg-background/80 pt-[env(safe-area-inset-top)] backdrop-blur-xl"
      aria-hidden="true"
    >
      <div className="flex h-16 items-center gap-3 px-[max(0.75rem,env(safe-area-inset-left))] sm:px-[max(1.25rem,env(safe-area-inset-left))]">
        <div className={`size-8 shrink-0 rounded-full ${PULSE}`} />
        <div className="hidden items-center gap-2 md:flex">
          <div className={`h-8 w-24 rounded-md ${PULSE}`} />
          <div className={`h-8 w-20 rounded-md ${PULSE}`} />
        </div>
        <span className="flex-1" />
        <div className={`h-8 w-24 rounded-md ${PULSE}`} />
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
      <div className={`h-4 w-3/4 rounded ${PULSE}`} />
      <div className="mt-3 flex gap-2">
        <div className={`size-6 rounded-md ${PULSE}`} />
        <div className={`h-6 w-16 rounded-md ${PULSE}`} />
        <div className={`h-6 w-12 rounded-md ${PULSE}`} />
      </div>
    </div>
  );
}

function BraindumpSkeleton() {
  return (
    <aside
      data-loading-region="tasks-braindump"
      className="hidden h-[calc(100dvh-5.5rem-env(safe-area-inset-top))] rounded-xl border border-border bg-background/80 p-3 backdrop-blur-xl md:block"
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

function NavigationSkeleton() {
  return (
    <aside
      data-loading-region="task-library-navigation"
      className="hidden rounded-xl border border-border bg-background/80 p-3 backdrop-blur-xl md:block"
      aria-hidden="true"
    >
      {Array.from({ length: 3 }, (_, sectionIndex) => (
        <div key={sectionIndex} className={sectionIndex === 0 ? "" : "mt-5"}>
          <div className={`mb-2 h-3 w-16 rounded ${PULSE}`} />
          <div className="grid gap-1">
            {Array.from({ length: sectionIndex === 0 ? 4 : 2 }, (_, itemIndex) => (
              <div key={itemIndex} className={`h-9 rounded-lg ${PULSE}`} />
            ))}
          </div>
        </div>
      ))}
    </aside>
  );
}

export default function TasksLoading() {
  return (
    <main
      className="uredan-app-canvas min-h-dvh w-full max-w-full overflow-x-clip text-foreground"
      data-uredan-theme-scope
      aria-label="Loading Tasks"
    >
      <HeaderSkeleton />

      <div className="min-w-0 md:grid md:grid-cols-[20rem_minmax(0,1fr)] md:items-start md:gap-3 md:p-3">
        <BraindumpSkeleton />

        <section
          data-loading-region="task-library"
          className="grid min-h-[calc(100dvh-5rem)] min-w-0 grid-cols-1 md:min-h-[calc(100dvh-5.5rem-env(safe-area-inset-top))] md:grid-cols-[15rem_minmax(0,1fr)] md:gap-3"
          aria-hidden="true"
        >
          <NavigationSkeleton />
          <div
            data-loading-region="task-library-content"
            className="min-w-0 md:overflow-hidden md:rounded-xl md:border md:border-border md:bg-background/80 md:backdrop-blur-xl"
          >
            <div className="border-b border-border bg-background/95 px-3 py-3 backdrop-blur md:px-6">
              <div className="flex items-center justify-between gap-3">
                <div className="grid gap-2">
                  <div className={`h-5 w-24 rounded ${PULSE}`} />
                  <div className={`h-3 w-52 max-w-[55vw] rounded ${PULSE}`} />
                </div>
                <div className={`h-8 w-20 rounded-md ${PULSE}`} />
              </div>
              <div className={`mt-3 h-10 w-full rounded-md md:hidden ${PULSE}`} />
            </div>

            <div className="mx-auto grid w-full max-w-4xl gap-2 p-3 pb-24 md:p-6">
              {Array.from({ length: 5 }, (_, index) => (
                <TaskRowSkeleton key={index} />
              ))}
            </div>
          </div>
        </section>
      </div>

      <div
        data-loading-region="mobile-navigation"
        className="fixed inset-x-0 bottom-0 h-[calc(4.25rem+env(safe-area-inset-bottom))] border-t border-border bg-background/80 backdrop-blur-xl md:hidden"
        aria-hidden="true"
      />
      <span className="sr-only" role="status">
        Loading Tasks…
      </span>
    </main>
  );
}
