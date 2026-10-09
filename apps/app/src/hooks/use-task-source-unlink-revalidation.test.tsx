// @vitest-environment happy-dom

import { taskSourceUnlinks } from "@/lib/task-source-unlink-runtime";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTaskSourceUnlinkRevalidation } from "./use-task-source-unlink-revalidation";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const owner = "a0000000-0000-4000-8000-000000000001";
const otherOwner = "a0000000-0000-4000-8000-000000000002";
const taskId = "a0000000-0000-4000-8000-000000000003";
const linkId = "a0000000-0000-4000-8000-000000000004";
const intent = {
  taskId,
  linkId,
  expectedLinkVersion: 2,
  idempotencyKey: "a0000000-0000-4000-8000-000000000005"
};
type Input = Parameters<typeof useTaskSourceUnlinkRevalidation>[0];
function Harness(input: Input) {
  useTaskSourceUnlinkRevalidation(input);
  return null;
}
let root: Root | null;
let container: HTMLDivElement;
let fetcher: ReturnType<typeof vi.fn<typeof fetch>>;
async function render(onConfirmed: Input["onConfirmed"], changes: Partial<Input> = {}) {
  root ??= createRoot(container);
  await act(async () =>
    root!.render(<Harness mode="live" ownerId={owner} onConfirmed={onConfirmed} {...changes} />)
  );
}
beforeEach(() => {
  vi.useFakeTimers();
  root = null;
  container = document.createElement("div");
  document.body.append(container);
  taskSourceUnlinks.activateOwner(null);
  fetcher = vi.fn<typeof fetch>(async () => Response.json({ taskId, linkId, detached: true }));
  vi.stubGlobal("fetch", fetcher);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  taskSourceUnlinks.activateOwner(null);
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("host-owned source unlink revalidation", () => {
  it("refreshes the current host for a confirmed unlink independently of inspector lifetime", async () => {
    const onConfirmed = vi.fn();
    await render(onConfirmed);
    taskSourceUnlinks.start(owner, intent);
    await act(async () => vi.advanceTimersByTimeAsync(5_500));
    expect(onConfirmed).toHaveBeenCalledExactlyOnceWith(taskId, linkId);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(taskSourceUnlinks.getSnapshot(owner, taskId)).toEqual([]);
  });

  it("preserves the queued intent across same-owner route host replacement and refreshes only the new host", async () => {
    const oldHost = vi.fn(),
      newHost = vi.fn();
    await render(oldHost);
    taskSourceUnlinks.start(owner, intent);
    await act(async () => root!.unmount());
    root = null;
    await render(newHost);
    expect(taskSourceUnlinks.getSnapshot(owner, taskId)[0]?.phase).toBe("queued");
    await act(async () => vi.advanceTimersByTimeAsync(5_500));
    expect(oldHost).not.toHaveBeenCalled();
    expect(newHost).toHaveBeenCalledExactlyOnceWith(taskId, linkId);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("uses the latest host callback without restarting or duplicating the pending intent", async () => {
    const first = vi.fn(),
      latest = vi.fn();
    await render(first);
    taskSourceUnlinks.start(owner, intent);
    await render(latest);
    await act(async () => vi.advanceTimersByTimeAsync(5_500));
    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledExactlyOnceWith(taskId, linkId);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("cancels undispatched work and contains an earlier dispatched response after an owner change", async () => {
    const oldHost = vi.fn(),
      newHost = vi.fn();
    await render(oldHost);
    taskSourceUnlinks.start(owner, intent);
    await render(newHost, { ownerId: otherOwner });
    await act(async () => vi.advanceTimersByTimeAsync(5_500));
    expect(fetcher).not.toHaveBeenCalled();
    await render(oldHost);
    let resolve!: (response: Response) => void;
    fetcher.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      })
    );
    taskSourceUnlinks.start(owner, intent);
    await act(async () => vi.advanceTimersByTimeAsync(5_500));
    await render(newHost, { ownerId: otherOwner });
    await act(async () => {
      resolve(Response.json({ taskId, linkId, detached: true }));
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(oldHost).not.toHaveBeenCalled();
    expect(newHost).not.toHaveBeenCalled();
    expect(taskSourceUnlinks.getSnapshot(otherOwner, taskId)).toEqual([]);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it.each([null, "invalid-owner"])(
    "does not activate unvalidated or mock owner scope (%s)",
    async (ownerId) => {
      const onConfirmed = vi.fn();
      await render(onConfirmed, { ownerId });
      expect(taskSourceUnlinks.start(owner, intent)).toBe("inactive");
      await render(onConfirmed, { mode: "mock" });
      expect(taskSourceUnlinks.start(owner, intent)).toBe("inactive");
      expect(fetcher).not.toHaveBeenCalled();
    }
  );

  it.each(["sync", "async"])(
    "a %s refresh failure never re-dispatches confirmed unlink",
    async (kind) => {
      const onConfirmed = vi.fn(() => {
        if (kind === "sync") throw new Error("private task data");
        return Promise.reject(new Error("private task data"));
      });
      await render(onConfirmed);
      taskSourceUnlinks.start(owner, intent);
      await act(async () => vi.advanceTimersByTimeAsync(5_500));
      await act(async () => vi.advanceTimersByTimeAsync(60_000));
      expect(onConfirmed).toHaveBeenCalledOnce();
      expect(fetcher).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    }
  );
});
