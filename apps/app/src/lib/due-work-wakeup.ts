import { randomUUID } from "node:crypto";

import { BlobPreconditionFailedError, get, put } from "@vercel/blob";
import { z } from "zod";

import { recordDueWorkWakeupFailure } from "./telemetry";

const REPAIR_INTERVAL_MS = 10 * 60_000;
const IO_TIMEOUT_MS = 1_500;

const wakeupRecord = z.strictObject({
  generation: z.uuid(),
  deployment: z.string().max(128),
  dueAt: z.number().int().nonnegative(),
  repairAt: z.number().int().nonnegative()
});

export type DueWorkJob =
  | "deliver-reminders"
  | "sync-calendar-integrations"
  | "sync-github-work-sources"
  | "purge-linear-retention";
type WakeupRecord = z.infer<typeof wakeupRecord>;

function configuration(job: DueWorkJob) {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (
    process.env.VERCEL_ENV !== "production" ||
    process.env.UREDAN_DUE_WORK_WAKEUPS_DISABLED === "true" ||
    !token
  ) {
    return null;
  }
  return {
    path: `internal/due-work/v1/${job}.json`,
    token,
    deployment: process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_GIT_COMMIT_SHA ?? ""
  };
}

type Configuration = NonNullable<ReturnType<typeof configuration>>;

async function readRecord(config: Configuration, abortSignal = AbortSignal.timeout(IO_TIMEOUT_MS)) {
  const blob = await get(config.path, {
    access: "private",
    token: config.token,
    useCache: false,
    abortSignal
  });
  if (!blob) return { etag: null, record: null };
  if (blob.statusCode !== 200) throw new Error("Unconditional wakeup read did not return a body.");
  if (blob.blob.size > 1_024) {
    await blob.stream.cancel();
    return { etag: blob.blob.etag, record: null };
  }

  let record: WakeupRecord | null = null;
  try {
    const result = wakeupRecord.safeParse(await new Response(blob.stream).json());
    if (result.success && result.data.deployment === config.deployment) {
      record = result.data;
    }
  } catch {
    // An invalid or incomplete record cannot suppress a sweep.
  }
  return { etag: blob.blob.etag, record };
}

async function writeRecord(
  config: Configuration,
  etag: string | null,
  dueAt: number,
  repairAt: number,
  abortSignal = AbortSignal.timeout(IO_TIMEOUT_MS)
): Promise<void> {
  const value: WakeupRecord = {
    generation: randomUUID(),
    deployment: config.deployment,
    dueAt,
    repairAt
  };
  await put(config.path, JSON.stringify(value), {
    access: "private",
    token: config.token,
    contentType: "application/json",
    ...(etag === null ? { allowOverwrite: false } : { allowOverwrite: true, ifMatch: etag }),
    abortSignal
  });
}

type WakeupDecision =
  | { kind: "idle" }
  | {
      kind: "scheduled" | "repair" | "unavailable" | "direct";
      checkpoint?: (loadDueAt: (repairAt: Date) => Promise<Date | null>) => Promise<void>;
    };

export async function dueWorkWakeup(job: DueWorkJob, now = Date.now()): Promise<WakeupDecision> {
  const config = configuration(job);
  if (!config) return { kind: "direct" };

  try {
    const { etag, record } = await readRecord(config);
    const valid = record && record.repairAt <= now + REPAIR_INTERVAL_MS;
    if (valid && Math.min(record.dueAt, record.repairAt) > now) return { kind: "idle" };

    return {
      kind: valid && record.dueAt < record.repairAt ? "scheduled" : "repair",
      async checkpoint(loadDueAt) {
        try {
          // A sweep triggered by real work between slots keeps the next
          // shared repair slot for all jobs.
          const repairAt = (Math.floor(now / REPAIR_INTERVAL_MS) + 1) * REPAIR_INTERVAL_MS;
          const dueAt = (await loadDueAt(new Date(repairAt)))?.getTime() ?? repairAt;
          if (dueAt <= now) return;
          // Use the generation read before the sweep, so a concurrent writer
          // can always invalidate a snapshot that did not see its change.
          await writeRecord(config, etag, dueAt, repairAt);
        } catch (error) {
          if (!(error instanceof BlobPreconditionFailedError)) {
            recordDueWorkWakeupFailure(job, "checkpoint");
          }
        }
      }
    };
  } catch {
    recordDueWorkWakeupFailure(job, "read");
    return { kind: "unavailable" };
  }
}

/** Move a wakeup earlier without extending the last authoritative repair deadline. */
export async function signalDueWork(job: DueWorkJob, dueAt: Date): Promise<void> {
  const config = configuration(job);
  if (!config) return;

  try {
    const signal = AbortSignal.timeout(IO_TIMEOUT_MS);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      // Re-read after a concurrent create or replacement. Never overwrite a
      // checkpoint or another signal from an unverified generation.
      const { record, etag } = await readRecord(config, signal);
      try {
        await writeRecord(
          config,
          etag,
          Math.min(record?.dueAt ?? dueAt.getTime(), dueAt.getTime()),
          record?.repairAt ?? 0,
          signal
        );
        return;
      } catch (error) {
        if (etag !== null && !(error instanceof BlobPreconditionFailedError)) throw error;
      }
    }
  } catch {
    // The existing database write can finish. A fresh sweep repairs the missed signal.
  }
  recordDueWorkWakeupFailure(job, "signal");
}

export function reminderWakeupsEnabled(): boolean {
  return configuration("deliver-reminders") !== null;
}
