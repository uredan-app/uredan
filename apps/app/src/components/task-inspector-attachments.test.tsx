// @vitest-environment happy-dom

/**
 * Task details with files while the server advertises `add-attachment` (ADR 0056): files are
 * saved on this device and queued, online or offline; a queued file is cancelled locally; and a
 * saved file's removal is queued with Undo while it is unsent.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlannerTask } from "@/lib/planner";
import { createPlannerReplica, type PlannerReplica } from "@/lib/planner-replica";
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

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

import { TaskInspector } from "./task-inspector";

const ownerId = "33333333-3333-4333-8333-333333333333";
const taskId = "11111111-1111-4111-8111-111111111111";
const advertised = "v1, mutation:add-attachment, mutation:remove-attachment";

const task: PlannerTask = {
  id: taskId,
  title: "Prepare weekly review",
  notes: "",
  plannedMinutes: 45,
  plannedStartMinutes: null,
  priority: "none",
  plannedDate: "2026-08-08",
  backlogWeekStart: null,
  completed: false,
  rolloverCount: 0,
  sortKey: 1,
  version: 3,
  listId: null,
  dueDate: null,
  dueTime: null,
  labelIds: [],
  labels: []
};

function saved(id: string, filename: string): ClientTaskAttachment {
  return {
    id,
    taskId,
    taskTitle: task.title,
    taskCompleted: false,
    taskTrashed: false,
    filename,
    contentType: "application/pdf",
    sizeBytes: 10,
    createdAt: "2026-08-08T08:00:00.000Z",
    contentUrl: `/api/task-attachments/${id}/content`
  };
}

let container: HTMLDivElement;
let root: Root;
let replica: PlannerReplica;
let connection: { online: boolean };
let serverAttachments: ClientTaskAttachment[];
let listRequests: number;
/** While set, a list request waits for it, holding the reload open. */
let listGate: Promise<void> | null;
const sent: SyncMutation[] = [];

async function openReplica(features: string) {
  connection = { online: true };
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    const mutations = request.mutations as SyncMutation[];
    sent.push(...mutations);
    for (const mutation of mutations) {
      if (mutation.kind === "remove-attachment") {
        serverAttachments = serverAttachments.filter(({ id }) => id !== mutation.attachmentId);
      }
    }
    return new Response(
      JSON.stringify({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        results: mutations.map(({ mutationId }) => ({
          mutationId,
          status: "applied" as const,
          revision: "6"
        })),
        changes: [],
        cursor: "6",
        continuation: null,
        hasMore: false,
        serverNow: instant,
        entitlement
      }),
      { headers: { "content-type": "application/json", "x-uredan-sync-features": features } }
    );
  });
  replica = createPlannerReplica(
    options(`task-inspector-attachments-${crypto.randomUUID()}`, {
      ownerId,
      initialTasks: [syncTask({ id: taskId })],
      fetch: fetcher as typeof fetch,
      online: () => connection.online,
      syncLeadership: false
    } as never)
  );
  await replica.initialize();
  await replica.sync();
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

async function render({ online = true, readOnly = false } = {}) {
  await act(async () =>
    root.render(
      <TaskInspector
        task={task}
        today="2026-08-08"
        timeZone="Europe/Zagreb"
        mode="live"
        online={online}
        ownerId={ownerId}
        dayOptions={[{ label: "Today", value: "2026-08-08" }]}
        dueDayOptions={[]}
        listOptions={[]}
        readOnly={readOnly}
        attachmentReplica={replica}
        onClose={vi.fn()}
        onUpdate={vi.fn(async () => undefined)}
        onMove={vi.fn(async () => undefined)}
        onSetScheduledTime={vi.fn(async () => undefined)}
        onSetDue={vi.fn(async () => undefined)}
        onSetStatus={vi.fn(async () => undefined)}
        onAssignList={vi.fn(async () => undefined)}
        onAdvancedMetadataChange={vi.fn()}
        onToggleComplete={vi.fn(async () => true)}
        onUnlinkCalendar={vi.fn(async () => undefined)}
        onDelete={vi.fn()}
      />
    )
  );
  await act(async () => undefined);
}

function attachmentsSection(): HTMLElement {
  return container.querySelector<HTMLElement>('section[aria-labelledby$="-attachments-heading"]')!;
}

function addFilesButton(): HTMLButtonElement {
  return [...attachmentsSection().querySelectorAll("button")].find(
    (button) => button.textContent?.trim() === "Add files"
  )!;
}

function chips() {
  return [...attachmentsSection().querySelectorAll("li")].map((item) => ({
    state: item.getAttribute("data-attachment-state"),
    text: item.textContent?.trim()
  }));
}

async function chooseFiles(...files: File[]) {
  const input = attachmentsSection().querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", { configurable: true, value: files });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function click(label: string) {
  const button = attachmentsSection().querySelector<HTMLButtonElement>(
    `button[aria-label="${label}"]`
  )!;
  await act(async () => button.click());
}

