// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlannerReplica, PlannerReplicaConflict } from "@/lib/planner-replica";
import type { AttachmentReviewState } from "@/lib/task-commands/attachments";

import { useAttachmentReview } from "./use-attachment-review";

/**
 * `useAttachmentReview` reads what Review shows for files only while Review is open and lists an
 * `add-attachment` (ADR 0056, "Conflicts and recovery"), so Review of any other change reads
 * nothing.
 */

const readAttachmentReview = vi.fn<(ids: readonly string[]) => Promise<AttachmentReviewState>>();
vi.mock("@/lib/task-commands/attachments", () => ({
  readAttachmentReview: (_replica: unknown, ids: readonly string[]) => readAttachmentReview(ids)
}));

const replicaRef: { current: Pick<PlannerReplica, "attachmentFiles"> | null } = {
  current: {
    attachmentFiles: () => {
      throw new Error("The hook reads through readAttachmentReview.");
    }
  }
};

function conflict(kind: string, attachmentId: string): PlannerReplicaConflict {
  return { mutationId: attachmentId, mutation: { kind, attachmentId } } as never;
}

const fileA = conflict("add-attachment", "a");
const fileB = conflict("add-attachment", "b");
const removal = conflict("remove-attachment", "c");
const patch = conflict("patch", "d");

function state(...ids: string[]): AttachmentReviewState {
  return {
    files: new Map(ids.map((id) => [id, { blob: new Blob([id]), filename: `${id}.pdf` }])),
    taskFileCounts: new Map()
  };
}

let container: HTMLDivElement;
let root: Root;
let latest: AttachmentReviewState | null;

function Probe(props: { open: boolean; conflicts: PlannerReplicaConflict[] }) {
  latest = useAttachmentReview(replicaRef, props);
  return null;
}

async function render(open: boolean, conflicts: PlannerReplicaConflict[]) {
  await act(async () => root.render(<Probe open={open} conflicts={conflicts} />));
}

describe("useAttachmentReview", () => {
  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    readAttachmentReview.mockReset();
    latest = null;
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("reads nothing while Review is closed or lists no file to add", async () => {
    await render(false, [fileA]);
    await render(true, [removal, patch]);
    await render(true, []);

    expect(readAttachmentReview).not.toHaveBeenCalled();
    expect(latest).toBeNull();
  });

  it("reads the files Review lists once it opens, and answers null again once it closes", async () => {
    readAttachmentReview.mockResolvedValue(state("a", "b"));

    await render(true, [fileA, patch, fileB]);

    expect(readAttachmentReview).toHaveBeenCalledExactlyOnceWith(["a", "b"]);
    expect(latest).toEqual(state("a", "b"));

    await render(false, [fileA, patch, fileB]);

    expect(latest).toBeNull();
  });

  it("reads again when its files change, keeping the last answer meanwhile", async () => {
    readAttachmentReview.mockResolvedValueOnce(state("a", "b"));
    await render(true, [fileA, fileB]);
    let answer!: (review: AttachmentReviewState) => void;
    readAttachmentReview.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));

    await render(true, [fileA]);

    expect(readAttachmentReview).toHaveBeenLastCalledWith(["a"]);
    expect(latest).toEqual(state("a", "b"));

    await act(async () => answer(state("a")));

    expect(latest).toEqual(state("a"));
  });

  it("opens on nothing until its first read answers, never on an earlier session's answer", async () => {
    readAttachmentReview.mockResolvedValueOnce(state("a"));
    await render(true, [fileA]);
    await render(false, [fileA]);
    let answer!: (review: AttachmentReviewState) => void;
    readAttachmentReview.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));

    await render(true, [fileA]);

    expect(latest).toBeNull();

    await act(async () => answer(state()));

    expect(latest).toEqual(state());
  });

  it("drops an answer for files Review no longer lists", async () => {
    let first!: (review: AttachmentReviewState) => void;
    readAttachmentReview.mockReturnValueOnce(new Promise((resolve) => (first = resolve)));
    readAttachmentReview.mockResolvedValueOnce(state("b"));
    await render(true, [fileA]);
    await render(true, [fileB]);

    await act(async () => first(state("a")));

    expect(latest).toEqual(state("b"));
  });

  it("answers that no file is kept when the read fails, which leaves Discard", async () => {
    readAttachmentReview.mockRejectedValue(new Error("IndexedDB closed"));

    await render(true, [fileA]);

    expect(latest).toEqual({ files: new Map(), taskFileCounts: null });
  });
});
