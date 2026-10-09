import { workSourceAvailableListV3OutputSchema } from "@uredan/application";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  linearAvailableFilters,
  linearAvailableFixture,
  linearAvailableIds as f
} from "../../test-fixtures/linear-available";
import {
  createLinearAvailableWorkSearchParams,
  createLinearCaptureRequest,
  linearAvailableWorkClient,
  LinearWorkRequestError,
  parseLinearAvailableWorkPage
} from "./linear-available-work-client";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const referenceTime = new Date("2026-10-09T03:00:00.000Z");
function capture() {
  const item = linearAvailableFixture().items[0]!;
  return createLinearCaptureRequest(
    item,
    { kind: "planner_date", plannedDate: "2026-10-09", beforeTaskId: undefined },
    f.receipt
  );
}
function output(input = capture()) {
  return {
    provider: "linear",
    itemId: f.issue,
    taskId: f.task,
    linkId: f.link,
    result: "created",
    requestedDestination: input.destination
  };
}

describe("Linear Available work display and transport contracts", () => {
  it("reads the same mixed issue/project display projection as the versioned server schema", () => {
    const page = linearAvailableFixture();
    expect(parseLinearAvailableWorkPage(page)).toEqual(
      workSourceAvailableListV3OutputSchema.parse(page)
    );
    expect(parseLinearAvailableWorkPage(page).items[0]?.estimatePoints).toBe(5);
    expect(parseLinearAvailableWorkPage(page).items[1]?.targetDate).toEqual({
      kind: "timeframe",
      label: "Q4 2026",
      precision: "quarter"
    });
  });
  it("retains unavailable and unknown-state context without fabricating source authority", () => {
    const page = linearAvailableFixture();
    const issue = page.items[0]!;
    const unavailable = {
      ...issue,
      stale: true,
      captureHandle: null,
      externalUrl: null,
      providerState: { name: "Future state", type: "unknown" }
    };
    expect(parseLinearAvailableWorkPage({ ...page, items: [unavailable] }).items[0]).toMatchObject({
      stale: true,
      externalUrl: null,
      captureHandle: null
    });
    expect(() =>
      createLinearCaptureRequest(
        { ...issue, providerState: { name: "Future state", type: "unknown" } },
        { kind: "braindump" },
        f.receipt
      )
    ).toThrow(LinearWorkRequestError);
  });
  it.each([
    { body: "private provider content" },
    { immutableResourceId: f.issue },
    { externalUrl: "https://evil.example/synthetic/issue/SYN-42" },
    { externalUrl: "https://linear.app/synthetic/issue/SYN-42?token=private" },
    { externalUrl: "https://linear.app/synthetic/issue/SYN-43" },
    { externalUrl: "https://linear.app/synthetic/project/planner-improvements" },
    { title: "unsafe\u202Etext" },
    { stale: true },
    { captureHandle: null },
    { providerState: { id: f.team, name: "Started", type: "started" } },
    { dueDate: "2026-02-30" },
    { estimatePoints: Number.POSITIVE_INFINITY }
  ])("rejects unapproved display or link fields with safe errors: %j", (patch) => {
    const page = linearAvailableFixture();
    let error: unknown;
    try {
      parseLinearAvailableWorkPage({ ...page, items: [{ ...page.items[0], ...patch }] });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(LinearWorkRequestError);
    expect(error).toMatchObject({
      status: 502,
      message: "Linear work could not be loaded or captured."
    });
  });
  it("does not coerce a project into issue fields or accept duplicate row identities", () => {
    const page = linearAvailableFixture();
    expect(() =>
      parseLinearAvailableWorkPage({ ...page, items: [{ ...page.items[1], estimatePoints: 5 }] })
    ).toThrow();
    expect(() =>
      parseLinearAvailableWorkPage({ ...page, items: [page.items[0], page.items[0]] })
    ).toThrow();
    expect(() => parseLinearAvailableWorkPage({ ...page, provider: "github" })).toThrow();
  });
  it("retains one update-time reference and uses only Linear refinement names across pages", () => {
    const filters = {
      ...linearAvailableFilters,
      query: " planner ",
      facetQuery: " Synthetic ",
      workspaceId: f.workspace,
      connectionId: f.account,
      teamId: f.team,
      projectId: f.project,
      itemKind: "issue" as const,
      state: "started" as const,
      relationship: "assigned" as const,
      subIssues: "sub_issues" as const,
      includeArchived: true,
      updated: "week" as const
    };
    const first = createLinearAvailableWorkSearchParams(filters, { referenceTime });
    const next = createLinearAvailableWorkSearchParams(filters, { referenceTime, cursor: "next" });
    expect(Object.fromEntries(first)).toEqual({
      provider: "linear",
      pageSize: "25",
      query: "planner",
      facetQuery: "Synthetic",
      workspaceId: f.workspace,
      connectionId: f.account,
      teamId: f.team,
      projectId: f.project,
      itemKind: "issue",
      relationship: "assigned",
      state: "started",
      subIssues: "sub_issues",
      includeArchived: "true",
      updatedAfter: "2026-10-02T03:00:00.000Z"
    });
    expect(next.get("updatedAfter")).toBe(first.get("updatedAfter"));
    expect(next.get("cursor")).toBe("next");
    expect(first.has("sourceContainer")).toBe(false);
  });
  it("bounds queries, page sizes and selected UUIDs before a browser request", () => {
    for (const filters of [
      { ...linearAvailableFilters, query: "x".repeat(201) },
      { ...linearAvailableFilters, facetQuery: "x".repeat(201) },
      { ...linearAvailableFilters, teamId: "not-an-id" }
    ])
      expect(() => createLinearAvailableWorkSearchParams(filters, { referenceTime })).toThrow();
    for (const pageSize of [0, 101, 1.5])
      expect(() =>
        createLinearAvailableWorkSearchParams(linearAvailableFilters, { referenceTime, pageSize })
      ).toThrow();
  });
});

describe("Linear capture transport", () => {
  it("prepares immutable opaque authority and canonical wire intent without display or provider IDs", () => {
    const input = capture();
    expect(Object.isFrozen(input)).toBe(true);
    expect(Object.isFrozen(input.destination)).toBe(true);
    expect(input.destination).toEqual({ kind: "planner_date", plannedDate: "2026-10-09" });
    expect(Object.keys(input).sort()).toEqual([
      "captureHandle",
      "destination",
      "idempotencyKey",
      "provider"
    ]);
    expect(JSON.stringify(input)).not.toContain("beforeTaskId");
  });
  it("accepts new and already-linked results without assuming the requested destination moved an existing task", async () => {
    const input = capture();
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json(output(input), { status: 201 }))
      .mockResolvedValueOnce(Response.json({ ...output(input), result: "already_linked" }));
    vi.stubGlobal("fetch", fetcher);
    expect(await linearAvailableWorkClient.capture(input, f.issue)).toMatchObject({
      result: "created",
      taskId: f.task
    });
    expect(await linearAvailableWorkClient.capture(input, f.issue)).toMatchObject({
      result: "already_linked",
      taskId: f.task
    });
    expect(fetcher.mock.calls[0]?.[1]?.body).toBe(fetcher.mock.calls[1]?.[1]?.body);
  });
  it("retries the exact receipt key, handle and destination after an uncertain network response", async () => {
    const input = capture();
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new Error("private network diagnostics"))
      .mockResolvedValueOnce(Response.json(output(input)));
    vi.stubGlobal("fetch", fetcher);
    await expect(linearAvailableWorkClient.capture(input, f.issue)).rejects.toMatchObject({
      status: 0,
      message: "Linear work could not be loaded or captured."
    });
    await expect(linearAvailableWorkClient.capture(input, f.issue)).resolves.toMatchObject({
      taskId: f.task
    });
    expect(fetcher.mock.calls[0]?.[1]?.body).toBe(fetcher.mock.calls[1]?.[1]?.body);
    expect(JSON.parse(fetcher.mock.calls[0]?.[1]?.body)).toEqual(input);
  });
  it.each([
    { provider: "github" },
    { itemId: f.project },
    { requestedDestination: { kind: "important" } },
    { body: "private" }
  ])("rejects an acknowledgement for different authority or intent: %j", async (patch) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ...output(), ...patch })));
    await expect(linearAvailableWorkClient.capture(capture(), f.issue)).rejects.toMatchObject({
      status: 502
    });
  });
  it("never sends raw authority fields, ambiguous anchors, Quick Add or invalid dates", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const row = linearAvailableFixture().items[0]!;
    for (const destination of [
      { kind: "quick_add" as const },
      { kind: "planner_date" as const, plannedDate: "2026-02-30" },
      { kind: "braindump" as const, beforeTaskId: f.task, afterTaskId: f.link }
    ])
      expect(() => createLinearCaptureRequest(row, destination, f.receipt)).toThrow();
    await expect(
      linearAvailableWorkClient.capture(
        { ...capture(), resourceId: f.issue } as ReturnType<typeof capture>,
        f.issue
      )
    ).rejects.toMatchObject({ status: 400 });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("bounds acknowledgements and rejects HTML or invalid UTF-8 without retaining response content", async () => {
    for (const response of [
      new Response("private sign-in HTML", { headers: { "Content-Type": "text/html" } }),
      Response.json({ title: "x".repeat(128 * 1_024) }),
      new Response(new Uint8Array([0xff]), { headers: { "Content-Type": "application/json" } })
    ]) {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
      await expect(linearAvailableWorkClient.capture(capture(), f.issue)).rejects.toMatchObject({
        status: 502
      });
    }
  });
  it("does not read or expose error bodies, and accepts only bounded Retry-After seconds", async () => {
    const response = new Response("private provider failure", {
      status: 429,
      headers: { "Retry-After": "30" }
    });
    const text = vi.spyOn(response, "text");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    await expect(linearAvailableWorkClient.capture(capture(), f.issue)).rejects.toMatchObject({
      status: 429,
      retryAfterSeconds: 30
    });
    expect(text).not.toHaveBeenCalled();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response("private", { status: 429, headers: { "Retry-After": "901" } })
        )
    );
    await expect(linearAvailableWorkClient.capture(capture(), f.issue)).rejects.toMatchObject({
      retryAfterSeconds: undefined
    });
  });
  it("aborts bounded requests and removes the caller abort listener after completion", async () => {
    vi.useFakeTimers();
    const caller = new AbortController();
    const remove = vi.spyOn(caller.signal, "removeEventListener");
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_path: string, options: RequestInit) =>
          new Promise((_resolve, reject) =>
            options.signal?.addEventListener("abort", () => reject(new Error("aborted")), {
              once: true
            })
          )
      )
    );
    const pending = linearAvailableWorkClient.capture(capture(), f.issue, caller.signal);
    const checked = expect(pending).rejects.toMatchObject({ status: 0 });
    await vi.advanceTimersByTimeAsync(120_000);
    await checked;
    expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
    expect(vi.getTimerCount()).toBe(0);
  });
  it("reads the versioned endpoint with an explicit Linear provider and no cache", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json(linearAvailableFixture()));
    vi.stubGlobal("fetch", fetcher);
    expect(
      await linearAvailableWorkClient.list(linearAvailableFilters, { referenceTime })
    ).toMatchObject({ provider: "linear", sourcesConfigured: true });
    expect(fetcher.mock.calls[0]?.[0]).toBe(
      "/api/work-sources/available/v3?provider=linear&pageSize=25"
    );
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({
      cache: "no-store",
      headers: { Accept: "application/json" }
    });
  });

  it("cancels a response body that stalls after headers rather than waiting beyond the browse deadline", async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"provider":"linear",'));
      },
      cancel
    });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(new Response(body, { headers: { "Content-Type": "application/json" } }))
    );
    const pending = linearAvailableWorkClient.list(linearAvailableFilters, { referenceTime });
    const checked = expect(pending).rejects.toMatchObject({ status: 0 });
    await vi.advanceTimersByTimeAsync(15_000);
    await checked;
    expect(cancel).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