function pdf(name = "brief.pdf") {
  return new File(["waiting bytes"], name, { type: "application/pdf" });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  sent.length = 0;
  serverAttachments = [];
  listRequests = 0;
  listGate = null;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("/api/task-attachments?")) {
      listRequests += 1;
      if (listGate) await listGate;
      return Response.json({ attachments: serverAttachments, nextCursor: null });
    }
    return Response.json({ error: "not_found" }, { status: 404 });
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  await replica.purge();
  vi.unstubAllGlobals();
});

describe("task details attachments without the advertisement", () => {
  it("keeps adding online only", async () => {
    await openReplica("v1");
    await render({ online: false });

    expect(addFilesButton().disabled).toBe(true);
    expect(attachmentsSection().textContent).toContain("Attachments are available when online.");
  });
});

describe("task details attachments on the device (ADR 0056)", () => {
  it("adds a file offline as a queued chip that uploads when online", async () => {
    await openReplica(advertised);
    connection.online = false;
    await render({ online: false });
    expect(addFilesButton().disabled).toBe(false);

    await chooseFiles(pdf());

    await until(() =>
      expect(chips()).toEqual([{ state: "queued", text: "brief.pdfUploads when online" }])
    );
    expect(replica.getSnapshot().queuedChanges.map(({ mutation }) => mutation.kind)).toEqual([
      "add-attachment"
    ]);
    expect(attachmentsSection().textContent).toContain("Files you add upload when you're online.");
  });

  it("cancels a queued file locally when it is removed", async () => {
    await openReplica(advertised);
    connection.online = false;
    await render({ online: false });
    await chooseFiles(pdf());
    await until(() => expect(chips()).toHaveLength(1));

    await click("Remove brief.pdf");

    await until(() => expect(chips()).toEqual([]));
    expect(replica.getSnapshot().queuedChanges).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("shows a queued file without a remove button when read-only", async () => {
    await openReplica(advertised);
    connection.online = false;
    await render({ online: false });
    await chooseFiles(pdf());
    await until(() => expect(chips()).toHaveLength(1));

    await render({ online: false, readOnly: true });

    expect(attachmentsSection().querySelector('button[aria-label="Remove brief.pdf"]')).toBeNull();
    expect(addFilesButton().disabled).toBe(true);
  });

  it("queues a saved file's removal with Undo while it is unsent", async () => {
    serverAttachments = [saved("44444444-4444-4444-8444-444444444444", "older.pdf")];
    await openReplica(advertised);
    connection.online = false;
    await render();
    await until(() => expect(chips()).toHaveLength(1));

    await click("Remove older.pdf");

    await until(() => expect(chips()).toEqual([]));
    const undo = [...attachmentsSection().querySelectorAll("button")].find(
      (button) => button.textContent === "Undo"
    )!;
    expect(attachmentsSection().textContent).toContain("Removed older.pdf.");
    expect(document.activeElement).toBe(undo);

    await act(async () => undo.click());

    await until(() =>
      expect(chips()).toEqual([{ state: "saved", text: expect.stringContaining("older.pdf") }])
    );
    expect(replica.getSnapshot().queuedChanges).toEqual([]);
    expect(attachmentsSection().textContent).not.toContain("Removed older.pdf.");
    // Undo is this view's own change: it needs no reload of the server's list.
    expect(listRequests).toBe(1);
  });

  it("loads the server's list again once a queued removal syncs, without the file flashing back", async () => {
    serverAttachments = [saved("44444444-4444-4444-8444-444444444444", "older.pdf")];
    await openReplica(advertised);
    await render();
    await until(() => expect(chips()).toHaveLength(1));
    let openList!: () => void;
    listGate = new Promise((resolve) => (openList = resolve));

    await click("Remove older.pdf");

    // Acknowledged, and the reload is still on its way: the file stays hidden meanwhile.
    await until(() => expect(sent.map(({ kind }) => kind)).toEqual(["remove-attachment"]));
    await until(() => expect(replica.getSnapshot().queuedChanges).toEqual([]));
    await until(() => expect(listRequests).toBe(2));
    expect(chips()).toEqual([]);
    // A sent removal is permanent: Undo is gone.
    expect(attachmentsSection().textContent).not.toContain("Undo");

    await act(async () => openList());
    await act(async () => undefined);
    expect(chips()).toEqual([]);
  });

  it("refuses files that would take the task over 20", async () => {
    serverAttachments = Array.from({ length: 20 }, (_, index) =>
      saved(`44444444-4444-4444-8444-${String(index).padStart(12, "0")}`, `file-${index}.pdf`)
    );
    await openReplica(advertised);
    await render();
    await until(() => expect(chips()).toHaveLength(20));

    await chooseFiles(pdf());

    await until(() =>
      expect(attachmentsSection().textContent).toContain("A task can have at most 20 attachments.")
    );
    expect(replica.getSnapshot().queuedChanges).toEqual([]);
  });
});
