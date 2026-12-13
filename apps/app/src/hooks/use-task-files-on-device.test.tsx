// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlannerReplicaSnapshot } from "@/lib/planner-replica";
import type { TaskFileOnDevice } from "@/lib/task-commands/attachments";

import {
  type TaskFilesOnDevice,
  type TaskFilesOnDeviceReplica,
  useTaskFilesOnDevice
} from "./use-task-files-on-device";

/**
 * `useTaskFilesOnDevice` reads the device's files only while enabled and while the advertisement
 * lists the `attachment` kind (ADR 0056). Otherwise it neither reads nor re-renders, so a page the
 * server does not serve renders as before.
 */

const read = vi.fn();
const readTaskFilesOnDevice = vi.fn<() => Promise<TaskFileOnDevice[] | null>>();
vi.mock("@/lib/task-commands/attachments", () => ({
  readTaskFilesOnDevice: (...args: unknown[]) => {
    read(...args);
    return readTaskFilesOnDevice();
  }
}));

const file: TaskFileOnDevice = {
  id: "a0000000-0000-4000-8000-00000000000a",
  taskId: "10000000-0000-4000-8000-000000000001",
  filename: "brief.pdf",
  contentType: "application/pdf",
  sizeBytes: 10,
  createdAt: "2026-07-01T09:00:00.000Z",
  queued: false,
  task: { title: "Write the brief", completed: false, trashed: false }
};

let container: HTMLDivElement;
let root: Root;
let snapshot: PlannerReplicaSnapshot;
let listeners: Set<() => void>;
let renders: number;
let latest: TaskFilesOnDevice;

const replica: TaskFilesOnDeviceReplica = {
  attachmentFiles: () => {
    throw new Error("The hook reads through readTaskFilesOnDevice.");
  },
  getSnapshot: () => snapshot,
  subscribe: (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }
};

function snapshotWith(
  entityKinds: string[],
  changes: Partial<PlannerReplicaSnapshot> = {}
): PlannerReplicaSnapshot {
  return {
    phase: "idle",
    lastSyncedAt: null,
    entityStoresStale: false,
    queuedChanges: [],
    syncFeatures: { entityKinds, mutationKinds: [] },
    ...changes
  } as unknown as PlannerReplicaSnapshot;
}

async function publish(next: PlannerReplicaSnapshot) {
  snapshot = next;
  await act(async () => {
    for (const listener of listeners) listener();
  });
}

function Probe({ enabled }: { enabled: boolean }) {
  renders += 1;
  latest = useTaskFilesOnDevice(replica, { enabled, queued: true });
  return null;
}

async function render(enabled = true) {
  await act(async () => root.render(<Probe enabled={enabled} />));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  read.mockClear();
  readTaskFilesOnDevice.mockReset();
  listeners = new Set();
  renders = 0;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("useTaskFilesOnDevice", () => {
  it("reads nothing and re-renders for nothing while the kind is not advertised", async () => {
    snapshot = snapshotWith([]);
    await render();
    expect(latest).toEqual({ files: null, read: true });

    await publish(snapshotWith([], { phase: "syncing" }));
    await publish(snapshotWith(["status-catalog"], { lastSyncedAt: "2026-07-01T09:00:00.000Z" }));
    expect(renders).toBe(1);
    expect(read).not.toHaveBeenCalled();
  });

  it("reads nothing while disabled, even when advertised", async () => {
    snapshot = snapshotWith(["attachment"]);
    await render(false);
    await publish(snapshotWith(["attachment"], { phase: "syncing" }));
    expect(latest).toEqual({ files: null, read: true });
    expect(renders).toBe(1);
    expect(read).not.toHaveBeenCalled();
  });

  it("reads while advertised, and again on a sync, keeping an equal answer", async () => {
    snapshot = snapshotWith(["attachment"]);
    readTaskFilesOnDevice.mockResolvedValue([file]);
    await render();
    expect(latest).toEqual({ files: [file], read: true });
    const first = latest;

    await publish(snapshotWith(["attachment"], { lastSyncedAt: "2026-07-01T09:00:00.000Z" }));
    expect(read).toHaveBeenCalledTimes(2);
    expect(latest).toBe(first);

    readTaskFilesOnDevice.mockResolvedValue([]);
    await publish(snapshotWith(["attachment"], { lastSyncedAt: "2026-07-01T09:05:00.000Z" }));
    expect(latest).toEqual({ files: [], read: true });
  });

  it("answers as unserved when the read fails or the kind is not served", async () => {
    snapshot = snapshotWith(["attachment"]);
    readTaskFilesOnDevice.mockRejectedValue(new Error("storage"));
    await render();
    expect(latest).toEqual({ files: null, read: true });

    readTaskFilesOnDevice.mockResolvedValue(null);
    await publish(snapshotWith(["attachment"], { phase: "syncing" }));
    expect(latest).toEqual({ files: null, read: true });
  });

  it("is not read yet before the first answer", async () => {
    snapshot = snapshotWith(["attachment"]);
    let answer!: (files: TaskFileOnDevice[]) => void;
    readTaskFilesOnDevice.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await render();
    expect(latest).toEqual({ files: null, read: false });
    await act(async () => answer([file]));
    expect(latest).toEqual({ files: [file], read: true });
  });
});
