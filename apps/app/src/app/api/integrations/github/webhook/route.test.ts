import { beforeEach, describe, expect, it, vi } from "vitest";

const webhookMocks = vi.hoisted(() => ({
  after: vi.fn(),
  githubInstallationIdentityHashes: vi.fn(),
  listRefreshTargetsByInstallationIdentity: vi.fn(),
  listRefreshTargetsByProviderSubjectHashes: vi.fn(),
  recordWebhookDelivery: vi.fn(),
  resolveWorkSourceConfig: vi.fn(),
  verifyGithubWebhookSignature: vi.fn(),
  workSourceIdentityHashes: vi.fn()
}));

vi.mock("next/server", () => ({ after: webhookMocks.after }));
vi.mock("@uredan/db", () => ({
  createWorkSourceRepository: () => ({
    listRefreshTargetsByInstallationIdentity: webhookMocks.listRefreshTargetsByInstallationIdentity,
    listRefreshTargetsByProviderSubjectHashes:
      webhookMocks.listRefreshTargetsByProviderSubjectHashes,
    recordWebhookDelivery: webhookMocks.recordWebhookDelivery
  })
}));
vi.mock("@/lib/github-work-source-provider", () => ({
  verifyGithubWebhookSignature: webhookMocks.verifyGithubWebhookSignature
}));
vi.mock("@/lib/github-work-source-service", () => ({
  createGithubWorkSourceService: () => ({ refresh: vi.fn() }),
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
    webhookMocks.recordWebhookDelivery.mockResolvedValue(true);
    webhookMocks.githubInstallationIdentityHashes.mockReturnValue(identityCandidates);
    webhookMocks.workSourceIdentityHashes.mockReturnValue(identityCandidates);
    webhookMocks.listRefreshTargetsByInstallationIdentity.mockResolvedValue([]);
    webhookMocks.listRefreshTargetsByProviderSubjectHashes.mockResolvedValue([]);
  });

  it("routes installation hints through every retained-key hash", async () => {
    const response = await POST(
      request("installation", {
        action: "suspend",
        installation: { id: 155335442, app_id: 123 }
      })
    );

    expect(response.status).toBe(202);
    expect(webhookMocks.listRefreshTargetsByInstallationIdentity).toHaveBeenCalledWith({
      installationId: "155335442",
      installationHashes: [identityCandidates[0].hash, identityCandidates[1].hash]
    });
    expect(webhookMocks.listRefreshTargetsByProviderSubjectHashes).not.toHaveBeenCalled();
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
    expect(webhookMocks.listRefreshTargetsByProviderSubjectHashes).toHaveBeenCalledWith(
      identityCandidates
    );
    expect(webhookMocks.listRefreshTargetsByInstallationIdentity).not.toHaveBeenCalled();
  });
});
