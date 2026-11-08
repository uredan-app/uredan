"use client";

import { scheduleIdleReload } from "@/lib/idle-reload";
import {
  SERVICE_WORKER_BUILD_HEADER,
  SERVICE_WORKER_BUILD_ID,
  isServiceWorkerBuildId,
  serviceWorkerBuildFromScriptUrl,
  serviceWorkerScriptUrl
} from "@/lib/service-worker-build";
import { useEffect } from "react";

const SERVER_BUILD_CHECK_INTERVAL_MS = 10 * 60_000;
const SERVER_BUILD_CHECK_TIMEOUT_MS = 5_000;

async function readServerBuild(): Promise<string | null> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), SERVER_BUILD_CHECK_TIMEOUT_MS);
  try {
    // HEAD bypasses the worker's GET-only fetch handler and reads the deployed build.
    const response = await fetch("/sw.js", {
      method: "HEAD",
      cache: "no-store",
      credentials: "omit",
      signal: controller.signal
    });
    const build = response.ok ? response.headers.get(SERVICE_WORKER_BUILD_HEADER) : null;
    return isServiceWorkerBuildId(build) ? build : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export function PwaRegistration() {
  useEffect(() => {
    if (
      process.env.NODE_ENV !== "production" ||
      !window.isSecureContext ||
      !("serviceWorker" in navigator)
    ) {
      return;
    }

    const container = navigator.serviceWorker;
    const registrationOptions = { scope: "/", updateViaCache: "none" } as const;
    let disposed = false;
    let lastServerBuildCheckAt = Number.NEGATIVE_INFINITY;
    const requestedBuilds = new Set<string>([SERVICE_WORKER_BUILD_ID]);

    const register = (buildId: string) =>
      container.register(serviceWorkerScriptUrl(buildId), registrationOptions).catch(() => {
        // Installation is progressive enhancement; the online planner remains usable.
        requestedBuilds.delete(buildId);
      });

    // A new worker takes control after a deploy, either because another tab loaded
    // the new build or because this tab asked for it below. A page whose code is
    // older than the controlling worker reloads once it is idle; the outbox and
    // task records stay in IndexedDB across the reload.
    const handleControllerChange = () => {
      const controllerBuild = serviceWorkerBuildFromScriptUrl(container.controller?.scriptURL);
      if (!controllerBuild || controllerBuild === SERVICE_WORKER_BUILD_ID) return;
      scheduleIdleReload();
    };

    const checkServerBuild = () => {
      if (disposed || document.visibilityState !== "visible" || navigator.onLine === false) return;
      const now = Date.now();
      if (now - lastServerBuildCheckAt < SERVER_BUILD_CHECK_INTERVAL_MS) return;
      lastServerBuildCheckAt = now;
      void readServerBuild().then((serverBuild) => {
        if (disposed || !serverBuild || requestedBuilds.has(serverBuild)) return;
        requestedBuilds.add(serverBuild);
        void register(serverBuild);
      });
    };

    container.addEventListener("controllerchange", handleControllerChange);
    window.addEventListener("focus", checkServerBuild);
    window.addEventListener("online", checkServerBuild);
    document.addEventListener("visibilitychange", checkServerBuild);
    void register(SERVICE_WORKER_BUILD_ID);

    return () => {
      disposed = true;
      container.removeEventListener("controllerchange", handleControllerChange);
      window.removeEventListener("focus", checkServerBuild);
      window.removeEventListener("online", checkServerBuild);
      document.removeEventListener("visibilitychange", checkServerBuild);
    };
  }, []);

  return null;
}
