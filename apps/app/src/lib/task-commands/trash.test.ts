import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RESTORE_PROGRESS_DELAY_MS, withRestoreProgress } from "./trash";

// The page tests cover a waiting Undo's notice and announcement end to end. Its delay is timed
// here, with fake timers, because a page's Undo under test load can itself take longer than the
// delay.
describe("withRestoreProgress", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows nothing for a restore that ends within the delay", async () => {
    const onSlow = vi.fn();
    const onSettled = vi.fn();
    let finish!: (value: string) => void;
    const restored = withRestoreProgress(() => new Promise<string>((r) => (finish = r)), {
      onSlow,
      onSettled
    });
    await vi.advanceTimersByTimeAsync(RESTORE_PROGRESS_DELAY_MS - 1);
    finish("task");
    await expect(restored).resolves.toBe("task");
    await vi.advanceTimersByTimeAsync(RESTORE_PROGRESS_DELAY_MS);
    expect(onSlow).not.toHaveBeenCalled();
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("shows progress once the delay passes, and settles once the restore ends", async () => {
    const onSlow = vi.fn();
    const onSettled = vi.fn();
    let finish!: (value: string) => void;
    const restored = withRestoreProgress(() => new Promise<string>((r) => (finish = r)), {
      onSlow,
      onSettled
    });
    await vi.advanceTimersByTimeAsync(RESTORE_PROGRESS_DELAY_MS);
    expect(onSlow).toHaveBeenCalledTimes(1);
    expect(onSettled).not.toHaveBeenCalled();
    finish("task");
    await expect(restored).resolves.toBe("task");
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("settles, and shows nothing later, when the restore fails", async () => {
    const onSlow = vi.fn();
    const onSettled = vi.fn();
    const failure = new Error("offline");
    await expect(
      withRestoreProgress(() => Promise.reject(failure), { onSlow, onSettled })
    ).rejects.toBe(failure);
    expect(onSettled).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(RESTORE_PROGRESS_DELAY_MS * 2);
    expect(onSlow).not.toHaveBeenCalled();
  });
});
