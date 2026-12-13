// @vitest-environment happy-dom

/**
 * Route Quick Add with files while the server advertises `add-attachment` (ADR 0056): the panel
 * keeps files offline, a submit saves them on this device before the task exists, and the task's
 * files are queued behind its create instead of uploading online.
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE,
  type QuickAddPanelProps,
  type TaskAttachmentDraft
} from "@uredan/ui";

// Each case opens a replica over IndexedDB; a loaded runner needs the headroom.
vi.setConfig({ testTimeout: 180_000, hookTimeout: 60_000 });
import type { PlannerReplica, PlannerReplicaOptions } from "@/lib/planner-replica";
import { IDBKeyRange, options } from "@/lib/planner-replica-test-support";
import {
  catalogResponse,
  FakeTaskServer,
  quickAddKeys,
  quickAddValue,
  submitOutcome
} from "./page-client-commands-test-support";

const injected = vi.hoisted(() => ({
  replicaOptions: {} as Partial<PlannerReplicaOptions>,
  replicas: [] as PlannerReplica[],
  quickAddShell: null as { onActivate: (trigger: HTMLButtonElement | null) => void } | null,
  quickAdd: null as QuickAddPanelProps | null,
  onlineUploads: [] as string[][]
}));

vi.mock("@/lib/planner-replica", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/planner-replica")>();
  return {
    ...actual,
    createPlannerReplica(input: PlannerReplicaOptions) {
      const replica = actual.createPlannerReplica({ ...input, ...injected.replicaOptions });
      injected.replicas.push(replica);
      return replica;
    }
  };
});
vi.mock("@/components/authenticated-product-shell", () => ({
  useProductShellQuickAdd: (options: {
    onActivate: (trigger: HTMLButtonElement | null) => void;
  }) => {
    injected.quickAddShell = options;
  }
}));
vi.mock("@uredan/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/ui")>()),
  QuickAddPopup: ({ children }: { children: ReactNode }) => children,
  QuickAddPanel: (props: QuickAddPanelProps) => {
    injected.quickAdd = props;
    return null;
  }
}));
// An online upload is recorded and never sent.
vi.mock("@/lib/task-attachments-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/task-attachments-client")>()),
  attachDraftsToTask: async (
    _ownerId: string,
    _taskId: string,
    drafts: readonly TaskAttachmentDraft[]
  ) => {
    injected.onlineUploads.push(drafts.map(({ id }) => id));
    return { attachments: [], failures: [], adoptTaskVersion: () => null };
  }
}));

import { RouteQuickAdd, type RouteQuickAddOfflineQueueState } from "./route-quick-add";

const advertised = "v1, mutation:add-attachment, mutation:remove-attachment";

function advertisedOn(features: string | null): boolean {
  return features?.includes("mutation:add-attachment") ?? false;
}

let container: HTMLDivElement;
let root: Root;
let online: boolean;
let quota: number | null;
/** What Quick Add last reported for Settings' sign-out warning. */
let reported: RouteQuickAddOfflineQueueState | null;

function replica(): PlannerReplica {
  return injected.replicas[0]!;
}

async function until(assertion: () => void): Promise<void> {
  await vi.waitFor(
    async () => {
      await act(async () => undefined);
      assertion();
    },
    { timeout: 60_000, interval: 25 }
  );
}

async function mount(features: string | null) {
  injected.replicas = [];
  injected.quickAddShell = null;
  injected.quickAdd = null;
  injected.onlineUploads = [];
  const server = new FakeTaskServer([], features ? { features } : {});
  const owner = `owner-${crypto.randomUUID()}`;
  injected.replicaOptions = options(`route-quick-add-attachments-${crypto.randomUUID()}`, {
    ownerId: owner,
    initialTasks: [],
    fetch: server.fetch,
    online: () => online,
    retryDelaysMs: [0]
  });
  await act(async () => {
    root.render(
      <RouteQuickAdd
        offlineReplicaOwnerId={owner}
        offlineReplicaSessionBinding={"a".repeat(64)}
        canWrite
        mode="live"
        today="2026-07-28"
        productShellDesktopTrigger
        onOfflineQueueStateChange={(state) => {
          reported = state;
        }}
      />
    );
  });
  await act(async () => {
    injected.quickAddShell!.onActivate(null);
  });
  // The first sync has answered with the server's advertisement and no sync is running. A sync
  // can publish a snapshot without the advertisement for a moment, so each case waits for the
  // panel to show it and submits offline, where no sync runs.
  await until(() => {
    const snapshot = replica().getSnapshot();
    expect(snapshot.syncFeatures).toEqual(expect.any(Object));
    expect(snapshot.phase).toBe("idle");
    expect(injected.quickAdd?.attachmentsSavedOnDevice).toBe(advertisedOn(features));
  });
  return server;
}

