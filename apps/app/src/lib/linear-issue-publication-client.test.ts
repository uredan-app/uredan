import { afterEach, describe, expect, it, vi } from "vitest";
import {
  externalIssueOperationV1OutputSchema,
  externalIssuePendingReadV1OutputSchema
} from "@uredan/application";
import {
  linearIssueOperationClientSchema,
  linearIssuePendingClientSchema,
  linearIssuePublicationClient
} from "./linear-issue-publication-client";
const id = "11111111-1111-4111-8111-111111111111",
  other = "22222222-2222-4222-8222-222222222222";
const operation = {
  provider: "linear",
  taskId: id,
  operationId: other,
  status: "checking_creation",
  issue: null,
  linkedSourceId: null,
  recordedAt: "2026-10-10T00:00:00Z"
};
afterEach(() => vi.unstubAllGlobals());
describe("Linear receipt presentation client", () => {
  it.each([operation, { ...operation, status: "not_created" }])(
    "mirrors the versioned minimal result",
    (value) => {
      expect(linearIssueOperationClientSchema.parse(value)).toEqual(
        externalIssueOperationV1OutputSchema.parse(value)
      );
      expect(
        linearIssuePendingClientSchema.parse({ provider: "linear", taskId: id, operation: value })
      ).toEqual(
        externalIssuePendingReadV1OutputSchema.parse({
          provider: "linear",
          taskId: id,
          operation: value
        })
      );
    }
  );
  it("reads no-store task pending state without submitting local task fields", async () => {
    const signal = new AbortController().signal;
    const fetcher = vi.fn(async () => Response.json({ provider: "linear", taskId: id, operation }));
    vi.stubGlobal("fetch", fetcher);
    expect(await linearIssuePublicationClient.pending(id, signal)).toEqual(operation);
    expect(fetcher).toHaveBeenCalledWith(`/api/task-system/tasks/${id}/external-issues/pending`, {
      cache: "no-store",
      signal
    });
  });
  it("recovers only the exact stored operation with an empty body", async () => {
    const signal = new AbortController().signal;
    const fetcher = vi.fn(async () => Response.json(operation));
    vi.stubGlobal("fetch", fetcher);
    expect(await linearIssuePublicationClient.recover(id, other, signal)).toEqual(operation);
    expect(fetcher).toHaveBeenCalledWith(
      `/api/task-system/tasks/${id}/external-issues/operations/${other}/recover`,
      {
        method: "POST",
        cache: "no-store",
        signal,
        headers: { "content-type": "application/json" },
        body: "{}"
      }
    );
  });
  it.each([
    { ...operation, taskId: other },
    { ...operation, operationId: id },
    { ...operation, token: "private" }
  ])("rejects substituted or expanded exact results", async (value) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(value))
    );
    await expect(
      linearIssuePublicationClient.read(id, other, new AbortController().signal)
    ).rejects.toThrow();
  });
  it("rejects a pending wrapper for another task", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ provider: "linear", taskId: other, operation: null }))
    );
    await expect(
      linearIssuePublicationClient.pending(id, new AbortController().signal)
    ).rejects.toThrow();
  });
});
