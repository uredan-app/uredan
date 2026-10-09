import {
  taskIntegrationSourceDetachOutputSchema,
  taskIntegrationSourceDetachV2InputSchema
} from "@uredan/application";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createTaskIntegrationSourceDetachV2Intent,
  detachTaskIntegrationSourceV2,
  TaskIntegrationSourceDetachError,
  taskIntegrationSourceDetachV2ClientInputSchema,
  taskIntegrationSourceDetachV2ClientOutputSchema
} from "./task-integration-source-detach-client";

const taskId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const linkId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const idempotencyKey = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const intent = { taskId, linkId, idempotencyKey, expectedLinkVersion: 2 };
const result = { taskId, linkId, detached: true };
const otherId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

afterEach(() => vi.useRealTimers());

describe("v2 local detach browser/application/MCP schema parity", () => {
  it.each([
    intent,
    { ...intent, expectedLinkVersion: 1 },
    { ...intent, expectedLinkVersion: 2_147_483_647 },
    { ...intent, taskId: taskId.toUpperCase(), linkId: linkId.toUpperCase() }
  ])("accepts the public input without adding provider or owner authority (%#)", (value) => {
    expect(taskIntegrationSourceDetachV2ClientInputSchema.parse(value)).toEqual(
      taskIntegrationSourceDetachV2InputSchema.parse(value)
    );
  });

  it.each([
    { ...intent, ownerId: taskId },
    { ...intent, provider: "linear" },
    { ...intent, externalHref: "https://linear.app/synthetic/issue/SYN-42" },
    { ...intent, token: "private" },
    { ...intent, taskId: "invalid" },
    { ...intent, linkId: "invalid" },
    { ...intent, idempotencyKey: "invalid" },
    { ...intent, expectedLinkVersion: 0 },
    { ...intent, expectedLinkVersion: -1 },
    { ...intent, expectedLinkVersion: 1.5 },
    { ...intent, expectedLinkVersion: "2" },
    { ...intent, expectedLinkVersion: 2_147_483_648 },
    { ...intent, expectedLinkVersion: Number.NaN },
    { ...intent, expectedLinkVersion: Number.POSITIVE_INFINITY },
    null,
    { taskId, linkId, expectedLinkVersion: 1 }
  ])("rejects the same invalid input before dispatch (%#)", async (value) => {
    expect(taskIntegrationSourceDetachV2InputSchema.safeParse(value).success).toBe(false);
    expect(taskIntegrationSourceDetachV2ClientInputSchema.safeParse(value).success).toBe(false);
    const fetcher = vi.fn<typeof fetch>();
    await expect(
      detachTaskIntegrationSourceV2(value as typeof intent, { fetcher })
    ).rejects.toMatchObject({
      kind: "invalid_input",
      status: null,
      message: "Choose a valid task source to unlink."
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    result,
    { ...result, taskId: taskId.toUpperCase(), linkId: linkId.toUpperCase() },
    { ...result, detached: false },
    { ...result, detached: "true" },
    { ...result, taskId: "invalid" },
    { ...result, linkId: "invalid" },
    { ...result, token: "private" },
    { ...result, provider: "linear" },
    { taskId, linkId },
    null
  ])("matches the existing strict acknowledgement contract (%#)", (value) => {
    expect(taskIntegrationSourceDetachV2ClientOutputSchema.safeParse(value).success).toBe(
      taskIntegrationSourceDetachOutputSchema.safeParse(value).success
    );
  });
});

describe("exact local detach transport", () => {
  it("copies and freezes the complete original intent without creating or changing its key", () => {
    const input = { ...intent };
    const reviewed = createTaskIntegrationSourceDetachV2Intent(input);
    input.linkId = otherId;
    input.expectedLinkVersion = 99;
    input.idempotencyKey = otherId;
    expect(reviewed).toEqual(intent);
    expect(reviewed).not.toBe(input);
    expect(Object.isFrozen(reviewed)).toBe(true);
  });

  it("sends exactly one versioned same-origin DELETE and validates its final acknowledgement", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json(result));
    expect(await detachTaskIntegrationSourceV2(intent, { fetcher })).toEqual(result);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      `/api/task-system/tasks/${taskId}/external-source/v2`,
      {
        method: "DELETE",
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
        headers: { accept: "application/json", "Content-Type": "application/json" },
        body: expect.any(String),
        signal: expect.any(AbortSignal)
      }
    );
    expect(JSON.parse(String(fetcher.mock.calls[0]![1]!.body))).toEqual({
      linkId,
      idempotencyKey,
      expectedLinkVersion: 2
    });
    const signal = fetcher.mock.calls[0]![1]!.signal!;
    expect(signal.aborted).toBe(true);
  });

  it("compares UUID identity without rejecting a canonical case-only acknowledgement", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json({ ...result, taskId: taskId.toUpperCase(), linkId: linkId.toUpperCase() })
    );
    expect(await detachTaskIntegrationSourceV2(intent, { fetcher })).toEqual({
      ...result,
      taskId: taskId.toUpperCase(),
      linkId: linkId.toUpperCase()
    });
  });

  it("preserves the original intent for explicit retry after a lost acknowledgement", async () => {
    const reviewed = createTaskIntegrationSourceDetachV2Intent(intent);
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("private server detail"))
      .mockResolvedValueOnce(Response.json(result));
    await expect(detachTaskIntegrationSourceV2(reviewed, { fetcher })).rejects.toMatchObject({
      kind: "unknown",
      status: null
    });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(await detachTaskIntegrationSourceV2(reviewed, { fetcher })).toEqual(result);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1]![1]!.body).toBe(fetcher.mock.calls[0]![1]!.body);
    expect(reviewed).toEqual(intent);
  });

  it.each([400, 401, 403, 404, 409, 429])(
    "reports a known rejection of this attempt without consuming private response content (%s)",
    async (status) => {
      const response = Response.json({ error: "private provider response/token" }, { status });
      const read = vi.spyOn(response, "json");
      const fetcher = vi.fn<typeof fetch>(async () => response);
      const error = await detachTaskIntegrationSourceV2(intent, { fetcher }).catch(
        (value) => value
      );
      expect(error).toBeInstanceOf(TaskIntegrationSourceDetachError);
      expect(error).toMatchObject({ kind: "rejected", status });
      expect(error.message).not.toContain("private");
      expect(read).not.toHaveBeenCalled();
      expect(fetcher).toHaveBeenCalledOnce();
    }
  );

  it.each([
    ["1", 1],
    ["900", 900],
    ["901", undefined],
    ["0", undefined],
    ["-1", undefined],
    ["1.5", undefined],
    ["1e2", undefined],
    ["0x10", undefined],
    ["Fri, 09 Oct 2026 09:00:00 GMT", undefined],
    ["private token", undefined],
    [null, undefined]
  ])("bounds a numeric 429 retry hint (%s)", async (value, expected) => {
    const fetcher = vi.fn<typeof fetch>(
      async () =>
        new Response("private", {
          status: 429,
          headers: value === null ? {} : { "retry-after": String(value) }
        })
    );
    await expect(detachTaskIntegrationSourceV2(intent, { fetcher })).rejects.toMatchObject({
      kind: "rejected",
      status: 429,
      retryAfterSeconds: expected
    });
  });

  it("does not add retry hints to unrelated failures or settle a prior unknown on a later rejection", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("private"))
      .mockResolvedValueOnce(
        new Response("private", { status: 403, headers: { "retry-after": "5" } })
      );
    const first = await detachTaskIntegrationSourceV2(intent, { fetcher }).catch((value) => value);
    const second = await detachTaskIntegrationSourceV2(intent, { fetcher }).catch((value) => value);
    expect(first).toMatchObject({ kind: "unknown", status: null });
    expect(second).toMatchObject({ kind: "rejected", status: 403, retryAfterSeconds: undefined });
    expect(first.kind).toBe("unknown");
    expect(fetcher.mock.calls[1]![1]!.body).toBe(fetcher.mock.calls[0]![1]!.body);
  });

  it.each([201, 202, 204, 206, 302, 408, 500, 502, 503, 504])(
    "cannot acknowledge any non-final or unrecognized route status (%s)",
    async (status) => {
      const fetcher = vi.fn<typeof fetch>(async () =>
        status === 204 ? new Response(null, { status }) : Response.json(result, { status })
      );
      await expect(detachTaskIntegrationSourceV2(intent, { fetcher })).rejects.toMatchObject({
        kind: "unknown",
        status
      });
      expect(fetcher).toHaveBeenCalledOnce();
    }
  );

  it.each([
    () => Response.json({ ...result, taskId: otherId }),
    () => Response.json({ ...result, linkId: otherId }),
    () => Response.json({ ...result, detached: false }),
    () => Response.json({ ...result, token: "private" }),
    () => Response.json(null),
    () => new Response(null, { headers: { "content-type": "application/json" } }),
    () => new Response(JSON.stringify(result), { headers: { "content-type": "text/html" } }),
    () =>
      new Response("private malformed JSON", { headers: { "content-type": "application/json" } }),
    () =>
      new Response(new Uint8Array([0xc3, 0x28]), {
        headers: { "content-type": "application/json" }
      })
  ])("keeps a malformed or wrong-identity 200 acknowledgement unknown (%#)", async (reply) => {
    const fetcher = vi.fn<typeof fetch>(async () => reply());
    const error = await detachTaskIntegrationSourceV2(intent, { fetcher }).catch((value) => value);
    expect(error).toMatchObject({
      kind: "unknown",
      status: 200,
      message: "The unlink result could not be confirmed. Retry the same unlink to check it."
    });
    expect(error.message).not.toContain("private");
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("rejects a redirected acknowledgement even if a transport ignored redirect:error", async () => {
    const response = Response.json(result);
    Object.defineProperty(response, "redirected", { value: true });
    const fetcher = vi.fn<typeof fetch>(async () => response);
    await expect(detachTaskIntegrationSourceV2(intent, { fetcher })).rejects.toMatchObject({
      kind: "unknown",
      status: 200
    });
  });

  it("reads valid JSON across arbitrary stream boundaries within the byte limit", async () => {
    const bytes = new TextEncoder().encode(`\n${JSON.stringify(result)}\n`);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
        controller.close();
      }
    });
    const fetcher = vi.fn<typeof fetch>(
      async () =>
        new Response(stream, { headers: { "content-type": "Application/JSON; charset=utf-8" } })
    );
    expect(await detachTaskIntegrationSourceV2(intent, { fetcher })).toEqual(result);
  });

  it("counts response bytes across chunks and cancels oversized content without accepting it", async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(JSON.stringify(result)));
        controller.enqueue(new Uint8Array(2_000).fill(32));
      },
      cancel
    });
    const fetcher = vi.fn<typeof fetch>(
      async () => new Response(stream, { headers: { "content-type": "application/json" } })
    );
    await expect(detachTaskIntegrationSourceV2(intent, { fetcher })).rejects.toMatchObject({
      kind: "unknown",
      status: 200
    });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("accepts exactly the response-byte boundary but not one byte more", async () => {
    const json = JSON.stringify(result);
    const reply = (maximum: number) =>
      new Response(json.padEnd(maximum, " "), { headers: { "content-type": "application/json" } });
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply(2_048))
      .mockResolvedValueOnce(reply(2_049));
    expect(await detachTaskIntegrationSourceV2(intent, { fetcher })).toEqual(result);
    await expect(detachTaskIntegrationSourceV2(intent, { fetcher })).rejects.toMatchObject({
      kind: "unknown",
      status: 200
    });
  });

  it("bounds a stalled fetch even when the transport ignores abort, without automatic retry", async () => {
    vi.useFakeTimers();
    let resolve!: (response: Response) => void;
    const fetcher = vi.fn<typeof fetch>(
      () =>
        new Promise((done) => {
          resolve = done;
        })
    );
    const pending = detachTaskIntegrationSourceV2(intent, { fetcher }).catch((value) => value);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await pending).toMatchObject({ kind: "unknown", status: null });
    expect(fetcher.mock.calls[0]![1]!.signal!.aborted).toBe(true);
    resolve(Response.json(result));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("applies one deadline to headers and a stalled response body, then cancels the reader", async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(JSON.stringify(result).slice(0, 20)));
      },
      cancel
    });
    const fetcher = vi.fn<typeof fetch>(
      () =>
        new Promise((resolve) => {
          setTimeout(
            () =>
              resolve(new Response(stream, { headers: { "content-type": "application/json" } })),
            15_000
          );
        })
    );
    const pending = detachTaskIntegrationSourceV2(intent, { fetcher }).catch((value) => value);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(cancel).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await pending).toMatchObject({ kind: "unknown", status: 200 });
    expect(cancel).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
