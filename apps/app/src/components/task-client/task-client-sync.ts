import type { PlannerReplica } from "@/lib/planner-replica";

/**
 * Run `onSynced` only after a sync that actually reached the server. A sync deferred by backoff
 * or `Retry-After`, an offline device, or the local preview replica skips it, so server reads
 * such as List statuses never describe changes that have not been uploaded yet.
 */
export async function afterReplicaSync(
  replica: Pick<PlannerReplica, "attemptSync">,
  onSynced: () => Promise<void> | void
): Promise<boolean> {
  const attempt = await replica.attemptSync();
  if (attempt.status !== "synced") return false;
  await onSynced();
  return true;
}

/**
 * Status line for a bulk change that committed for only some of the selected tasks, for example
 * "Moved 2 of 3 tasks to Work. <reason> The other task was not changed."
 */
export function partialBulkChangeMessage(
  committed: number,
  total: number,
  describe: (count: string) => string,
  reason: string
): string {
  const remaining = total - committed;
  return `${describe(`${committed} of ${total} tasks`)} ${reason} The other ${
    remaining === 1 ? "task was" : `${remaining} tasks were`
  } not changed.`;
}
