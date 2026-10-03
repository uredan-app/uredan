import { describe, expect, it, vi } from "vitest";
import { SyncActivityTracker } from "./sync-activity";

describe("transient sync activity", () => {
  it("tracks concurrent work and freezes settled timings and counts", () => {
    let now = new Date("2026-10-03T09:30:00Z");
    const tracker = new SyncActivityTracker(() => now);
    const listener = vi.fn();
    const unsubscribe = tracker.subscribe(listener);
    const tasks = tracker.start("Tasks");
    const calendar = tracker.start("Calendar events");
    tasks.counts([{ label: "Changes acknowledged", value: 25 }]);
    now = new Date("2026-10-03T09:30:04Z");
    tasks.finish();
    tasks.finish("failed");
    tasks.counts([{ label: "Changes acknowledged", value: 99 }]);
    expect(tracker.getSnapshot()).toMatchObject([
      { label: "Calendar events", status: "syncing", finishedAt: null },
      {
        label: "Tasks",
        status: "succeeded",
        finishedAt: now.toISOString(),
        counts: [{ value: 25 }]
      }
    ]);
    calendar.finish("cancelled");
    expect(tracker.getSnapshot()[0]?.status).toBe("cancelled");
    expect(listener).toHaveBeenCalledTimes(5);
    unsubscribe();
    tracker.start("Labels").finish("failed");
    expect(listener).toHaveBeenCalledTimes(5);
  });

  it("bounds recent history without evicting ongoing work or sharing owner state", () => {
    const tracker = new SyncActivityTracker();
    const active = tracker.start("Tasks");
    for (let index = 0; index < 12; index += 1) tracker.start("Calendar events").finish();
    expect(tracker.getSnapshot()).toHaveLength(9);
    expect(tracker.getSnapshot().filter((activity) => activity.status === "syncing")).toHaveLength(
      1
    );
    active.finish("failed");
    expect(tracker.getSnapshot()).toHaveLength(8);
    expect(new SyncActivityTracker().getSnapshot()).toEqual([]);
  });
});
