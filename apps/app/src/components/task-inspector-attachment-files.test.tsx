// @vitest-environment happy-dom

/**
 * Task details offline with the files this device stores (ADR 0056, "Descriptors"): while the
 * `attachment` kind is served, details lists the server's files from the replica, says their
 * content needs a connection, and counts them toward the 20-file limit. Without it, details is
 * unchanged.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlannerTask } from "@/lib/planner";
import { createPlannerReplica, type PlannerReplica } from "@/lib/planner-replica";
import { cancelUnsentAttachmentChange } from "@/lib/planner-replica/page-replica";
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
const everything = "v1, entity:attachment, mutation:add-attachment, mutation:remove-attachment";
const storedIds = Array.from(
  { length: 19 },
  (_, index) => `a0000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`
);
/** The server's files, which the second sync sends as the `attachment` kind's snapshot. */
let stored: Array<ReturnType<typeof descriptor>>;

function descriptor(id: string, filename: string) {
  return {
    id,
    taskId,
    filename,
    contentType: "application/pdf",
    sizeBytes: 10,
    createdAt: "2026-08-08T08:00:00.000Z"
  };
}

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
  let calls = 0;
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls += 1;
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

const originalLocks = Object.getOwnPropertyDescriptor(navigator, "locks");

function pdf(name = "brief.pdf") {
  return new File(["waiting bytes"], name, { type: "application/pdf" });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  sent.length = 0;
  serverAttachments = [];
  stored = [descriptor(storedIds[0]!, "contract.pdf")];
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
  if (originalLocks) Object.defineProperty(navigator, "locks", originalLocks);
  else Reflect.deleteProperty(navigator, "locks");
  vi.unstubAllGlobals();
});

function button(label: string): HTMLButtonElement {
  return attachmentsSection().querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
}

function description(element: Element): string | null | undefined {
  const id = element.getAttribute("aria-describedby");
  return id ? container.querySelector(`[id="${id}"]`)?.textContent : null;
}

describe("task details offline with the files this device stores (ADR 0056)", () => {
  it("lists the server's files from this device, and says their content needs a connection", async () => {
    await openReplica(everything);
    connection.online = false;
    await render({ online: false });

    await until(() =>
      expect(chips()).toEqual([{ state: "stored", text: "contract.pdfAvailable when online" }])
    );
    expect(listRequests).toBe(0);
    const download = button("Download contract.pdf");
    expect(download.hasAttribute("disabled")).toBe(false);
    expect(download.getAttribute("aria-disabled")).toBe("true");
    expect(description(download)).toBe("Available when online");
    expect(attachmentsSection().querySelector("a")).toBeNull();
    expect(attachmentsSection().querySelector("img")).toBeNull();
    expect(attachmentsSection().textContent).toContain("Files you add upload when you're online.");
  });

  it("queues a listed file's removal offline, with Undo", async () => {
    await openReplica(everything);
    connection.online = false;
    await render({ online: false });
    await until(() => expect(chips()).toHaveLength(1));

    const remove = button("Remove contract.pdf");
    expect(remove.getAttribute("aria-disabled")).toBeNull();
    await act(async () => remove.click());

    await until(() => expect(chips()).toEqual([]));
    expect(replica.getSnapshot().queuedChanges.map(({ mutation }) => mutation.kind)).toEqual([
      "remove-attachment"
    ]);
    const undo = [...attachmentsSection().querySelectorAll("button")].find(
      (candidate) => candidate.textContent === "Undo"
    )!;
    await act(async () => undo.click());
    await until(() =>
      expect(chips()).toEqual([{ state: "stored", text: "contract.pdfAvailable when online" }])
    );
    expect(replica.getSnapshot().queuedChanges).toEqual([]);
  });

  it("keeps Remove focusable and says why while removals are not queued", async () => {
    await openReplica("v1, entity:attachment, mutation:add-attachment");
    connection.online = false;
    await render({ online: false });
    await until(() => expect(chips()).toHaveLength(1));

    const remove = button("Remove contract.pdf");
    expect(remove.hasAttribute("disabled")).toBe(false);
    expect(remove.getAttribute("aria-disabled")).toBe("true");
    expect(description(remove)).toBe(
      "Files you add upload when you're online. Removing a file needs a connection."
    );
    await act(async () => remove.click());
    expect(replica.getSnapshot().queuedChanges).toEqual([]);
    expect(chips()).toHaveLength(1);
    expect(addFilesButton().getAttribute("aria-describedby")).toBeNull();
  });

  it("keeps Add files and Remove focusable and says why while files are not queued", async () => {
    await openReplica("v1, entity:attachment");
    connection.online = false;
    await render({ online: false });
    await until(() => expect(chips()).toHaveLength(1));

    const add = addFilesButton();
    expect(add.hasAttribute("disabled")).toBe(false);
    expect(add.getAttribute("aria-disabled")).toBe("true");
    expect(description(add)).toBe("Adding or removing files needs a connection.");
    expect(description(button("Remove contract.pdf"))).toBe(
      "Adding or removing files needs a connection."
    );
  });

  it("counts the stored files toward the task's 20 when adding offline", async () => {
    stored = storedIds.map((id, index) => descriptor(id, `scan-${index + 1}.pdf`));
    await openReplica(everything);
    connection.online = false;
    await render({ online: false });
    await until(() => expect(chips()).toHaveLength(19));

    await chooseFiles(pdf("one.pdf"), pdf("two.pdf"));

    await until(() =>
      expect(attachmentsSection().textContent).toContain("A task can have at most 20 attachments.")
    );
    expect(replica.getSnapshot().queuedChanges).toEqual([]);
    await chooseFiles(pdf("one.pdf"));
    await until(() => expect(chips()).toHaveLength(20));
  });

  it("reads the server's list online, not this device's", async () => {
    await openReplica(everything);
    serverAttachments = [saved(storedIds[1]!, "fresh.pdf")];
    await render();

    await until(() =>
      expect(chips()).toEqual([{ state: "saved", text: "Download fresh.pdffresh.pdf" }])
    );
    expect(listRequests).toBe(1);
  });

  it("is unchanged offline while the attachment kind is not served", async () => {
    await openReplica("v1, mutation:add-attachment, mutation:remove-attachment");
    connection.online = false;
    await render({ online: false });

    expect(chips()).toEqual([]);
    const note = [...attachmentsSection().querySelectorAll("p")].find((paragraph) =>
      paragraph.textContent?.includes("upload when you're online")
    )!;
    expect(note.hasAttribute("id")).toBe(false);
    expect(addFilesButton().getAttribute("aria-describedby")).toBeNull();
  });
});
