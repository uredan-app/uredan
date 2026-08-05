export default function SettingsLoading() {
  return (
    <main
      className="uredan-app-canvas min-h-dvh pt-[env(safe-area-inset-top)]"
      data-uredan-theme-scope
      aria-label="Loading Settings"
    >
      <div className="h-16 border-b border-border bg-background" />
      <div className="mx-auto grid w-full max-w-3xl gap-4 p-6" role="status">
        <span className="sr-only">Loading Settings…</span>
        {Array.from({ length: 4 }, (_, index) => (
          <div
            key={index}
            className="h-24 animate-pulse rounded-xl border border-border bg-card motion-reduce:animate-none"
          />
        ))}
      </div>
    </main>
  );
}
