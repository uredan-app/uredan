"use client";

import { useCallback, useEffect, useRef } from "react";

export const ACTIVE_PAGE_REVALIDATION_INTERVAL_MS = 60_000;

type Timer = ReturnType<typeof setTimeout>;

export type ActivePageRevalidationPolicy = {
  start: () => void;
  request: () => void;
  resume: () => void;
  stateChanged: () => void;
  dispose: () => void;
};

type ActivePageRevalidationPolicyOptions = {
  revalidate: () => void | Promise<void>;
  isActive: () => boolean;
  intervalMs?: number;
  schedule?: (callback: () => void, delay: number) => Timer;
  cancel?: (timer: Timer) => void;
};

export function createActivePageRevalidationPolicy({
  revalidate,
  isActive,
  intervalMs = ACTIVE_PAGE_REVALIDATION_INTERVAL_MS,
  schedule = setTimeout,
  cancel = clearTimeout
}: ActivePageRevalidationPolicyOptions): ActivePageRevalidationPolicy {
  let timer: Timer | null = null;
  let running = false;
  let deferred = false;
  let disposed = false;

  function clearTimer() {
    if (timer === null) return;
    cancel(timer);
    timer = null;
  }

  function scheduleNext() {
    clearTimer();
    if (disposed || !isActive()) return;
    timer = schedule(() => {
      timer = null;
      request();
    }, intervalMs);
  }

  async function run() {
    if (disposed) return;
    if (!isActive()) {
      deferred = true;
      clearTimer();
      return;
    }
    if (running) {
      deferred = true;
      return;
    }

    running = true;
    deferred = false;
    clearTimer();
    try {
      await revalidate();
    } catch {
      // Background failures retain the current page; the next active trigger retries.
    } finally {
      running = false;
      if (!disposed) {
        if (!isActive()) {
          deferred = true;
          clearTimer();
        } else if (deferred) {
          deferred = false;
          void run();
        } else {
          scheduleNext();
        }
      }
    }
  }

  function request() {
    void run();
  }

  return {
    start() {
      if (disposed) return;
      if (!isActive()) {
        deferred = true;
        clearTimer();
        return;
      }
      scheduleNext();
    },
    request,
    resume() {
      if (disposed) return;
      deferred = true;
      if (isActive()) request();
      else clearTimer();
    },
    stateChanged() {
      if (disposed) return;
      if (!isActive()) {
        deferred = true;
        clearTimer();
      } else if (deferred) {
        request();
      } else {
        scheduleNext();
      }
    },
    dispose() {
      disposed = true;
      deferred = false;
      clearTimer();
    }
  };
}

type UseActivePageRevalidationOptions = {
  enabled: boolean;
  blocked?: boolean;
  intervalMs?: number;
  onRevalidate: () => void | Promise<void>;
};

export function useActivePageRevalidation({
  enabled,
  blocked = false,
  intervalMs = ACTIVE_PAGE_REVALIDATION_INTERVAL_MS,
  onRevalidate
}: UseActivePageRevalidationOptions): () => void {
  const enabledRef = useRef(enabled);
  const blockedRef = useRef(blocked);
  const onRevalidateRef = useRef(onRevalidate);
  const policyRef = useRef<ActivePageRevalidationPolicy | null>(null);
  enabledRef.current = enabled;
  blockedRef.current = blocked;
  onRevalidateRef.current = onRevalidate;

  useEffect(() => {
    const policy = createActivePageRevalidationPolicy({
      intervalMs,
      isActive: () =>
        enabledRef.current &&
        !blockedRef.current &&
        document.visibilityState === "visible" &&
        navigator.onLine,
      revalidate: () => onRevalidateRef.current()
    });
    policyRef.current = policy;

    const resume = () => policy.resume();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") policy.resume();
      else policy.stateChanged();
    };
    const pause = () => policy.stateChanged();

    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    window.addEventListener("offline", pause);
    document.addEventListener("visibilitychange", onVisibilityChange);
    policy.start();

    return () => {
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
      window.removeEventListener("offline", pause);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      policy.dispose();
      if (policyRef.current === policy) policyRef.current = null;
    };
  }, [intervalMs]);

  useEffect(() => {
    policyRef.current?.stateChanged();
  }, [blocked, enabled]);

  return useCallback(() => {
    policyRef.current?.request();
  }, []);
}
