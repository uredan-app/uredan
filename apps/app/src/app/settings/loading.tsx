export default function SettingsLoading() {
  return (
    <div
      className="h-72 animate-pulse rounded-xl border border-border bg-card motion-reduce:animate-none"
      role="status"
      aria-label="Loading Settings section"
    >
      <span className="sr-only">Loading Settings…</span>
    </div>
  );
}
