export default function TasksLoading() {
  return (
    <main className="min-h-dvh bg-stone-50" aria-label="Loading Tasks">
      <div className="h-16 border-b border-border bg-background" />
      <div className="grid min-h-[calc(100dvh-4rem)] md:grid-cols-[15rem_minmax(0,1fr)]">
        <div className="hidden border-r border-border bg-background md:block" />
        <div className="mx-auto grid w-full max-w-4xl gap-3 p-6" role="status">
          <span className="sr-only">Loading Tasks…</span>
          {Array.from({ length: 6 }, (_, index) => (
            <div
              key={index}
              className="h-16 animate-pulse rounded-lg border border-border bg-background motion-reduce:animate-none"
            />
          ))}
        </div>
      </div>
    </main>
  );
}
