export default function SettingsLoading() {
  return (
    <main
      className="uredan-app-canvas min-h-[calc(100dvh-4rem-env(safe-area-inset-top))]"
      data-uredan-theme-scope
      aria-label="Loading Settings"
    >
      <div
        className="mx-auto grid w-full max-w-6xl gap-6 p-4 pt-8 sm:p-6 sm:pt-8 lg:grid-cols-[15rem_minmax(0,1fr)]"
        role="status"
      >
        <span className="sr-only">Loading Settings…</span>
        <div className="hidden h-80 animate-pulse rounded-xl border border-border bg-card motion-reduce:animate-none lg:block" />
        <div className="h-72 animate-pulse rounded-xl border border-border bg-card motion-reduce:animate-none" />
      </div>
    </main>
  );
}
