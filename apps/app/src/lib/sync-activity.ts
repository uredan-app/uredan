/** Transient, aggregate browser activity. Never stores request bodies or task content. */
export type SyncActivity = {
  id: string;
  label: string;
  startedAt: string;
  finishedAt: string | null;
  status: "syncing" | "succeeded" | "failed" | "cancelled";
  counts: { label: string; value: number }[];
};

export class SyncActivityTracker {
  private activities: readonly SyncActivity[] = [];
  private listeners = new Set<() => void>();
  private sequence = 0;

  constructor(private readonly now: () => Date = () => new Date()) {}

  getSnapshot = () => this.activities;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private update(activities: readonly SyncActivity[]) {
    // Active requests are never evicted; retain at most eight settled operations.
    let settled = 0;
    this.activities = activities.filter(
      (activity) => activity.status === "syncing" || ++settled <= 8
    );
    for (const listener of this.listeners) listener();
  }

  start(label: string, initialCounts: SyncActivity["counts"] = []) {
    const id = String(++this.sequence);
    this.update([
      {
        id,
        label,
        startedAt: this.now().toISOString(),
        finishedAt: null,
        status: "syncing",
        counts: initialCounts
      },
      ...this.activities
    ]);
    let finished = false;
    return {
      counts: (counts: SyncActivity["counts"]) => {
        if (finished) return;
        this.update(
          this.activities.map((activity) =>
            activity.id === id ? { ...activity, counts } : activity
          )
        );
      },
      finish: (status: "succeeded" | "failed" | "cancelled" = "succeeded") => {
        if (finished) return;
        finished = true;
        const finishedAt = this.now().toISOString();
        this.update(
          this.activities.map((activity) =>
            activity.id === id ? { ...activity, status, finishedAt } : activity
          )
        );
      }
    };
  }
}
