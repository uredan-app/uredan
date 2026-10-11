import { afterEach, describe, expect, it, vi } from "vitest";
import {
  externalIssueOperationV1OutputSchema,
  externalIssuePendingReadV1OutputSchema,
  externalIssuePublishV2InputSchema
} from "@uredan/application";
import {
  linearIssueOperationClientSchema,
  linearIssuePendingClientSchema,
  linearIssuePublicationClient,
  linearIssuePublishInput,
  LinearIssueRequestNotSentError
} from "./linear-issue-publication-client";
import { linearPreparedReviewV2 } from "../../test-fixtures/linear-issue-review";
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
  it("sends only the exact configured-default v2 review and explicit confirmation", async () => {
    const review = linearPreparedReviewV2();
    const input = linearIssuePublishInput(review, other);
    expect(externalIssuePublishV2InputSchema.parse(input)).toEqual(input);
    expect(review.destination.liveVerified).toBe(false);
    expect(review.publicationAuthorized).toBe(false);
    const receipt = { ...operation, taskId: review.taskId };
    const fetcher = vi.fn(async () => Response.json(receipt));
    vi.stubGlobal("fetch", fetcher);
    expect(await linearIssuePublicationClient.publish(input)).toEqual(receipt);
    const [url, options] = fetcher.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).toBe(`/api/task-system/tasks/${review.taskId}/external-issues-v2`);
    expect(options).toMatchObject({
      method: "POST",
      cache: "no-store",
      credentials: "same-origin"
    });
    expect(JSON.parse(String(options.body))).toEqual(input);
    expect(input.fields).toEqual(review.fields);
    expect(input.confirmation).toEqual({
      reviewDigest: review.reviewDigest,
      contentDigest: review.contentDigest,
      effect: review.effect
    });
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("recognizes only a strict correlated canonical no-dispatch error", async () => {
    const review = linearPreparedReviewV2(),
      input = linearIssuePublishInput(review, other);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          {
            error: "Changed",
            code: "task_conflict",
            publicationRequest: {
              version: 2,
              taskId: review.taskId,
              operationId: other,
              disposition: "not_dispatched"
            }
          },
          { status: 409 }
        )
      )
    );
    await expect(linearIssuePublicationClient.publish(input)).rejects.toBeInstanceOf(
      LinearIssueRequestNotSentError
    );
  });
  it.each([
    "missing proof",
    "wrong task",
    "wrong operation",
    "expanded proof",
    "wrong status",
    "5xx"
  ])("keeps %s ambiguous", async (kind) => {
    const review = linearPreparedReviewV2(),
      input = linearIssuePublishInput(review, other);
    const publicationRequest = {
      version: 2,
      taskId: kind === "wrong task" ? id : review.taskId,
      operationId: kind === "wrong operation" ? id : other,
      disposition: "not_dispatched",
      ...(kind === "expanded proof" ? { trusted: true } : {})
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          {
            error: "Changed",
            code: "task_conflict",
            ...(kind === "missing proof" ? {} : { publicationRequest })
          },
          { status: kind === "5xx" ? 503 : kind === "wrong status" ? 403 : 409 }
        )
      )
    );
    const error = await linearIssuePublicationClient.publish(input).then(
      () => null,
      (failure: unknown) => failure
    );
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(LinearIssueRequestNotSentError);
  });
  it.each(["wrong operation", "expanded result", "invalid JSON"])(
    "rejects %s after publish",
    async (kind) => {
      const review = linearPreparedReviewV2(),
        input = linearIssuePublishInput(review, other);
      const value = {
        ...operation,
        taskId: review.taskId,
        ...(kind === "wrong operation" ? { operationId: id } : {}),
        ...(kind === "expanded result" ? { token: "private" } : {})
      };
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          kind === "invalid JSON" ? new Response("invalid") : Response.json(value)
        )
      );
      await expect(linearIssuePublicationClient.publish(input)).rejects.toThrow();
    }
  );
  it("rejects expanded input before fetch", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const input = linearIssuePublishInput(linearPreparedReviewV2(), other);
    await expect(
      linearIssuePublicationClient.publish({ ...input, ownerId: id } as never)
    ).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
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
