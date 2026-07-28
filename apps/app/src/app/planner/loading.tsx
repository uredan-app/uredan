export default function PlannerLoading() {
  return (
    <main
      className="min-h-dvh bg-stone-50 pt-[env(safe-area-inset-top)]"
      aria-label="Loading planner"
    >
      <div className="h-16 animate-pulse border-b bg-white motion-reduce:animate-none" />
      <div className="grid gap-3 pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-4 md:grid-cols-[repeat(3,minmax(18rem,1fr))_20rem]">
        {Array.from({ length: 4 }, (_, index) => (
          <div
            key={index}
            className="h-[34rem] animate-pulse rounded-xl border bg-white motion-reduce:animate-none"
          />
        ))}
      </div>
      <span className="sr-only">Loading your planner…</span>
    </main>
  );
}
