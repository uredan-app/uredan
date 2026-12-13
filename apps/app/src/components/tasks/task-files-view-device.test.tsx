// @vitest-environment happy-dom

/**
 * The Files view with a replica (ADR 0056, "Descriptors"): offline it lists the files this device
 * stores, with the queued ones; online it lists queued files above the server's and loads the
 * server's list again when one leaves the queue, without a flash. With nothing advertised it is
 * the server-only view `task-files-view.test.tsx` characterizes.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createPlannerReplica, type PlannerReplica } from "@/lib/planner-replica";
import { releaseAttachmentAdd } from "@/lib/planner-replica/attachment-blobs";
import {
  entitlement,
  IDBKeyRange,
  instant,
  options,
  task as syncTask
} from "@/lib/planner-replica-test-support";
import {
  PLANNER_SYNC_SCHEMA_VERSION,
  type PlannerSyncRequest,
  type SyncMutation
} from "@/lib/planner-sync-protocol";
import type { ClientTaskAttachment } from "@/lib/task-attachments-client";
import { addTaskFiles, removeTaskAttachmentOnDevice } from "@/lib/task-commands/attachments";

import { type TaskFilesView, type TaskFilesViewOptions, useTaskFilesView } from "./task-files-view";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const ownerId = "33333333-3333-4333-8333-333333333333";
const activeTask = "11111111-1111-4111-8111-111111111111";
const completedTask = "11111111-1111-4111-8111-111111111112";
const photoId = "a0000000-0000-4000-8000-00000000000a";
const pdfId = "b0000000-0000-4000-8000-00000000000b";
const waitingId = "c0000000-0000-4000-8000-00000000000c";
const everything = "v1, entity:attachment, mutation:add-attachment, mutation:remove-attachment";

function descriptor(id: string, taskId: string, filename: string, contentType: string) {
  return { id, taskId, filename, contentType, sizeBytes: 2048, createdAt: instant };
}

let stored = [
  descriptor(photoId, activeTask, "whiteboard.png", "image/png"),
  descriptor(pdfId, completedTask, "receipt.pdf", "application/pdf")
];

function serverAttachment(
  file: ReturnType<typeof descriptor>,
  task: { title: string; completed: boolean }
): ClientTaskAttachment {
  return {
    ...file,
    taskTitle: task.title,
    taskCompleted: task.completed,
    taskTrashed: false,
    contentUrl: `/api/task-attachments/${file.id}/content`
  };
}

let container: HTMLDivElement;
let root: Root;
let replica: PlannerReplica;
let connection: { online: boolean };
/** The server refuses these mutations for good. */
let refused: Set<string>;
let latest: TaskFilesView | null;
let serverFiles: ClientTaskAttachment[];
let listRequests: number;
/** Answers for the next list requests, in order: each waits for its list. */
let listAnswers: Array<Promise<ClientTaskAttachment[]>>;

/** Holds the next list request until the returned function answers it. */
function holdNextList(): (files: ClientTaskAttachment[]) => void {
  let answer!: (files: ClientTaskAttachment[]) => void;
  listAnswers.push(new Promise((resolve) => (answer = resolve)));
  return answer;
}

