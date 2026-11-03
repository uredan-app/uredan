import { TaskConflictError } from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import { createAzureDevOpsCaptureService } from "./azure-devops-capture-service";
import type { AzureDevOpsIntegrationEnvironment } from "./azure-devops-integration-config";

const owner = "11111111-1111-4111-8111-111111111111";
const itemId = "22222222-2222-4222-8222-222222222222";
const taskId = "33333333-3333-4333-8333-333333333333";
const linkId = "44444444-4444-4444-8444-444444444444";
const idempotencyKey = "55555555-5555-4555-8555-555555555555";

function environment(
  changes: Partial<AzureDevOpsIntegrationEnvironment> = {}
): AzureDevOpsIntegrationEnvironment {
  return {
    NEXT_PUBLIC_APP_URL: "https://app.uredan.example",
    UREDAN_WORK_SOURCES_ENABLED: "true",
    UREDAN_AZURE_DEVOPS_ENABLED: "true",
    UREDAN_AZURE_DEVOPS_BOARDS_ENABLED: "true",
    UREDAN_AZURE_DEVOPS_REPOS_ENABLED: "true",
    AZURE_DEVOPS_ENTRA_CLIENT_ID: "99999999-9999-4999-8999-999999999999",
    AZURE_DEVOPS_ENTRA_CLIENT_SECRET: "entra-client-secret-value",
    UREDAN_WORK_SOURCES_CREDENTIAL_ACTIVE_KEY: "sha256-8OOLgw69ilBmFezR",
    UREDAN_WORK_SOURCES_CREDENTIAL_KEYS: JSON.stringify({
      "sha256-8OOLgw69ilBmFezR": Buffer.alloc(32, 11).toString("base64url")
    }),
    UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY: "sha256-ln6-NZYdlASzk1R7",
    UREDAN_WORK_SOURCES_IDENTITY_KEYS: JSON.stringify({
      "sha256-ln6-NZYdlASzk1R7": Buffer.alloc(32, 13).toString("base64url")
    }),
    ...changes
  };
}

function service(
  options: {
    environment?: AzureDevOpsIntegrationEnvironment;
    receipt?: null | { result: "created" | "already_linked" };
    create?: () => Promise<unknown>;
  } = {}
) {
  const result = { taskId, resourceId: itemId, linkId, result: "created" as const };
  const tasks = {
    getAzureDevOpsTaskCaptureReceipt: vi.fn(async () =>
      options.receipt ? { ...result, ...options.receipt } : null
    ),
    createFromAzureDevOpsWorkItem: vi.fn(options.create ?? (async () => result))
  };
  return {
    tasks,
    capture: createAzureDevOpsCaptureService({
      environment: options.environment ?? environment(),
      tasks: tasks as never,
      profiles: { get: vi.fn(async () => ({ timezone: "Europe/Zagreb" }) as never) },
      now: () => new Date("2026-11-03T22:30:00.000Z")
    }).capture
  };
}

const input = {
  provider: "azure_devops" as const,
  itemId,
  destination: { kind: "today" as const },
  idempotencyKey
};

describe("Azure DevOps capture service", () => {
  it("creates one linked task at the owner's local destination with the source title", async () => {
    const { tasks, capture } = service();
    await expect(capture(owner, input)).resolves.toEqual({
      provider: "azure_devops",
      itemId,
      taskId,
      linkId,
      result: "created",
      requestedDestination: { kind: "today" }
    });
    expect(tasks.createFromAzureDevOpsWorkItem).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({
        itemId,
        idempotencyKey,
        title: null,
        plannedDate: "2026-11-03",
        allowedItemKinds: ["work_item", "pull_request"],
        requestDigest: expect.stringMatching(/^[a-f0-9]{64}$/)
      })
    );
  });

  it("replays a committed receipt even after the provider gate turns off", async () => {
    const { tasks, capture } = service({
      environment: environment({ UREDAN_AZURE_DEVOPS_ENABLED: "false" }),
      receipt: { result: "already_linked" }
    });
    await expect(capture(owner, input)).resolves.toMatchObject({ result: "already_linked" });
    expect(tasks.createFromAzureDevOpsWorkItem).not.toHaveBeenCalled();
  });

  it("stops new capture at provider, cohort and direction gates", async () => {
    for (const changes of [
      { UREDAN_AZURE_DEVOPS_ENABLED: "false" },
      { UREDAN_AZURE_DEVOPS_ROLLOUT_OWNER_IDS: itemId },
      { UREDAN_AZURE_DEVOPS_BOARDS_ENABLED: "false", UREDAN_AZURE_DEVOPS_REPOS_ENABLED: "false" }
    ]) {
      const { tasks, capture } = service({ environment: environment(changes) });
      await expect(capture(owner, input)).rejects.toMatchObject({ code: "UNAVAILABLE" });
      expect(tasks.createFromAzureDevOpsWorkItem).not.toHaveBeenCalled();
    }
    const { tasks, capture } = service({
      environment: environment({ UREDAN_AZURE_DEVOPS_REPOS_ENABLED: "false" })
    });
    await capture(owner, input);
    expect(tasks.createFromAzureDevOpsWorkItem).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({ allowedItemKinds: ["work_item"] })
    );
  });

  it("maps a stale or changed source to a reload and rejects other providers", async () => {
    const { capture } = service({
      create: async () => {
        throw new TaskConflictError("raw detail");
      }
    });
    await expect(capture(owner, input)).rejects.toMatchObject({
      code: "CONFLICT",
      message: "Available work changed. Reload and try again."
    });
    await expect(
      capture(owner, { provider: "github", itemId, destination: { kind: "today" }, idempotencyKey })
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      capture(owner, { ...input, destination: { kind: "today" }, ownerId: owner })
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
});
