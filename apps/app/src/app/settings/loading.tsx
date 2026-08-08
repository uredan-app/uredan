export default function SettingsLoading() {
  return (
    <main
      className="uredan-app-canvas min-h-dvh pt-[env(safe-area-inset-top)]"
      data-uredan-theme-scope
      aria-label="Loading Settings"
    >
      <div className="sticky top-0 h-16 border-b border-border bg-background/80 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
        <div className="flex h-full items-center gap-3 px-3 sm:px-5">
          <div className="size-9 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
          <div className="hidden h-8 w-44 animate-pulse rounded-md bg-muted motion-reduce:animate-none md:block" />
          <span className="flex-1" />
          <div className="hidden h-8 w-24 animate-pulse rounded-md bg-muted motion-reduce:animate-none sm:block" />
          <div className="size-9 animate-pulse rounded-full bg-muted motion-reduce:animate-none" />
        </div>
      </div>
      <div
        className="mx-auto grid w-full max-w-6xl gap-6 p-4 pt-8 sm:p-6 sm:pt-8 lg:grid-cols-[15rem_minmax(0,1fr)]"
        role="status"
      >
        <span className="sr-only">Loading Settings…</span>
        <div className="hidden h-80 animate-pulse rounded-xl border border-border bg-card motion-reduce:animate-none lg:block" />
        <div className="grid gap-4">
          {Array.from({ length: 4 }, (_, index) => (
            <div
              key={index}
              className="h-32 animate-pulse rounded-xl border border-border bg-card motion-reduce:animate-none"
            />
          ))}
        </div>
      </div>
    </main>
  );
}
