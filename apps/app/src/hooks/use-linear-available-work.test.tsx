// @vitest-environment happy-dom

import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  linearAvailableFixture,
  linearAvailableIds as f
} from "../../test-fixtures/linear-available";
import {
  linearAvailableWorkClient,
  LinearWorkRequestError,
  parseLinearAvailableWorkPage,
  type LinearAvailableWorkPage,
  type LinearCaptureRequest,
  type LinearCaptureResult
} from "@/lib/linear-available-work-client";
import { useLinearAvailableWork } from "./use-linear-available-work";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const owner = "b0000000-0000-4000-8000-000000000001";
const anotherOwner = "b0000000-0000-4000-8000-000000000002";
type Input = Parameters<typeof useLinearAvailableWork>[0];
type State = ReturnType<typeof useLinearAvailableWork>;
let root: Root | null;
let state: State;
let props: Input;
let strict = false;
function page(): LinearAvailableWorkPage {
  return parseLinearAvailableWorkPage(linearAvailableFixture());
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (value: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}
function result(request: LinearCaptureRequest, itemId: string = f.issue): LinearCaptureResult {
  return {
    provider: "linear",
    itemId,
    taskId: f.task,
    linkId: f.link,
    result: "created",
    requestedDestination: request.destination
  };
}
function Harness(input: Input) {
  state = useLinearAvailableWork(input);
  return null;
}
async function render(patch: Partial<Input> = {}) {
  props = { ...props, ...patch };
  root ??= createRoot(document.createElement("div"));
  await act(async () =>
    root?.render(
      strict ? (
        <StrictMode>
          <Harness {...props} />
        </StrictMode>
      ) : (
        <Harness {...props} />
      )
    )
  );
}
async function debounce() {
  await act(async () => vi.advanceTimersByTimeAsync(200));
}
async function mount(patch: Partial<Input> = {}) {
  await render(patch);
  await debounce();
}
async function action<T>(fn: () => Promise<T>) {
  let output!: T;
  await act(async () => {
    output = await fn();
  });
  return output;
}
beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
  root = null;
  strict = false;
  props = {
    enabled: true,
    ownerId: owner,
    defaultDestination: { kind: "planner_date", plannedDate: "2026-10-09" },
    destinations: [{ id: "tasks", label: "Tasks", destination: { kind: "all_tasks" } }],
    onCaptureResult: vi.fn()
  };
  vi.spyOn(linearAvailableWorkClient, "list").mockResolvedValue(page());
  vi.spyOn(linearAvailableWorkClient, "capture").mockImplementation(async (request, id) =>
    result(request, id)
  );
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("owner and query-scoped Linear panel state", () => {
  it("does not request or expose work without an enabled authenticated owner", async () => {
    await mount({ ownerId: null });
    expect(linearAvailableWorkClient.list).not.toHaveBeenCalled();
    expect(state.items).toEqual([]);
    expect(state.loading).toBe(false);
    await mount();
    await render({ ownerId: owner });
    await debounce();
    expect(state.items).toHaveLength(2);
    await render({ enabled: false });
    expect(state.items).toEqual([]);
    expect(state.facets.accounts).toEqual([]);
    expect(state.newItemIds).toEqual([]);
  });
  it("survives Strict Mode replay and cancels its active read on unmount", async () => {
    strict = true;
    await mount();
    expect(linearAvailableWorkClient.list).toHaveBeenCalledTimes(1);
    const signal = vi.mocked(linearAvailableWorkClient.list).mock.calls[0]![1].signal!;
    expect(signal.aborted).toBe(false);
    await act(async () => root?.unmount());
    root = null;
    expect(signal.aborted).toBe(true);
  });
  it("debounces edits and discards a late first page for the old filter", async () => {
    const old = deferred<LinearAvailableWorkPage>();
    vi.mocked(linearAvailableWorkClient.list).mockReturnValueOnce(old.promise);
    await mount();
    const signal = vi.mocked(linearAvailableWorkClient.list).mock.calls[0]![1].signal!;
    await act(async () => {
      state.setQuery("plan");
      state.setQuery("planner");
    });
    expect(state.items).toEqual([]);
    expect(signal.aborted).toBe(true);
    await debounce();
    expect(state.items).toHaveLength(2);
    await act(async () => old.resolve({ ...page(), items: [] }));
    expect(state.items).toHaveLength(2);
    expect(state.query).toBe("planner");
    expect(linearAvailableWorkClient.list).toHaveBeenCalledTimes(2);
  });
  it("retains the configured source tab and facets while a new query loads or fails", async () => {
    await mount();
    const pending = deferred<LinearAvailableWorkPage>();
    vi.mocked(linearAvailableWorkClient.list).mockReturnValueOnce(pending.promise);
    await act(async () => state.setQuery("planner"));
    expect(state.items).toEqual([]);
    expect(state.loading).toBe(true);
    expect(state.sourcesConfigured).toBe(true);
    expect(state.facets.teams[0]?.name).toBe("Synthetic team");
    await debounce();
    await act(async () => pending.reject(new LinearWorkRequestError(503)));
    expect(state.loading).toBe(false);
    expect(state.sourcesConfigured).toBe(true);
    expect(state.error).toBeDefined();
  });
  it("keeps the clear-indicators callback stable across host rerenders", async () => {
    await mount();
    const clear = state.clearNewItemIndicators;
    await act(async () => {
      clear();
      state.markRenderedItemsSeen(state.items);
    });
    expect(state.clearNewItemIndicators).toBe(clear);
    await act(async () => clear());
    expect(state.newItemIds).toEqual([]);
    expect(state.clearNewItemIndicators).toBe(clear);
  });
  it("resets filter, facets, receipts and seen state when the owner changes", async () => {
    await mount();
    await act(async () => {
      state.changeFilters({ teamId: f.team, itemKind: "issue" });
    });
    await debounce();
    await act(async () => state.markRenderedItemsSeen(state.items));
    await render({ ownerId: anotherOwner });
    expect(state.items).toEqual([]);
    expect(state.newItemIds).toEqual([]);
    expect(state.filters.teamId).toBe("all");
    expect(state.filters.itemKind).toBe("all");
    await debounce();
    expect(state.hasUnseenItems).toBe(true);
    expect(
      window.localStorage.getItem(`uredan:work-source-seen:v1:${anotherOwner}:linear`)
    ).toBeNull();
  });
  it("shares one update-time reference across pages and serializes duplicate Load more", async () => {
    await mount();
    await act(async () => state.changeFilters({ updated: "week" }));
    await debounce();
    const first = vi.mocked(linearAvailableWorkClient.list).mock.calls.at(-1)!;
    const more = deferred<LinearAvailableWorkPage>();
    vi.mocked(linearAvailableWorkClient.list).mockReturnValueOnce(more.promise);
    let pending!: Promise<void>;
    await act(async () => {
      pending = state.loadMore();
      void state.loadMore();
    });
    expect(state.loadingMore).toBe(true);
    expect(state.items).toHaveLength(2);
    expect(linearAvailableWorkClient.list).toHaveBeenCalledTimes(3);
    const next = vi.mocked(linearAvailableWorkClient.list).mock.calls.at(-1)!;
    expect(next[1].referenceTime).toBe(first[1].referenceTime);
    expect(next[1].cursor).toBe("synthetic.cursor");
    await act(async () => {
      more.resolve({ ...page(), nextCursor: null });
      await pending;
    });
    expect(state.items).toHaveLength(2);
    expect(state.hasMore).toBe(false);
  });
  it("discards an old Load more after a filter or owner change", async () => {
    await mount();
    const more = deferred<LinearAvailableWorkPage>();
    vi.mocked(linearAvailableWorkClient.list).mockReturnValueOnce(more.promise);
    let pending!: Promise<void>;
    await act(async () => {
      pending = state.loadMore();
    });
    const signal = vi.mocked(linearAvailableWorkClient.list).mock.calls.at(-1)![1].signal!;
    await render({ ownerId: anotherOwner });
    await debounce();
    expect(signal.aborted).toBe(true);
    await act(async () => {
      more.resolve({ ...page(), sourcesConfigured: false, nextCursor: null });
      await pending;
    });
    expect(state.sourcesConfigured).toBe(true);
    expect(state.hasMore).toBe(true);
  });
  it("keeps loaded rows and their cursor after Load more fails", async () => {
    await mount();
    vi.mocked(linearAvailableWorkClient.list).mockRejectedValueOnce(
      new Error("private provider error")
    );
    await action(() => state.loadMore());
    expect(state.items).toHaveLength(2);
    expect(state.hasMore).toBe(true);
    expect(state.error).toBe("More Linear work could not be loaded. Try again.");
    await action(() => state.loadMore());
    expect(state.error).toBeNull();
  });
  it("cannot acknowledge another provider or rows absent from the rendered result", async () => {
    const githubKey = `uredan:work-source-seen:v1:${owner}:github`;
    const githubLedger = JSON.stringify({ version: 1, itemIds: [f.issue] });
    window.localStorage.setItem(githubKey, githubLedger);
    await mount();
    expect(state.hasUnseenItems).toBe(true);
    await act(async () =>
      state.markRenderedItemsSeen([
        { ...state.items[0]!, provider: "github" } as never,
        { ...state.items[0]!, id: f.task }
      ])
    );
    expect(state.newItemIds).toEqual([]);
    await act(async () => state.markRenderedItemsSeen([state.items[0]!]));
    expect(state.newItemIds).toEqual([f.issue]);
    const ledger = window.localStorage.getItem(`uredan:work-source-seen:v1:${owner}:linear`)!;
    expect(JSON.parse(ledger)).toEqual({ version: 1, itemIds: [f.issue] });
    expect(ledger).not.toContain("handle");
    expect(ledger).not.toContain("Review");
    expect(window.localStorage.getItem(githubKey)).toBe(githubLedger);
  });
  it("retains in-memory seen state when browser storage is unavailable", async () => {
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    await mount();
    await act(async () => state.markRenderedItemsSeen(state.items));
    expect(state.hasUnseenItems).toBe(false);
    expect(state.newItemIds).toHaveLength(2);
    await act(async () => state.clearNewItemIndicators());
    expect(state.newItemIds).toEqual([]);
  });
});

describe("Linear capture result and receipt state", () => {
  it("requires an explicit destination when the current Tasks view is ambiguous", async () => {
    await mount({ defaultDestination: null });
    await action(() => state.add(state.items[0]!));
    expect(linearAvailableWorkClient.capture).not.toHaveBeenCalled();
    await action(() => state.addTo(state.items[0]!, "tasks"));
    expect(linearAvailableWorkClient.capture).toHaveBeenCalledWith(
      expect.objectContaining({ destination: { kind: "all_tasks" } }),
      f.issue,
      expect.any(AbortSignal)
    );
  });
  it("retains capture status when a filter or disconnect removes the source row", async () => {
    await mount();
    vi.mocked(linearAvailableWorkClient.capture).mockRejectedValueOnce(
      new LinearWorkRequestError(0)
    );
    await action(() => state.add(state.items[0]!));
    vi.mocked(linearAvailableWorkClient.list).mockResolvedValueOnce({
      ...page(),
      items: [],
      sourcesConfigured: false
    });
    await act(async () => state.setQuery("another item"));
    await debounce();
    expect(state.items).toEqual([]);
    expect(state.sourcesConfigured).toBe(false);
    expect(state.hasPendingCaptures).toBe(true);
    expect(state.captureStates[f.issue]).toEqual({
      title: "Review planner interactions",
      destinationLabel: "2026-10-09",
      status: "unknown"
    });
    await action(() => state.retryCapture(f.issue));
    expect(state.hasPendingCaptures).toBe(false);
    expect(state.captureStates).toEqual({});
  });
  it("reports checking the original intent separately from a first capture", async () => {
    await mount();
    const issue = state.items[0]!;
    vi.mocked(linearAvailableWorkClient.capture).mockRejectedValueOnce(
      new LinearWorkRequestError(0)
    );
    await action(() => state.add(issue));
    const check = deferred<LinearCaptureResult>();
    vi.mocked(linearAvailableWorkClient.capture).mockReturnValueOnce(check.promise);
    let pending!: Promise<unknown>;
    await act(async () => {
      pending = state.retryCapture(f.issue);
    });
    expect(state.captureStates[f.issue]?.status).toBe("checking");
    const request = vi.mocked(linearAvailableWorkClient.capture).mock.calls.at(-1)![0];
    await act(async () => {
      check.resolve(result(request));
      await pending;
    });
    expect(state.captureStates).toEqual({});
  });
  it("isolates pending rows, permits a second row and coalesces repeated Add", async () => {
    await mount();
    const issue = state.items[0]!,
      project = state.items[1]!;
    const one = deferred<LinearCaptureResult>(),
      two = deferred<LinearCaptureResult>();
    vi.mocked(linearAvailableWorkClient.capture)
      .mockReturnValueOnce(one.promise)
      .mockReturnValueOnce(two.promise);
    let first!: Promise<unknown>, second!: Promise<unknown>;
    await act(async () => {
      first = state.add(issue);
      second = state.add(project);
      void state.add(issue);
    });
    expect(state.busyItemIds).toEqual([f.issue, f.project]);
    expect(linearAvailableWorkClient.capture).toHaveBeenCalledTimes(2);
    const calls = vi.mocked(linearAvailableWorkClient.capture).mock.calls;
    await act(async () => {
      one.resolve(result(calls[0]![0]));
      await first;
    });
    expect(state.busyItemIds).toEqual([f.project]);
    expect(state.items.map(({ id }) => id)).toEqual([f.project]);
    await act(async () => {
      two.resolve(result(calls[1]![0], f.project));
      await second;
    });
    expect(state.items).toEqual([]);
    expect(props.onCaptureResult).toHaveBeenCalledTimes(2);
  });
  it("submits only the current signed authority and a deterministic destination", async () => {
    await mount();
    await action(() => state.addTo(state.items[1]!, "tasks"));
    expect(linearAvailableWorkClient.capture).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "linear",
        captureHandle: "synthetic.project.handle",
        destination: { kind: "all_tasks" }
      }),
      f.project,
      expect.any(AbortSignal)
    );
    expect(state.items.map(({ id }) => id)).toEqual([f.issue]);
  });
  it("does not submit missing destinations, stale/unknown work or non-rendered drag items", async () => {
    const stale = page();
    stale.items[0] = { ...stale.items[0]!, stale: true, externalUrl: null, captureHandle: null };
    stale.items[1] = { ...stale.items[1]!, providerState: { name: "Future", type: "unknown" } };
    vi.mocked(linearAvailableWorkClient.list).mockResolvedValueOnce(stale);
    await mount();
    await action(() => state.add(state.items[0]!));
    await action(() => state.add(state.items[1]!));
    await action(() => state.addTo(state.items[0]!, "missing"));
    await action(() => state.add({ ...state.items[0]!, id: f.task }));
    await action(() => state.addToPlanning(state.items[0]!, "not-a-day"));
    expect(linearAvailableWorkClient.capture).not.toHaveBeenCalled();
    expect(state.items).toHaveLength(2);
  });
  it("preserves unknown intent across destination and handle changes until explicit original-request retry", async () => {
    await mount();
    const issue = state.items[0]!;
    vi.mocked(linearAvailableWorkClient.capture).mockRejectedValueOnce(
      new LinearWorkRequestError(0)
    );
    await action(() => state.add(issue));
    expect(state.recoveries[f.issue]).toEqual({ destinationLabel: "2026-10-09" });
    const original = vi.mocked(linearAvailableWorkClient.capture).mock.calls[0]![0];
    await render({ defaultDestination: { kind: "planner_date", plannedDate: "2026-10-10" } });
    const refreshed = page();
    refreshed.items[0]!.captureHandle = "fresh.handle";
    vi.mocked(linearAvailableWorkClient.list).mockResolvedValueOnce(refreshed);
    await act(async () => state.retry());
    await debounce();
    await action(() => state.add(state.items[0]!));
    expect(linearAvailableWorkClient.capture).toHaveBeenCalledTimes(1);
    await action(() => state.retryCapture(f.issue));
    expect(vi.mocked(linearAvailableWorkClient.capture).mock.calls[1]![0]).toBe(original);
    expect(props.onCaptureResult).toHaveBeenCalledTimes(1);
    expect(state.recoveries).toEqual({});
  });
  it.each([500, 502, 503])(
    "retains exact intent after uncertain HTTP/acknowledgement failure %i",
    async (status) => {
      await mount();
      vi.mocked(linearAvailableWorkClient.capture).mockRejectedValueOnce(
        new LinearWorkRequestError(status)
      );
      await action(() => state.add(state.items[0]!));
      expect(state.recoveries[f.issue]).toBeDefined();
      expect(state.items).toHaveLength(2);
      expect(state.rowErrors[f.issue]).not.toContain("handle");
    }
  );
  it.each([400, 401, 403, 404, 409, 429])(
    "releases a rejected attempt without reporting unknown success (%i)",
    async (status) => {
      await mount();
      const issue = state.items[0]!;
      vi.mocked(linearAvailableWorkClient.capture).mockRejectedValueOnce(
        new LinearWorkRequestError(status, 30)
      );
      await action(() => state.add(issue));
      expect(state.recoveries).toEqual({});
      expect(state.rowErrors[f.issue]).toBeDefined();
      expect(state.busyItemIds).toEqual([]);
      const original = vi.mocked(linearAvailableWorkClient.capture).mock.calls[0]![0];
      await action(() => state.add(issue));
      expect(
        vi.mocked(linearAvailableWorkClient.capture).mock.calls[1]![0].idempotencyKey
      ).not.toBe(original.idempotencyKey);
    }
  );
  it("reports already-linked distinctly without claiming creation, movement or restore", async () => {
    await mount();
    vi.mocked(linearAvailableWorkClient.capture).mockImplementationOnce(async (request) => ({
      ...result(request),
      result: "already_linked"
    }));
    await action(() => state.add(state.items[0]!));
    expect(props.onCaptureResult).toHaveBeenCalledWith(
      expect.objectContaining({ result: "already_linked" }),
      "2026-10-09"
    );
    expect(state.items.map(({ id }) => id)).toEqual([f.project]);
  });
  it("does not reintroduce a captured row from a page started before commit", async () => {
    await mount();
    const issue = state.items[0]!;
    const more = deferred<LinearAvailableWorkPage>();
    vi.mocked(linearAvailableWorkClient.list).mockReturnValueOnce(more.promise);
    let pending!: Promise<void>;
    await act(async () => {
      pending = state.loadMore();
    });
    await action(() => state.add(issue));
    await act(async () => {
      more.resolve(page());
      await pending;
    });
    expect(state.items.map(({ id }) => id)).toEqual([f.project]);
  });
  it("suppresses late capture callbacks and aborts requests after an owner changes", async () => {
    await mount();
    const oldItem = state.items[0]!;
    const pending = deferred<LinearCaptureResult>();
    vi.mocked(linearAvailableWorkClient.capture).mockReturnValueOnce(pending.promise);
    let request!: Promise<unknown>;
    await act(async () => {
      request = state.add(oldItem);
    });
    const call = vi.mocked(linearAvailableWorkClient.capture).mock.calls[0]!;
    await render({ ownerId: anotherOwner });
    await debounce();
    expect(call[2]?.aborted).toBe(true);
    await act(async () => {
      pending.resolve(result(call[0]));
      await request;
    });
    expect(props.onCaptureResult).not.toHaveBeenCalled();
    expect(state.items).toHaveLength(2);
    expect(state.busyItemIds).toEqual([]);
    expect(state.recoveries).toEqual({});
  });
  it("does not retry known committed capture when host refresh fails", async () => {
    await mount({ onCaptureResult: vi.fn().mockRejectedValue(new Error("private task data")) });
    await action(() => state.add(state.items[0]!));
    expect(state.items.map(({ id }) => id)).toEqual([f.project]);
    expect(state.recoveries).toEqual({});
    expect(state.captureRefreshError).toBe(
      "The task is linked, but the planner could not refresh. Reload the planner."
    );
    await action(() => state.retryCapture(f.issue));
    expect(linearAvailableWorkClient.capture).toHaveBeenCalledTimes(1);
  });
});