async function openReplica(features: string) {
  connection = { online: true };
  let calls = 0;
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls += 1;
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    const mutations = request.mutations as SyncMutation[];
    return new Response(
      JSON.stringify({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        results: mutations.map(({ mutationId }) =>
          refused.has(mutationId)
            ? { mutationId, status: "rejected" as const, reason: "invalid" }
            : { mutationId, status: "applied" as const, revision: "6" }
        ),
        changes: [],
        cursor: "5",
        continuation: null,
        hasMore: false,
        serverNow: instant,
        entitlement,
        ...(calls === 2 && features.includes("entity:attachment")
          ? {
              entitySnapshots: [
                {
                  entityKind: "attachment",
                  revision: "5",
                  entities: stored.map((entity) => ({
                    entityId: entity.id,
                    revision: "4",
                    entity
                  })),
                  next: null
                }
              ]
            }
          : {})
      }),
      { headers: { "content-type": "application/json", "x-uredan-sync-features": features } }
    );
  });
  replica = createPlannerReplica(
    options(`task-files-view-device-${crypto.randomUUID()}`, {
      ownerId,
      initialTasks: [
        syncTask({ id: activeTask, title: "Prepare weekly review" }),
        syncTask({ id: completedTask, title: "Pay the invoice", completedAt: instant })
      ],
      fetch: fetcher as typeof fetch,
      online: () => connection.online,
      syncLeadership: false
    } as never)
  );
  await replica.initialize();
  await replica.sync();
  await replica.sync();
}

const serverFetch = vi.fn<typeof fetch>(async () => {
  listRequests += 1;
  const answer = listAnswers.shift();
  const attachments = answer ? await answer : serverFiles;
  return new Response(
    JSON.stringify({ attachments, nextCursor: null, total: attachments.length }),
    { status: 200, headers: { "content-type": "application/json" } }
  );
});

function Harness(props: TaskFilesViewOptions) {
  const filesView = useTaskFilesView(props);
  latest = filesView;
  return (
    <div>
      {filesView.libraryProps.actions}
      {filesView.content}
    </div>
  );
}

async function render(overrides: Partial<TaskFilesViewOptions> = {}) {
  await act(async () =>
    root.render(
      <Harness
        active
        mode="live"
        query=""
        refreshRevision={0}
        serverFetch={serverFetch}
        onLoadSettled={vi.fn()}
        replica={replica}
        online={connection.online}
        {...overrides}
      />
    )
  );
  await act(async () => undefined);
}

async function until(assertion: () => void) {
  await vi.waitFor(
    async () => {
      await act(async () => undefined);
      assertion();
    },
    { timeout: 30_000, interval: 20 }
  );
}

function props() {
  if (!latest) throw new Error("The Files view did not render.");
  return latest.libraryProps;
}

function entries() {
  return [...container.querySelectorAll("article")].map((article) => ({
    state: article.getAttribute("data-file-state"),
    text: article.textContent?.trim()
  }));
}

async function showOtherFiles() {
  const filesButton = container.querySelector<HTMLButtonElement>(
    "[data-slot='file-category-tabs'] button:nth-child(2)"
  )!;
  await act(async () => filesButton.click());
  await act(async () => undefined);
}

function pdf(name: string) {
  return new File(["waiting bytes"], name, { type: "application/pdf" });
}

const noEstimate = { estimate: async () => undefined };

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  stored = [
    descriptor(photoId, activeTask, "whiteboard.png", "image/png"),
    descriptor(pdfId, completedTask, "receipt.pdf", "application/pdf")
  ];
  serverFiles = [];
  listRequests = 0;
  listAnswers = [];
  refused = new Set();
  serverFetch.mockClear();
  latest = null;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  replica?.close();
  vi.unstubAllGlobals();
});

