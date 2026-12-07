import { beforeEach, describe, expect, it, vi } from "vitest";

const webhookMocks = vi.hoisted(() => ({
  after: vi.fn(),
  githubInstallationIdentityHashes: vi.fn(),
  claimUrgentWebhookRefreshTarget: vi.fn(),
  recordWebhookDelivery: vi.fn(),
  signalDueWork: vi.fn(),
  refresh: vi.fn(),
  resolveWorkSourceConfig: vi.fn(),
  verifyGithubWebhookSignature: vi.fn(),
  workSourceIdentityHashes: vi.fn()
}));

vi.mock("next/server", () => ({ after: webhookMocks.after }));
vi.mock("@/lib/due-work-wakeup", () => ({ signalDueWork: webhookMocks.signalDueWork }));
vi.mock("@uredan/db", () => ({
  createWorkSourceRepository: () => ({
    claimUrgentWebhookRefreshTarget: webhookMocks.claimUrgentWebhookRefreshTarget,
    recordWebhookDelivery: webhookMocks.recordWebhookDelivery
  })
}));
vi.mock("@/lib/github-work-source-provider", () => ({
  verifyGithubWebhookSignature: webhookMocks.verifyGithubWebhookSignature
}));
vi.mock("@/lib/github-work-source-service", () => ({
  createGithubWorkSourceService: () => ({ refresh: webhookMocks.refresh }),
  githubInstallationIdentityHashes: webhookMocks.githubInstallationIdentityHashes
}));
vi.mock("@/lib/work-source-config", () => ({
  resolveWorkSourceConfig: webhookMocks.resolveWorkSourceConfig
}));
vi.mock("@/lib/work-source-secret-envelope", () => ({
  workSourceIdentityHashes: webhookMocks.workSourceIdentityHashes
}));

import { POST } from "./route";

const url = "https://app.uredan.example/api/integrations/github/webhook";
const identityCandidates = [
  { hash: "a".repeat(64), keyVersion: "active-v2" },
  { hash: "b".repeat(64), keyVersion: "old-v1" }
] as const;

function request(event: string, body: unknown): Request {
  return new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-github-delivery": "12345678-1234-4234-8234-123456789abc",
      "x-github-event": event,
      "x-hub-signature-256": `sha256=${"c".repeat(64)}`
    },
    body: JSON.stringify(body)
  });
}