describe("confirmed exact-link release of captured Linear work", () => {
  it("keeps suppression through ordinary retry and releases only the detached association on fresh browse", async () => {
    await mount();
    const issue = state.items.find(({ id }) => id === f.issue)!;
    const project = state.items.find(({ id }) => id === f.project)!;
    vi.mocked(linearAvailableWorkClient.capture).mockImplementation(async (request, itemId) => ({
      ...result(request, itemId),
      ...(itemId === f.project ? { taskId: f.project, linkId: f.workspace } : {})
    }));
    await action(() => state.add(issue));
    await action(() => state.add(project));
    await act(async () => state.retry());
    await debounce();
    expect(state.items).toEqual([]);
    await act(async () => state.releaseCapturedLink(f.task, f.link));
    expect(state.items).toEqual([]);
    await debounce();
    expect(state.items.map(({ id }) => id)).toEqual([f.issue]);
    expect(linearAvailableWorkClient.capture).toHaveBeenCalledTimes(2);
    expect(props.onCaptureResult).toHaveBeenCalledTimes(2);
  });

  it("does not release a newer association or another task from an old detach acknowledgement", async () => {
    await mount();
    vi.mocked(linearAvailableWorkClient.capture).mockImplementationOnce(async (request) => ({
      ...result(request),
      linkId: f.workspace
    }));
    await action(() => state.add(state.items[0]!));
    await act(async () => state.releaseCapturedLink(f.task, f.link));
    await debounce();
    expect(state.items.map(({ id }) => id)).toEqual([f.project]);
    await act(async () => state.releaseCapturedLink(f.project, f.workspace));
    await debounce();
    expect(state.items.map(({ id }) => id)).toEqual([f.project]);
    await act(async () => state.releaseCapturedLink(f.task, f.workspace));
    await debounce();
    expect(state.items.map(({ id }) => id)).toEqual([f.issue, f.project]);
    expect(linearAvailableWorkClient.capture).toHaveBeenCalledOnce();
  });

  it("ignores an old-owner release callback after the next owner captures its own association", async () => {
    await mount();
    const oldRelease = state.releaseCapturedLink;
    await render({ ownerId: anotherOwner });
    await debounce();
    await action(() => state.add(state.items[0]!));
    const before = vi.mocked(linearAvailableWorkClient.list).mock.calls.length;
    await act(async () => oldRelease(f.task, f.link));
    await debounce();
    expect(linearAvailableWorkClient.list).toHaveBeenCalledTimes(before);
    expect(state.items.map(({ id }) => id)).toEqual([f.project]);
  });
});