describe("the Files view offline (ADR 0056, Descriptors)", () => {
  it("lists the files this device stores and queues, and asks the server nothing", async () => {
    await openReplica(everything);
    connection.online = false;
    await addTaskFiles(
      replica,
      activeTask,
      [{ id: waitingId, kind: "file", file: pdf("notes.pdf"), previewUrl: null }],
      1,
      noEstimate
    );
    await render();

    await until(() => expect(props().resultCount).toBe(1));
    expect(entries()).toEqual([
      {
        state: "stored",
        text: "whiteboard.pngPrepare weekly review · ActiveAvailable when online"
      }
    ]);
    // A stored photo has no content offline: no image, and nothing to open.
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("article a[target='_blank']")).toBeNull();

    await showOtherFiles();
    await until(() => expect(props().resultCount).toBe(2));
    expect(entries()).toEqual([
      { state: "queued", text: "notes.pdfPrepare weekly review · ActiveUploads when online" },
      {
        state: "stored",
        text: "receipt.pdfPay the invoice · CompletedAvailable when onlineDownload"
      }
    ]);
    // Download stays focusable and says why it does nothing.
    const download = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Download"
    )!;
    expect(download.hasAttribute("disabled")).toBe(false);
    expect(download.getAttribute("aria-disabled")).toBe("true");
    expect(
      container.querySelector(`#${download.getAttribute("aria-describedby")}`)?.textContent
    ).toBe("Available when online");
    expect(container.querySelector("a[href$='?download=1']")).toBeNull();
    expect(props()).toMatchObject({ loading: false, error: null, hasMore: false });
    expect(serverFetch).not.toHaveBeenCalled();
  });

  it("filters by file name or task title, and pages fifty at a time", async () => {
    stored = Array.from({ length: 52 }, (_, index) =>
      descriptor(
        `d0000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
        index === 0 ? completedTask : activeTask,
        `scan-${index + 1}.pdf`,
        "application/pdf"
      )
    );
    await openReplica(everything);
    connection.online = false;
    await render();
    await showOtherFiles();

    await until(() => expect(props().resultCount).toBe(52));
    expect(entries()).toHaveLength(50);
    expect(props().hasMore).toBe(true);
    await act(async () => props().onLoadMore());
    expect(entries()).toHaveLength(52);
    expect(props().hasMore).toBe(false);

    await render({ query: "INVOICE" });
    await until(() => expect(props().resultCount).toBe(1));
    expect(entries().map(({ text }) => text?.startsWith("scan-1.pdf"))).toEqual([true]);
    // "scan-5" also matches scan-50 to scan-52, as the server's substring search does.
    await render({ query: "scan-5" });
    await until(() => expect(props().resultCount).toBe(4));
    expect(serverFetch).not.toHaveBeenCalled();
  });

  it("keeps the server-only view while the attachment kind is not served", async () => {
    await openReplica("v1, mutation:add-attachment, mutation:remove-attachment");
    connection.online = false;
    const offlineShell = vi.fn<typeof fetch>(async () => {
      throw new TypeError("Connect to load this view.");
    });
    await render({ serverFetch: offlineShell });

    await until(() => expect(props().error).toBe("Connect to load this view."));
    expect(offlineShell).toHaveBeenCalledTimes(1);
    expect(entries()).toEqual([]);
  });
});

describe("the Files view online with files queued on this device (ADR 0056)", () => {
  it("lists a queued file first and leaves out a file whose removal is queued", async () => {
    await openReplica(everything);
    serverFiles = [serverAttachment(stored[1]!, { title: "Pay the invoice", completed: true })];
    connection.online = false;
    await addTaskFiles(
      replica,
      activeTask,
      [{ id: waitingId, kind: "file", file: pdf("notes.pdf"), previewUrl: null }],
      1,
      noEstimate
    );
    connection.online = true;
    await render();
    await showOtherFiles();

    await until(() => expect(props().resultCount).toBe(2));
    expect(entries()).toEqual([
      { state: "queued", text: "notes.pdfPrepare weekly review · ActiveUploading" },
      { state: null, text: "receipt.pdfPay the invoice · CompletedDownload" }
    ]);

    connection.online = false;
    await removeTaskAttachmentOnDevice(replica, completedTask, pdfId, false);
    await until(() => expect(props().resultCount).toBe(1));
    expect(entries().map(({ state }) => state)).toEqual(["queued"]);
  });

  /** Lists a queued file online, then releases its upload so the next sync sends it. */
  async function queuedFileSendable() {
    await openReplica(everything);
    connection.online = false;
    await addTaskFiles(
      replica,
      activeTask,
      [{ id: waitingId, kind: "file", file: pdf("notes.pdf"), previewUrl: null }],
      1,
      noEstimate
    );
    connection.online = true;
    await render();
    await showOtherFiles();
    await until(() => expect(entries().map(({ state }) => state)).toEqual(["queued"]));
    expect(listRequests).toBe(2);
    const store = replica.attachmentFiles();
    await store.write(["outbox"], (tables) =>
      releaseAttachmentAdd(
        tables,
        { ownerId: store.ownerId, taskId: activeTask, attachmentId: waitingId },
        `task-attachments/${store.ownerId}/${activeTask}/${waitingId}/notes-x.pdf`
      )
    );
    return serverAttachment(descriptor(waitingId, activeTask, "notes.pdf", "application/pdf"), {
      title: "Prepare weekly review",
      completed: false
    });
  }

  /** Records the text of every node a commit removes, painted or not. */
  function recordRemoved() {
    const removed: string[] = [];
    const record = (records: MutationRecord[]) => {
      for (const { removedNodes } of records) {
        for (const node of removedNodes) removed.push(node.textContent ?? "");
      }
    };
    const observer = new MutationObserver(record);
    observer.observe(container, { childList: true, subtree: true });
    return () => {
      record(observer.takeRecords());
      observer.disconnect();
      return removed.filter((text) => text.includes("notes.pdf"));
    };
  }

  it("loads the server's list again when a queued file is sent, and never drops it meanwhile", async () => {
    const sentFile = await queuedFileSendable();
    const answerReload = holdNextList();
    const stop = recordRemoved();

    await act(async () => replica.sync());
    await until(() => expect(listRequests).toBe(3));
    expect(replica.getSnapshot().queuedChanges).toEqual([]);
    expect(entries().map(({ state }) => state)).toEqual(["queued"]);
    expect(stop()).toEqual([]);

    await act(async () => answerReload([sentFile]));
    await until(() =>
      expect(entries()).toEqual([
        { state: null, text: "notes.pdfPrepare weekly review · ActiveDownload" }
      ])
    );
    expect(props().resultCount).toBe(1);
  });

  it.each([
    ["first", true],
    ["last", false]
  ])("keeps the sent file when a load from before it answers %s", async (_order, olderFirst) => {
    const sentFile = await queuedFileSendable();
    // A refresh's load is still running when the file is sent.
    const answerOlder = holdNextList();
    await render({ refreshRevision: 1 });
    await until(() => expect(listRequests).toBe(3));
    const answerNewer = holdNextList();
    await act(async () => replica.sync());
    await until(() => expect(listRequests).toBe(4));
    const stop = recordRemoved();

    if (olderFirst) {
      await act(async () => answerOlder([]));
      expect(entries().map(({ state }) => state)).toEqual(["queued"]);
      await act(async () => answerNewer([sentFile]));
    } else {
      await act(async () => answerNewer([sentFile]));
      await act(async () => answerOlder([]));
    }

    await until(() =>
      expect(entries()).toEqual([
        { state: null, text: "notes.pdfPrepare weekly review · ActiveDownload" }
      ])
    );
    // The queued row gives way to the server's row and nothing else leaves.
    expect(stop()).toEqual(["notes.pdfPrepare weekly review · ActiveUploading"]);
    expect(props()).toMatchObject({ resultCount: 1, loading: false });
  });

  it("drops a file the server refuses once its list arrives without it", async () => {
    await queuedFileSendable();
    const [add] = replica.getSnapshot().queuedChanges;
    refused.add(add!.mutationId);
    const answerReload = holdNextList();

    await act(async () => replica.sync());
    await until(() => expect(listRequests).toBe(3));
    expect(replica.getSnapshot().conflicts.map(({ mutation }) => mutation.kind)).toEqual([
      "add-attachment"
    ]);
    expect(entries().map(({ state }) => state)).toEqual(["queued"]);

    await act(async () => answerReload([]));
    await until(() => expect(entries()).toEqual([]));
    expect(props()).toMatchObject({ resultCount: 0, hasResults: false });
  });
});
