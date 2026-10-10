// @vitest-environment happy-dom
import {
  issueReviewPrepareV2InputSchema,
  issueReviewPrepareV2OutputSchema
} from "@uredan/application";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  linearPreparedReviewV2 as linearPreparedReview,
  reviewIds as f
} from "../../test-fixtures/linear-issue-review";
import {
  enableLinearIssuePermission,
  linearIssueReviewInput,
  linearIssueReviewOutputV2ClientSchema as linearIssueReviewOutputClientSchema,
  prepareLinearIssueReviewV2 as prepareLinearIssueReview
} from "./linear-issue-review-v2-client";

import { linearIssueReviewInputClientSchema } from "./linear-issue-review-client";

vi.mock("server-only", () => ({}));
const value = {
  connectionId: f.account,
  teamId: f.team,
  projectId: null,
  title: "  Deliberate title  ",
  description: "Reviewed\r\nexport\rtext"
};
const input = () => linearIssueReviewInput(f.task, 1, value);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Linear issue review v2 browser contract", () => {
  it("matches the shared application input normalization and complete prepared output", () => {
    expect(input()).toEqual(
      issueReviewPrepareV2InputSchema.parse({
        provider: "linear",
        taskId: f.task,
        taskVersion: 1,
        connectionId: value.connectionId,
        teamId: value.teamId,
        projectId: value.projectId,
        fields: { title: value.title, description: value.description }
      })
    );
    const prepared = linearPreparedReview(input());
    expect(linearIssueReviewOutputClientSchema.parse(prepared)).toEqual(
      issueReviewPrepareV2OutputSchema.parse(prepared)
    );
  });
  it.each([
    { taskVersion: -1 },
    { ownerId: f.account },
    { teamId: "untrusted" },
    { fields: { title: " ", description: "" } },
    { fields: { title: "Reviewed", description: "x".repeat(4001) } }
  ])("rejects invalid or extra input on both adapters (%#)", (changes) => {
    const candidate = { ...input(), ...changes };
    expect(linearIssueReviewInputClientSchema.safeParse(candidate).success).toBe(false);
    expect(issueReviewPrepareV2InputSchema.safeParse(candidate).success).toBe(false);
  });
  it("sends only reviewed fields to the exact task preparation route", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json(linearPreparedReview(input())));
    vi.stubGlobal("fetch", fetcher);
    const signal = new AbortController().signal;
    const review = await prepareLinearIssueReview(input(), signal);
    expect(review.publicationAuthorized).toBe(false);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      `/api/task-system/tasks/${f.task}/external-issue-review-v2`,
      expect.objectContaining({
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        signal,
        body: JSON.stringify(input())
      })
    );
    expect(input().fields).toEqual({
      title: "Deliberate title",
      description: "Reviewed\nexport\ntext"
    });
  });
  it.each([
    { taskVersion: 2 },
    { connectionId: f.viewer },
    { project: { id: f.project, name: "Wrong project" } },
    { fields: { title: "Wrong title", description: "Reviewed\nexport\ntext" } }
  ])("rejects a response for different reviewed content or destination (%#)", async (changes) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ ...linearPreparedReview(input()), ...changes }))
    );
    await expect(prepareLinearIssueReview(input())).rejects.toThrow("The issue review changed");
  });
  it.each([
    { publicationAuthorized: true },
    { destination: { ...linearPreparedReview().destination, liveVerified: true } },
    { taskBacklink: `https://app.uredan.example/planner?task=${f.task}&secret=bad` },
    { taskBacklink: `https://private@example.test/planner?task=${f.task}` },
    { exportedDescription: "Private unreviewed content" },
    { reviewHandle: "short" },
    { unexpected: "data" }
  ])("keeps the client and shared output fail-closed (%#)", (changes) => {
    const candidate = { ...linearPreparedReview(input()), ...changes };
    expect(linearIssueReviewOutputClientSchema.safeParse(candidate).success).toBe(false);
    expect(issueReviewPrepareV2OutputSchema.safeParse(candidate).success).toBe(false);
  });
  it("does not read raw error bodies or recover by creating an issue", async () => {
    const fetcher = vi.fn(async () => new Response("untrusted secret", { status: 503 }));
    vi.stubGlobal("fetch", fetcher);
    await expect(prepareLinearIssueReview(input())).rejects.toThrow(
      "Your edited fields are preserved"
    );
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("hands off incremental consent through an exact POST with no task content", () => {
    let submitted: HTMLFormElement | null = null;
    vi.spyOn(HTMLFormElement.prototype, "requestSubmit").mockImplementation(function (
      this: HTMLFormElement
    ) {
      submitted = this;
    });
    enableLinearIssuePermission(f.account.toUpperCase());
    expect(submitted).not.toBeNull();
    const form = submitted as unknown as HTMLFormElement;
    expect(form.method.toLowerCase()).toBe("post");
    expect(form.getAttribute("action")).toBe(
      `/api/integrations/linear/accounts/${f.account}/issue-permission`
    );
    expect(form.target).toBe("_blank");
    expect(form.rel).toBe("noopener noreferrer");
    expect([...new FormData(form).entries()]).toEqual([]);
    expect(form.isConnected).toBe(false);
    expect(() => enableLinearIssuePermission("wrong-account")).toThrow();
  });
});
