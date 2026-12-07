import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const blob = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));

vi.mock("@vercel/blob", () => ({
  ...blob,
  BlobPreconditionFailedError: class extends Error {}
}));
vi.mock("./telemetry", () => ({ recordDueWorkWakeupFailure: vi.fn() }));

import { BlobPreconditionFailedError } from "@vercel/blob";

import { dueWorkWakeup, signalDueWork, type DueWorkJob } from "./due-work-wakeup";
import { recordDueWorkWakeupFailure } from "./telemetry";

const reminders = "deliver-reminders";
const calendar = "sync-calendar-integrations";
const github = "sync-github-work-sources";
const linear = "purge-linear-retention";
const start = Date.parse("2026-12-07T06:00:00Z");
const minute = 60_000;

type StoredBlob = { etag: string; body: string };
const store = new Map<string, StoredBlob>();

async function sweep(job: DueWorkJob, now: number, dueAt: Date | null) {
  const decision = await dueWorkWakeup(job, now);
  if (decision.kind !== "idle") {
    await decision.checkpoint?.(async () => dueAt);
  }
  return decision.kind;
}

describe("durable due-work wakeups", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_DEPLOYMENT_ID", "dpl_test");
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "fake-private-blob-token");
    vi.stubEnv("UREDAN_DUE_WORK_WAKEUPS_DISABLED", "false");
    store.clear();
    blob.get.mockImplementation(async (path: string) => {
      const current = store.get(path);
      if (!current) return null;
      return {
        statusCode: 200,
        blob: { etag: current.etag, size: current.body.length },
        stream: new Response(current.body).body
      };
    });
    blob.put.mockImplementation(async (path: string, body: string, options) => {
      const current = store.get(path);
      if (
        (current && !options.allowOverwrite) ||
        (options.ifMatch !== undefined && options.ifMatch !== current?.etag)
      ) {
        throw new BlobPreconditionFailedError();
      }
      store.set(path, { etag: JSON.parse(body).generation, body });
    });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("aligns idle repairs across the existing one- and five-minute schedules", async () => {
    const databaseMinutes: [string, number][] = [];
    const databaseTimes: number[] = [];
    for (let tick = 0; tick <= 20; tick += 1) {
      for (const [job, jitter, interval] of [
        [reminders, 3_000, 1],
        [calendar, 25_000, 1],
        [github, 22_000, 5],
        [linear, 7_000, 5]
      ] as const) {
        if (tick % interval !== 0) continue;
        const outcome = await sweep(job, start + tick * minute + jitter, null);
        if (outcome !== "idle") {
          databaseMinutes.push([job, tick]);
          databaseTimes.push(tick * minute + jitter);
        }
      }
    }
    expect(databaseMinutes).toEqual([
      [reminders, 0],
      [calendar, 0],
      [github, 0],
      [linear, 0],
      [reminders, 10],
      [calendar, 10],
      [github, 10],
      [linear, 10],
      [reminders, 20],
      [calendar, 20],
      [github, 20],
      [linear, 20]
    ]);
    databaseTimes.sort((left, right) => left - right);
    const maximumGap = Math.max(
      ...databaseTimes.slice(1).map((time, index) => time - databaseTimes[index]!)
    );
    expect(maximumGap).toBe(9 * minute + 38_000);
    expect(blob.get).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ access: "private", useCache: false })
    );
  });

  it("uses the same repair slot after an off-slot GitHub hint and a missed Linear signal", async () => {
    await sweep(github, start, null);
    await sweep(linear, start, null);
    await signalDueWork(github, new Date(start + 2 * minute));
    blob.put.mockRejectedValueOnce(new Error("synthetic Linear wakeup failure"));
    await signalDueWork(linear, new Date(start + 2 * minute));
    expect(await sweep(github, start + 5 * minute, null)).toBe("scheduled");
    expect(await sweep(linear, start + 5 * minute, null)).toBe("idle");
    expect(await sweep(github, start + 10 * minute, null)).toBe("repair");
    expect(await sweep(linear, start + 10 * minute, null)).toBe("repair");
  });

  it("advances reminders to the exact due minute and retains the next retry", async () => {
    await sweep(reminders, start, null);
    await signalDueWork(reminders, new Date(start + 3 * minute));
    expect(await sweep(reminders, start + 2 * minute, null)).toBe("idle");
    expect(await sweep(reminders, start + 3 * minute, new Date(start + 4 * minute))).toBe(
      "scheduled"
    );
    expect(await sweep(reminders, start + 4 * minute, null)).toBe("scheduled");
    expect(await sweep(reminders, start + 5 * minute, null)).toBe("idle");
  });

  it("keeps a concurrent Calendar push due when an older sweep checkpoints", async () => {
    await sweep(calendar, start, new Date(start + 2 * minute));
    const concurrent = await dueWorkWakeup(calendar, start + 2 * minute);
    if (concurrent.kind === "idle") throw new Error("expected a due Calendar sync");
    await concurrent.checkpoint?.(async () => {
      await signalDueWork(calendar, new Date(start + 2 * minute));
      return new Date(start + 15 * minute);
    });
    expect(await sweep(calendar, start + 3 * minute, null)).toBe("scheduled");
  });

  it("keeps an overlapping Linear backlog observation due across a checkpoint", async () => {
    const empty = await dueWorkWakeup(linear, start);
    if (empty.kind === "idle") throw new Error("expected a due Linear sweep");
    await empty.checkpoint?.(async () => {
      await signalDueWork(linear, new Date(start));
      return null;
    });
    expect(await dueWorkWakeup(linear, start + 5 * minute)).toMatchObject({ kind: "repair" });
  });

  it("repairs lost signals within 10 minutes and starts a new sweep after a deployment changes", async () => {
    expect(await sweep(reminders, start, null)).toBe("repair");
    blob.put.mockRejectedValueOnce(new Error("synthetic write failure"));
    await signalDueWork(reminders, new Date(start + minute));
    expect(recordDueWorkWakeupFailure).toHaveBeenCalledWith(reminders, "signal");
    expect(await dueWorkWakeup(reminders, start + 9 * minute)).toEqual({ kind: "idle" });
    expect(await sweep(reminders, start + 10 * minute, null)).toBe("repair");
    vi.stubEnv("VERCEL_DEPLOYMENT_ID", "dpl_new");
    expect(await sweep(reminders, start + 11 * minute, null)).toBe("repair");
  });

  it("reports repair when both the previously signaled deadline and repair slot passed", async () => {
    await sweep(github, start, null);
    await signalDueWork(github, new Date(start + minute));
    expect(await dueWorkWakeup(github, start + 10 * minute)).toMatchObject({ kind: "repair" });
  });

  it("falls back to the database on Blob read failure and bypasses Blob when disabled", async () => {
    blob.get.mockRejectedValueOnce(new Error("synthetic read failure"));
    expect(await dueWorkWakeup(reminders, start)).toEqual({ kind: "unavailable" });
    expect(recordDueWorkWakeupFailure).toHaveBeenCalledWith(reminders, "read");
    vi.stubEnv("UREDAN_DUE_WORK_WAKEUPS_DISABLED", "true");
    expect(await dueWorkWakeup(reminders, start + minute)).toEqual({ kind: "direct" });
    expect(blob.get).toHaveBeenCalledTimes(1);
  });

  it("repairs malformed records without allowing them to suppress a minute", async () => {
    await sweep(calendar, start, null);
    const [path] = store.keys();
    store.set(path!, { etag: "invalid-record", body: "{invalid json}" });
    expect(await sweep(calendar, start + minute, null)).toBe("repair");
    expect(await sweep(calendar, start + 2 * minute, null)).toBe("idle");
  });
});
