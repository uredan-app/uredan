import { taskIntegrationSourcesListV2OutputSchema } from "@uredan/application";
import { describe, expect, it, vi } from "vitest";
import {
  loadTaskIntegrationSourcesV2,
  taskIntegrationSourcesV2ClientSchema
} from "./task-integration-sources-client";

const taskId = "11111111-1111-4111-8111-111111111111";
const source = {
  kind: "linear",
  linkId: "22222222-2222-4222-8222-222222222222",
  resourceKind: "issue",
  title: "Review planner interactions",
  identifier: "SYN-42",
  workspaceName: "Synthetic workspace",
  accountLabels: ["owner@example.test"],
  externalHref: "https://linear.app/synthetic/issue/SYN-42/review-planner-interactions",
  connectionState: "connected",
  sourceState: "available",
  relationshipMode: "created_from",
  capturedAt: "2026-10-09T08:00:00.000Z",
  lastConfirmedAt: "2026-10-09T09:00:00.000Z",
  linkVersion: 1
};
const gmail = {
  kind: "gmail",
  linkId: "33333333-3333-4333-8333-333333333333",
  externalHref: null,
  accountLabel: "owner@example.test",
  connectionState: "disconnected",
  sourceState: "unavailable",
  draftThreadAvailable: false,
  capturedAt: source.capturedAt,
  lastConfirmedAt: source.lastConfirmedAt,
  linkVersion: 1
};
function serverAccepts(value: unknown): boolean {
  // An invalid URL can throw inside the existing server URL refinement. Either
  // outcome rejects the payload; the presentation boundary always fails closed.
  try {
    return taskIntegrationSourcesListV2OutputSchema.safeParse(value).success;
  } catch {
    return false;
  }
}

describe("retained task-source browser/MCP output parity", () => {
  it.each([
    { taskId, sources: [] },
    { taskId, sources: [source, gmail] },
    {
      taskId,
      sources: [
        {
          ...source,
          resourceKind: "project",
          identifier: null,
          externalHref: "https://linear.app/synthetic/project/planner-improvements/overview",
          relationshipMode: "attached"
        }
      ]
    },
    {
      taskId,
      sources: [{ ...source, sourceState: "unavailable", externalHref: null }]
    },
    {
      taskId,
      sources: [
        {
          ...source,
          connectionState: "disconnected",
          sourceState: "unavailable",
          externalHref: null,
          accountLabels: [],
          workspaceName: null
        }
      ]
    },
    { taskId, sources: [{ ...source, title: "Source\u0085name", identifier: null }] }
  ])("accepts the same retained projection as the public application schema (%#)", (payload) => {
    expect(serverAccepts(payload)).toBe(true);
    expect(taskIntegrationSourcesV2ClientSchema.parse(payload)).toEqual(
      taskIntegrationSourcesListV2OutputSchema.parse(payload)
    );
  });

  it.each([
    { token: "private" },
    { kind: "github" },
    { title: "x".repeat(501) },
    { title: "Source\u202ename" },
    { accountLabels: ["owner\u0000@example.test"] },
    { accountLabels: Array.from({ length: 26 }, () => "owner@example.test") },
    { resourceKind: "project" },
    { externalHref: "not a URL" },
    { externalHref: "https://linear.app.evil.test/synthetic/issue/SYN-42" },
    { externalHref: "http://linear.app/synthetic/issue/SYN-42" },
    { externalHref: "https://owner:secret@linear.app/synthetic/issue/SYN-42" },
    { externalHref: "https://linear.app/synthetic/issue/SYN-42?token=private" },
    { externalHref: "https://linear.app/synthetic/issue/SYN-42#private" },
    { externalHref: "https://linear.app/synthetic/project/planner-improvements" },
    { connectionState: "disconnected" },
    { externalHref: null },
    { sourceState: "unavailable" },
    { linkVersion: 0 },
    { linkVersion: 2147483648 },
    { capturedAt: "2026-10-09" }
  ])("rejects invalid or private retained fields at both boundaries (%#)", (changes) => {
    const payload = { taskId, sources: [{ ...source, ...changes }] };
    expect(serverAccepts(payload)).toBe(false);
    expect(taskIntegrationSourcesV2ClientSchema.safeParse(payload).success).toBe(false);
  });

  it.each([
    { taskId: "not-an-id", sources: [] },
    { taskId, sources: [], ownerId: taskId },
    { taskId, sources: [{ ...gmail, token: "private" }] },
    { taskId, sources: Array.from({ length: 101 }, () => source) }
  ])("keeps the envelope and legacy Gmail projection strict (%#)", (payload) => {
    expect(serverAccepts(payload)).toBe(false);
    expect(taskIntegrationSourcesV2ClientSchema.safeParse(payload).success).toBe(false);
  });
});

describe("exact-task source reads", () => {
  it("performs only one uncached exact-task GET with cancellation", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ taskId, sources: [source] }));
    const signal = new AbortController().signal;
    expect(await loadTaskIntegrationSourcesV2(taskId, { fetcher, signal })).toEqual({
      taskId,
      sources: [source]
    });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      `/api/task-system/tasks/${taskId}/external-source/v2`,
      { method: "GET", cache: "no-store", headers: { accept: "application/json" }, signal }
    );
  });

  it.each([
    () => new Response("private server detail", { status: 503 }),
    () => new Response("private malformed payload", { status: 200 }),
    () => Response.json({ taskId: gmail.linkId, sources: [source] }),
    () => Response.json({ taskId, sources: [{ ...source, token: "private" }] })
  ])("bounds response failures without disclosing source or server details (%#)", async (reply) => {
    const fetcher = vi.fn<typeof fetch>(async () => reply());
    await expect(loadTaskIntegrationSourcesV2(taskId, { fetcher })).rejects.toThrow(
      "Task sources could not be loaded. Try again."
    );
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("rejects an invalid task before network access", async () => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(loadTaskIntegrationSourcesV2("invalid", { fetcher })).rejects.toThrow(
      "Choose a valid task to view sources."
    );
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("preserves cancellation so the owner-scoped reader can discard it", async () => {
    const controller = new AbortController();
    const cancellation = new DOMException("Aborted", "AbortError");
    const fetcher = vi.fn<typeof fetch>(async () => {
      controller.abort();
      throw cancellation;
    });
    await expect(
      loadTaskIntegrationSourcesV2(taskId, { fetcher, signal: controller.signal })
    ).rejects.toBe(cancellation);
  });
});
