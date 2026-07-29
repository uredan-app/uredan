export default function PlannerLoading() {
  return (
    <main
      className="uredan-app-canvas min-h-dvh pt-[env(safe-area-inset-top)]"
      data-uredan-theme-scope
      aria-label="Loading planner"
    >
      <div className="h-16 animate-pulse border-b bg-background motion-reduce:animate-none" />
      <div className="grid gap-3 pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-4 md:grid-cols-[repeat(3,minmax(18rem,1fr))_20rem]">
        {Array.from({ length: 4 }, (_, index) => (
          <div
            key={index}
            className="h-[34rem] animate-pulse rounded-xl border bg-card motion-reduce:animate-none"
          />
        ))}
      </div>
      <span className="sr-only">Loading your planner…</span>
    </main>
  );
}