describe("GitHub webhook identity-key rotation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    webhookMocks.resolveWorkSourceConfig.mockReturnValue({
      github: {
        mode: "live",
        appId: "123",
        webhookSecret: "webhook-secret-value"
      },
      secrets: { identityKeys: { activeKeyVersion: "active-v2", keys: new Map() } }
    });
    webhookMocks.verifyGithubWebhookSignature.mockReturnValue(true);
    webhookMocks.recordWebhookDelivery.mockResolvedValue({
      recorded: true,
      queued: false,
      urgentTargets: []
    });
    webhookMocks.githubInstallationIdentityHashes.mockReturnValue(identityCandidates);
    webhookMocks.workSourceIdentityHashes.mockReturnValue(identityCandidates);
    webhookMocks.claimUrgentWebhookRefreshTarget.mockResolvedValue(true);
    webhookMocks.refresh.mockResolvedValue(undefined);
  });

  it("routes installation hints through every retained-key hash", async () => {
    const response = await POST(
      request("installation", {
        action: "suspend",
        installation: { id: 155335442, app_id: 123 }
      })
    );

    expect(response.status).toBe(202);
    expect(webhookMocks.recordWebhookDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        urgent: true,
        target: {
          kind: "installation",
          installationId: "155335442",
          installationHashes: [identityCandidates[0].hash, identityCandidates[1].hash]
        }
      })
    );
  });

  it("routes authorization revocation through every retained subject identity", async () => {
    const response = await POST(
      request("github_app_authorization", {
        action: "revoked",
        hook: { app_id: 123 },
        sender: { id: 987654 }
      })
    );

    expect(response.status).toBe(202);
    expect(webhookMocks.recordWebhookDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        urgent: true,
        target: { kind: "authorization", subjectHashes: identityCandidates }
      })
    );
  });

  it("accepts discussion deliveries as content-free refresh hints", async () => {
    webhookMocks.recordWebhookDelivery.mockResolvedValue({
      recorded: true,
      queued: true,
      urgentTargets: []
    });
    const response = await POST(
      request("discussion", {
        action: "created",
        installation: { id: 155335442, app_id: 123 }
      })
    );

    expect(response.status).toBe(202);
    expect(webhookMocks.recordWebhookDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        urgent: false,
        target: {
          kind: "installation",
          installationId: "155335442",
          installationHashes: [identityCandidates[0].hash, identityCandidates[1].hash]
        }
      })
    );
    expect(webhookMocks.refresh).not.toHaveBeenCalled();
    expect(webhookMocks.signalDueWork).not.toHaveBeenCalled();
    const scheduled = webhookMocks.after.mock.calls[0]?.[0] as (() => Promise<void>) | undefined;
    await scheduled?.();
    expect(webhookMocks.signalDueWork).toHaveBeenCalledExactlyOnceWith(
      "sync-github-work-sources",
      expect.any(Date)
    );
  });

  it("acknowledges duplicates and returns a retryable error for failed persistence", async () => {
    const event = () => request("issues", { action: "opened", installation: { id: 155335442 } });
    webhookMocks.recordWebhookDelivery.mockResolvedValueOnce({
      recorded: false,
      queued: false,
      urgentTargets: []
    });
    expect((await POST(event())).status).toBe(204);
    webhookMocks.recordWebhookDelivery.mockRejectedValueOnce(new Error("storage unavailable"));
    expect((await POST(event())).status).toBe(503);
    expect(webhookMocks.after).not.toHaveBeenCalled();
  });

  it("skips wakeups for coalesced hints and rejects unverified input before persistence", async () => {
    const event = () => request("issues", { action: "opened", installation: { id: 155335442 } });
    expect((await POST(event())).status).toBe(202);
    webhookMocks.verifyGithubWebhookSignature.mockReturnValueOnce(false);
    expect((await POST(event())).status).toBe(401);
    expect(webhookMocks.recordWebhookDelivery).toHaveBeenCalledOnce();
    expect(webhookMocks.after).not.toHaveBeenCalled();
  });

  it("runs one owner's refreshes sequentially while different owners may proceed", async () => {
    const firstOwnerId = "91000000-0000-4000-8000-000000000001";
    const otherOwnerId = "91000000-0000-4000-8000-000000000002";
    const firstConnectionId = "92000000-0000-4000-8000-000000000001";
    const secondConnectionId = "92000000-0000-4000-8000-000000000002";
    const otherConnectionId = "92000000-0000-4000-8000-000000000003";
    webhookMocks.recordWebhookDelivery.mockResolvedValue({
      recorded: true,
      queued: true,
      urgentTargets: [
        { ownerId: firstOwnerId, connectionId: firstConnectionId },
        { ownerId: otherOwnerId, connectionId: otherConnectionId },
        { ownerId: firstOwnerId, connectionId: secondConnectionId }
      ]
    });
    let releaseFirstOwner: (() => void) | undefined;
    const firstOwnerGate = new Promise<void>((resolve) => {
      releaseFirstOwner = resolve;
    });
    webhookMocks.refresh.mockImplementation(async (ownerId: string, connectionId: string) => {
      if (ownerId === firstOwnerId && connectionId === firstConnectionId) {
        await firstOwnerGate;
        throw new Error("first connection failed");
      }
    });

    const response = await POST(
      request("installation", {
        action: "suspend",
        installation: { id: 155335442, app_id: 123 }
      })
    );
    expect(response.status).toBe(202);
    const scheduled = webhookMocks.after.mock.calls[1]?.[0] as (() => Promise<void>) | undefined;
    if (!scheduled) throw new Error("The webhook refresh callback was not scheduled.");
    const completion = scheduled();
    await vi.waitFor(() => expect(webhookMocks.refresh).toHaveBeenCalledTimes(2));
    expect(webhookMocks.refresh).toHaveBeenNthCalledWith(1, firstOwnerId, firstConnectionId, {
      background: true,
      claimed: true
    });
    expect(webhookMocks.refresh).toHaveBeenNthCalledWith(2, otherOwnerId, otherConnectionId, {
      background: true,
      claimed: true
    });
    expect(webhookMocks.refresh).not.toHaveBeenCalledWith(
      firstOwnerId,
      secondConnectionId,
      expect.anything()
    );

    releaseFirstOwner?.();
    await completion;
    expect(webhookMocks.refresh).toHaveBeenNthCalledWith(3, firstOwnerId, secondConnectionId, {
      background: true,
      claimed: true
    });
  });
});
