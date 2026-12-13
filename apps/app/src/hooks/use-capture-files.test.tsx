// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { PlannerReplica, PlannerReplicaSnapshot } from "@/lib/planner-replica";

import { useCaptureFiles } from "./use-capture-files";

/**
 * `useCaptureFiles` gives route Quick Add's files (ADR 0056): whether a capture keeps its files on
 * this device, which follows the `add-attachment` advertisement, and how many files have not
 * reached the server, which does not. A file queued before the kind was turned off is still on
 * this device, and Settings' sign-out warning names it, as Planner's does.
 */

type Snapshot = Pick<PlannerReplicaSnapshot, "syncFeatures" | "queuedChanges" | "conflicts">;

const advertised = {
  mutationKinds: ["add-attachment", "remove-attachment"]
} as unknown as PlannerReplicaSnapshot["syncFeatures"];

function change(kind: string) {
  return { mutation: { kind } } as never;
}

/** A replica whose snapshot the test swaps, telling the hook as a replica would. */
function fakeReplica(initial: Snapshot) {
  let snapshot = initial;
  const listeners = new Set<() => void>();
  return {
    replica: {
      getSnapshot: () => snapshot as PlannerReplicaSnapshot,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }
    } satisfies Pick<PlannerReplica, "subscribe" | "getSnapshot">,
    publish(next: Snapshot) {
      snapshot = next;
      for (const listener of listeners) listener();
    }
  };
}

let container: HTMLDivElement;
let root: Root;
let latest: ReturnType<typeof useCaptureFiles> | null;

function Probe(props: {
  replica: Pick<PlannerReplica, "subscribe" | "getSnapshot">;
  enabled: boolean;
}) {
  latest = useCaptureFiles(props.replica, props.enabled);
  return null;
}

describe("useCaptureFiles", () => {
  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    latest = null;
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("counts files queued before add-attachment stopped being advertised", async () => {
    const queued = [change("create"), change("add-attachment")];
    const { replica, publish } = fakeReplica({
      syncFeatures: advertised,
      queuedChanges: queued,
      conflicts: []
    });
    await act(async () => root.render(<Probe replica={replica} enabled />));
    expect(latest).toEqual({ savesFiles: true, unsyncedFileCount: 1 });

    // The kind is turned off: new captures stop keeping files, but this one is still here, and
    // so is a refused one waiting in Review.
    await act(async () =>
      publish({
        syncFeatures: null,
        queuedChanges: queued,
        conflicts: [change("add-attachment"), change("patch")]
      })
    );
    expect(latest).toEqual({ savesFiles: false, unsyncedFileCount: 2 });
  });

  it("reports nothing while offline capture is off", async () => {
    const { replica } = fakeReplica({
      syncFeatures: advertised,
      queuedChanges: [change("add-attachment")],
      conflicts: []
    });
    await act(async () => root.render(<Probe replica={replica} enabled={false} />));
    expect(latest).toEqual({ savesFiles: false, unsyncedFileCount: 0 });
  });
});