function fileDraft(bytes: string): TaskAttachmentDraft {
  return {
    id: crypto.randomUUID(),
    kind: "file",
    file: new File([bytes], "receipt.pdf", { type: "application/pdf" }),
    previewUrl: null
  };
}

async function submit(attachments: TaskAttachmentDraft[]) {
  let outcome: Awaited<ReturnType<typeof submitOutcome>> | undefined;
  await act(async () => {
    outcome = await submitOutcome(() =>
      Promise.resolve(injected.quickAdd!.onSubmit(quickAddValue(), quickAddKeys, attachments, null))
    );
  });
  return outcome!;
}

function queuedKinds() {
  return replica()
    .getSnapshot()
    .queuedChanges.map(({ mutation }) => mutation.kind);
}

function alerts(): string[] {
  return [...container.querySelectorAll('[role="alert"]')].map(
    (element) => element.textContent ?? ""
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  online = true;
  quota = null;
  reported = null;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  Object.defineProperty(navigator, "storage", {
    configurable: true,
    value: { estimate: async () => (quota === null ? undefined : { quota }) }
  });
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  window.localStorage.clear();
  window.history.replaceState({}, "", "/settings/profile");
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "https://app.uredan.test");
    const catalog = catalogResponse(url);
    if (catalog) return catalog;
    throw new Error(`Unexpected request: ${url.pathname}`);
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    for (const replica of injected.replicas) await replica.purge();
    root.unmount();
  });
  container.remove();
  Reflect.deleteProperty(navigator, "storage");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("route Quick Add with files on the device", () => {
  it("keeps files offline only while add-attachment is advertised", async () => {
    await mount("v1");
    expect(injected.quickAdd?.attachmentsSavedOnDevice).toBe(false);
    await act(async () => {
      root.unmount();
      root = createRoot(container);
    });

    await mount(advertised);
    expect(injected.quickAdd?.attachmentsSavedOnDevice).toBe(true);
  });

  it("queues an offline capture's file behind its create instead of uploading it", async () => {
    await mount(advertised);
    online = false;
    const draft = fileDraft("receipt bytes");

    await expect(submit([draft])).resolves.toEqual({ result: "created" });

    await until(() => expect(queuedKinds()).toEqual(["create", "add-attachment"]));
    const [create, add] = replica().getSnapshot().queuedChanges;
    expect(add!.mutation).toMatchObject({
      taskId: create!.taskId,
      attachmentId: draft.id,
      filename: "receipt.pdf",
      pathname: null
    });
    const files = await replica()
      .attachmentFiles()
      .read(["attachmentBlobs"], (tables) => tables.attachmentBlobs.toArray());
    expect(files).toEqual([
      expect.objectContaining({ attachmentId: draft.id, taskId: create!.taskId, state: "stored" })
    ]);
    expect(injected.onlineUploads).toEqual([]);
  });

  it("reports the capture's unsynced file for Settings' sign-out warning", async () => {
    await mount(advertised);
    expect(reported).not.toHaveProperty("fileCount");
    online = false;

    await expect(submit([fileDraft("receipt bytes")])).resolves.toEqual({ result: "created" });

    await until(() => expect(reported).toMatchObject({ captureCount: 1, fileCount: 1 }));
  });

  it("refuses a file the device cannot keep on its chip, and creates no task", async () => {
    await mount(advertised);
    online = false;
    // A 100-byte quota leaves 20 bytes for files waiting to upload.
    quota = 100;
    const draft = fileDraft("x".repeat(30));

    let refusal: unknown;
    await act(async () => {
      refusal = await Promise.resolve(
        injected.quickAdd!.onSubmit(quickAddValue(), quickAddKeys, [draft], null)
      ).catch((error: unknown) => error);
    });

    expect(refusal).toMatchObject({
      name: "TaskAttachmentDraftError",
      message: TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE,
      attachmentIds: [draft.id]
    });
    expect(queuedKinds()).toEqual([]);
    expect(replica().getSnapshot().tasks).toEqual([]);
    // The chip shows the refusal; the page's alert does not repeat it.
    expect(alerts()).toEqual([]);
  });
});
