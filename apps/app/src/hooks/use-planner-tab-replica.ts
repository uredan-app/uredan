"use client";

import {
  createPlannerReplica,
  PlannerTabReplicaRegistry,
  type PlannerReplica,
  type PlannerTabReplicaOptions
} from "@/lib/planner-replica";
import { createContext, useContext, useEffect, useMemo, useRef } from "react";

/**
 * The tab's replica registry, provided by the authenticated product shell, which stays mounted
 * across Planner and Tasks so the next route reuses the open replica.
 */
export const PlannerTabReplicaContext = createContext<PlannerTabReplicaRegistry | null>(null);

/** Outside the shell (an isolated surface), a replica lives only while something uses it. */
const unsharedReplicas = new PlannerTabReplicaRegistry(0);

/**
 * The tab's shared replica for these options (LF-30): Planner, its Quick Add, route Quick Add,
 * and Tasks receive the same instance, which stays open while any of them is mounted.
 */
export function usePlannerTabReplica(options: PlannerTabReplicaOptions): PlannerReplica {
  const registry = useContext(PlannerTabReplicaContext) ?? unsharedReplicas;
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });
  const key = registry.key(options);
  // The key names everything that selects a replica; other options apply only on creation.
  const replica = useMemo(
    () =>
      // Server rendering gets a throwaway instance: a module-level registry there would cache
      // replicas across requests.
      typeof window === "undefined"
        ? createPlannerReplica(options)
        : registry.get(options, createPlannerReplica),
    [registry, key]
  );
  useEffect(
    () =>
      registry.retain(replica, {
        bootstrap: optionsRef.current.bootstrap,
        syncActivity: optionsRef.current.syncActivity
      }),
    [registry, replica]
  );
  return replica;
}
