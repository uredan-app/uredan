"use client";

import { useEffect, useRef } from "react";

type PendingCleanup = Readonly<{ token: symbol }>;

/**
 * Own a render-created resource without closing it during React Strict Mode's
 * development-only Effect replay. A replacement resource and a true unmount
 * still close after the current synchronous Effect cycle has settled.
 */
export function useResourceLifetime<Resource extends object>(
  resource: Resource,
  cleanup: (resource: Resource) => void
): void {
  const pendingCleanupsRef = useRef(new Map<Resource, PendingCleanup>());
  const cleanupRef = useRef(cleanup);
  cleanupRef.current = cleanup;

  useEffect(() => {
    pendingCleanupsRef.current.delete(resource);

    return () => {
      const pendingCleanup = { token: Symbol("resource-cleanup") };
      pendingCleanupsRef.current.set(resource, pendingCleanup);

      queueMicrotask(() => {
        if (pendingCleanupsRef.current.get(resource) !== pendingCleanup) return;
        pendingCleanupsRef.current.delete(resource);
        cleanupRef.current(resource);
      });
    };
  }, [resource]);
}
