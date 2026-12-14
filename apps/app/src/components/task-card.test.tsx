// @vitest-environment happy-dom

import type { TaskCardTask } from "@uredan/ui";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlannerReplica, PlannerReplicaSnapshot } from "@/lib/planner-replica";

import { TaskCard, TaskThumbnailCacheProvider } from "./task-card";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/**
 * A card's preview queued on this device (ADR 0056): until the server acknowledges its add, the
 * card shows the device's copy through an object URL and requests no thumbnail, which the server
 * does not have yet. The URL is revoked once the add leaves the queue, and on unmount.
 */

const ownerId = "owner-1";
const imageId = "20000000-0000-4000-8000-000000000001";
const serverThumbnail = `/api/task-attachments/${imageId}/content?thumbnail=1`;

function card(attachmentPreview: TaskCardTask["attachmentPreview"]): TaskCardTask {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    title: "Survey the site",
    plannedMinutes: null,
    priority: "none",
    completed: false,
    rolloverCount: 0,
    attachmentPreview
  };
}

const preview = { id: imageId, filename: "site.png", contentType: "image/png" };

/** A replica whose queue the test swaps, with Review's refused adds and the device's files. */
function fakeReplica(
  queuedAttachmentIds: string[],
  files: string[] = queuedAttachmentIds,
  refusedAttachmentIds: string[] = []
) {
  let queued = queuedAttachmentIds;
  const listeners = new Set<() => void>();
  const read = vi.fn(
    async (
      _stores: readonly string[],
      scope: (tables: {
        attachmentBlobs: { bulkGet: (keys: [string, string][]) => Promise<unknown[]> };
      }) => Promise<unknown>
    ) =>
      scope({
        attachmentBlobs: {
          bulkGet: async (keys) =>
            keys.map(([, attachmentId]) =>
              files.includes(attachmentId)
                ? { attachmentId, blob: new Blob(["image bytes"], { type: "image/png" }) }
                : undefined
            )
        }
      })
  );
  const replica = {
    getSnapshot: () =>
      ({
        queuedChanges: queued.map((attachmentId) => ({
          mutation: { kind: "add-attachment", attachmentId }
        })),
        conflicts: refusedAttachmentIds.map((attachmentId) => ({
          mutation: { kind: "add-attachment", attachmentId }
        }))
      }) as unknown as PlannerReplicaSnapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    attachmentFiles: () => ({ ownerId, read }),
    loadTaskAttachmentThumbnail: vi.fn(async () => null),
    cacheTaskAttachmentThumbnail: vi.fn(async () => undefined),
    removeTaskAttachmentThumbnail: vi.fn(async () => undefined)
  };
  return {
    replica: replica as unknown as PlannerReplica,
    read,
    setQueued(next: string[]) {
      queued = next;
      for (const listener of listeners) listener();
    }
  };
}

let container: HTMLDivElement;
let root: Root;
let createObjectURL: ReturnType<typeof vi.spyOn>;
let revokeObjectURL: ReturnType<typeof vi.spyOn>;
/** Every `src` an `img` in the card had, so a request made only briefly is still seen. */
let sources: string[];
let observer: MutationObserver;

function thumbnail() {
  return container.querySelector<HTMLImageElement>('[data-slot="task-card-attachment-preview"]');
}

function fallback() {
  return container.querySelector('[data-slot="task-card-attachment-fallback"]');
}

async function render(replica: PlannerReplica, task: TaskCardTask) {
  await act(async () => {
    root.render(
      <TaskThumbnailCacheProvider enabled replica={replica}>
        <TaskCard task={task} />
      </TaskThumbnailCacheProvider>
    );
  });
}

describe("a task card's preview queued on this device", () => {
  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:device-image");
    revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    sources = [];
    observer = new MutationObserver(() => {
      for (const image of container.querySelectorAll("img")) sources.push(image.src);
    });
    observer.observe(container, { subtree: true, childList: true, attributes: true });
  });

  afterEach(async () => {
    observer.disconnect();
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it("shows the device's copy and requests no thumbnail until the add is acknowledged", async () => {
    const { replica, setQueued } = fakeReplica([imageId]);

    await render(replica, card(preview));

    await vi.waitFor(() => expect(thumbnail()?.getAttribute("src")).toBe("blob:device-image"));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(sources.some((source) => source.includes("/api/task-attachments/"))).toBe(false);

    // The server acknowledged the add: its thumbnail exists now.
    await act(async () => setQueued([]));

    expect(thumbnail()?.getAttribute("src")).toBe(serverThumbnail);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:device-image");
  });

  it("keeps showing the device's copy of a refused add in Review, with no request", async () => {
    // The add left the queue for Review; the row names it until the transfer's run ends.
    const { replica } = fakeReplica([], [imageId], [imageId]);

    await render(replica, card(preview));

    await vi.waitFor(() => expect(thumbnail()?.getAttribute("src")).toBe("blob:device-image"));
    expect(sources.some((source) => source.includes("/api/task-attachments/"))).toBe(false);
  });

  it("revokes the device's copy on unmount", async () => {
    const { replica } = fakeReplica([imageId]);
    await render(replica, card(preview));
    await vi.waitFor(() => expect(thumbnail()?.getAttribute("src")).toBe("blob:device-image"));

    await act(async () => root.unmount());

    expect(revokeObjectURL).toHaveBeenCalledWith("blob:device-image");
    root = createRoot(container);
  });

  it("shows the image tile, with no request, when the device no longer has the file", async () => {
    const { replica, read } = fakeReplica([imageId], []);

    await render(replica, card(preview));

    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    expect(fallback()).not.toBeNull();
    expect(thumbnail()).toBeNull();
    expect(sources).toEqual([]);
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("leaves a stored preview to the server's thumbnail, reading no file on the device", async () => {
    const { replica, read } = fakeReplica([]);

    await render(replica, card(preview));

    expect(thumbnail()?.getAttribute("src")).toBe(serverThumbnail);
    expect(read).not.toHaveBeenCalled();
  });

  it("shows no preview once a queued removal clears it", async () => {
    const { replica } = fakeReplica([]);

    await render(replica, card(null));

    expect(thumbnail()).toBeNull();
    expect(fallback()).toBeNull();
  });
});
