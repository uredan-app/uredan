import type { GmailIntegrationService } from "./gmail-integration-service";
import { describe, expect, it, vi } from "vitest";

import { createGmailDraftProviderAdapter } from "./gmail-draft-provider";
import { GmailIntegrationServiceError } from "./gmail-integration-service";

const input = {
  ownerId: "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6",
  connectionId: "15d26bd6-cde8-4bb5-979a-9e0d71c84432",
  connectionGrantRevision: 3,
  taskId: "c9b0c54e-aaf0-46d8-8e44-c4b52395194a",
  taskVersion: 4,
  providerContext: { kind: "new_message" as const },
  fields: {
    to: ["recipient@example.com"],
    cc: [],
    bcc: [],
    subject: "Reviewed subject",
    body: "Reviewed body"
  },
  contentDigest: "a".repeat(64)
};

function gmail(grantRevision = 3): GmailIntegrationService {
  return {
    draftAccess: vi.fn(async () => ({
      accessToken: "access-token",
      connectionId: input.connectionId,
      grantRevision
    }))
  } as unknown as GmailIntegrationService;
}

describe("Gmail reviewed-draft provider adapter", () => {
  it("calls only drafts.create and returns a content-free acknowledgement", async () => {
    const fetchProvider = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      Response.json({ id: "provider-draft-id", message: { id: "message-id" } })
    );
    const result = await createGmailDraftProviderAdapter({
      gmail: gmail(),
      fetchProvider
    }).createDraft(input);

    expect(result).toEqual({
      kind: "provider_acknowledged",
      providerDraftId: "provider-draft-id",
      externalUrl: null
    });
    const [url, init] = fetchProvider.mock.calls[0]!;
    expect(url).toBe("https://gmail.googleapis.com/gmail/v1/users/me/drafts");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      message: { raw: expect.any(String) }
    });
    expect(String(init?.body)).not.toContain("send");
  });

  it("rejects a stale grant before provider dispatch", async () => {
    const fetchProvider = vi.fn();
    await expect(
      createGmailDraftProviderAdapter({ gmail: gmail(4), fetchProvider }).createDraft(input)
    ).resolves.toEqual({ kind: "rejected_before_creation" });
    expect(fetchProvider).not.toHaveBeenCalled();
  });

  it("surfaces permission recovery when pre-dispatch token refresh loses its grant", async () => {
    const fetchProvider = vi.fn();
    const service = {
      draftAccess: vi.fn(async () => {
        throw new GmailIntegrationServiceError(
          "permission_required",
          "Gmail authorization could not be completed."
        );
      })
    } as unknown as GmailIntegrationService;

    await expect(
      createGmailDraftProviderAdapter({ gmail: service, fetchProvider }).createDraft(input)
    ).resolves.toEqual({ kind: "permission_required" });
    expect(fetchProvider).not.toHaveBeenCalled();
  });

  it.each([400, 404])("retries only documented definite pre-create status %s", async (status) => {
    await expect(
      createGmailDraftProviderAdapter({
        gmail: gmail(),
        fetchProvider: async () => new Response(null, { status })
      }).createDraft(input)
    ).resolves.toEqual({ kind: "rejected_before_creation" });
  });

  it.each([401, 403])("surfaces provider permission recovery for status %s", async (status) => {
    await expect(
      createGmailDraftProviderAdapter({
        gmail: gmail(),
        fetchProvider: async () => new Response(null, { status })
      }).createDraft(input)
    ).resolves.toEqual({ kind: "permission_required" });
  });

  it.each([408, 425, 429, 503])("fences ambiguous provider status %s", async (status) => {
    await expect(
      createGmailDraftProviderAdapter({
        gmail: gmail(),
        fetchProvider: async () => new Response(null, { status })
      }).createDraft(input)
    ).resolves.toEqual({ kind: "creation_uncertain" });
  });

  it("fences a thrown transport outcome as uncertain", async () => {
    await expect(
      createGmailDraftProviderAdapter({
        gmail: gmail(),
        fetchProvider: async () => {
          throw new Error("timeout after dispatch");
        }
      }).createDraft(input)
    ).resolves.toEqual({ kind: "creation_uncertain" });
  });

  it("cancels a chunked provider response at the byte bound", async () => {
    let pullCount = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pullCount += 1;
        if (pullCount <= 10) {
          controller.enqueue(new Uint8Array(32 * 1_024));
          return;
        }
        controller.close();
      },
      cancel() {
        cancelled = true;
      }
    });

    await expect(
      createGmailDraftProviderAdapter({
        gmail: gmail(),
        fetchProvider: async () => new Response(body)
      }).createDraft(input)
    ).resolves.toEqual({ kind: "creation_uncertain" });
    expect(pullCount).toBeLessThanOrEqual(4);
    expect(cancelled).toBe(true);
  });
});
