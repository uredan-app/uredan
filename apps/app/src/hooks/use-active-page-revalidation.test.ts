import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACTIVE_PAGE_REVALIDATION_INTERVAL_MS,
  createActivePageRevalidationPolicy
} from "./use-active-page-revalidation";

async function settle() {
  await Promise.resolve();
  await Promise.resolve();
}

describe("active-page revalidation policy", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("runs at a low frequency only while active and resumes once", async () => {
    let active = true;
    const revalidate = vi.fn();
    const policy = createActivePageRevalidationPolicy({
      isActive: () => active,
      revalidate
    });

    policy.start();
    await vi.advanceTimersByTimeAsync(ACTIVE_PAGE_REVALIDATION_INTERVAL_MS - 1);
    expect(revalidate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(revalidate).toHaveBeenCalledTimes(1);

    active = false;
    policy.stateChanged();
    await vi.advanceTimersByTimeAsync(ACTIVE_PAGE_REVALIDATION_INTERVAL_MS * 2);
    expect(revalidate).toHaveBeenCalledTimes(1);

    active = true;
    policy.stateChanged();
    await settle();
    expect(revalidate).toHaveBeenCalledTimes(2);
    policy.dispose();
  });

  it("allows one in-flight refresh and collapses repeated requests into one follow-up", async () => {
    const releases: Array<() => void> = [];
    let concurrent = 0;
    let maximumConcurrent = 0;
    const revalidate = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          concurrent += 1;
          maximumConcurrent = Math.max(maximumConcurrent, concurrent);
          releases.push(() => {
            concurrent -= 1;
            resolve();
          });
        })
    );
    const policy = createActivePageRevalidationPolicy({
      isActive: () => true,
      revalidate
    });

    policy.start();
    policy.request();
    policy.request();
    policy.request();
    expect(revalidate).toHaveBeenCalledTimes(1);

    releases.shift()?.();
    await settle();
    expect(revalidate).toHaveBeenCalledTimes(2);
    expect(maximumConcurrent).toBe(1);

    releases.shift()?.();
    await settle();
    await vi.advanceTimersByTimeAsync(ACTIVE_PAGE_REVALIDATION_INTERVAL_MS);
    expect(revalidate).toHaveBeenCalledTimes(3);
    expect(maximumConcurrent).toBe(1);

    releases.shift()?.();
    await settle();
    policy.dispose();
  });

  it("defers requests made while inactive until state resumes", async () => {
    let active = false;
    const revalidate = vi.fn();
    const policy = createActivePageRevalidationPolicy({
      isActive: () => active,
      revalidate
    });

    policy.start();
    policy.request();
    policy.request();
    expect(revalidate).not.toHaveBeenCalled();

    active = true;
    policy.stateChanged();
    await settle();
    expect(revalidate).toHaveBeenCalledTimes(1);
    policy.dispose();
  });
});
