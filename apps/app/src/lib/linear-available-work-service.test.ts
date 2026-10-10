import {
  createIntegrationProviderRegistry,
  linearProviderManifestV1,
  linearAvailableListV3InputSchema,
  type LinearWorkResourceV1
} from "@uredan/application";
import type { LinearAvailableWorkRepository } from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import {
  linearObservationEnvironment,
  linearObservationFixture as f
} from "../../test-fixtures/linear-observations";
import { createLinearAvailableWorkService } from "./linear-available-work-service";

function fixture() {
  const environment = linearObservationEnvironment();
  const now = new Date("2026-10-09T03:00:00Z");
  const resource: LinearWorkResourceV1 = {
    identity: {
      provider: "linear",
      providerInstanceId: f.workspaceId,
      resourceType: "issue",
      immutableResourceId: f.issueId
    },
    title: "Synthetic issue",
    identifier: "SYN-1",
    workspace: { id: f.workspaceId, name: "Synthetic workspace" },
    teams: [{ id: f.teamId, key: "SYN", name: "Synthetic team" }],
    project: null,
    parentId: null,
    parentIdentifier: null,
    providerState: { id: f.stateId, name: "Triage", type: "triage" },
    relationships: ["author"],
    priority: 0,
    estimate: 5,
    dueDate: null,
    startDate: null,
    targetDate: null,
    externalUrl: "https://linear.app/synthetic/issue/SYN-1",
    archivedAt: null,
    providerUpdatedAt: now.toISOString(),
    lastConfirmedAt: now.toISOString()
  };
  const page: Awaited<ReturnType<LinearAvailableWorkRepository["list"]>> = {
    items: [
      {
        id: f.issueId,
        resource,
        accountLabels: ["Synthetic account"],
        relationships: ["author"],
        binding: {
          resourceId: f.issueId,
          connectionId: f.accountId,
          grantRevision: 1,
          scopeVersion: 1,
          observationVersion: 1
        }
      }
    ],
    snapshot: "a".repeat(64),
    captureExpiresAt: new Date(now.getTime() + 600_000),
    sourcesConfigured: true,
    nextPosition: { at: now.toISOString(), id: f.issueId },
    facets: {
      workspaces: [resource.workspace],
      accounts: [
        {
          connectionId: f.accountId,
          workspaceId: f.workspaceId,
          label: "Synthetic account",
          state: "healthy"
        }
      ],
      teams: [{ ...resource.teams[0]!, workspaceId: f.workspaceId }],
      projects: [],
      limited: { teams: false, projects: false }
    }
  };
  const list = vi
    .fn<LinearAvailableWorkRepository["list"]>()
    .mockImplementation(async () => structuredClone(page));
  const service = createLinearAvailableWorkService({
    environment,
    registry: createIntegrationProviderRegistry([linearProviderManifestV1]),
    now: () => now,
    repository: { list }
  });
  const input = linearAvailableListV3InputSchema.parse({ provider: "linear", pageSize: 25 });
  return { service, list, input, page, environment, now, resource };
}
describe("Linear Available work adapter", () => {
  it("returns only reviewed display fields and owner-bound capture authority", async () => {
    const fxt = fixture();
    const page = await fxt.service.list(f.ownerId, fxt.input);
    expect(page.provider).toBe("linear");
    if (page.provider !== "linear") throw new Error();
    expect(page.items[0]).toMatchObject({
      itemKind: "issue",
      estimatePoints: 5,
      providerState: { name: "Triage", type: "triage" },
      stale: false
    });
    expect(page.items[0]?.captureHandle).toBeTruthy();
    expect(fxt.list).toHaveBeenCalledWith(f.ownerId, fxt.input);
    const output = JSON.stringify(page);
    for (const excluded of [
      "immutableResourceId",
      '"parentId"',
      "providerSubjectId",
      "grantedScopes",
      "secret",
      "observationVersion",
      'estimate"'
    ])
      expect(output).not.toContain(excluded);
  });
  it("continues only the exact owner/query/snapshot and rejects malformed or mismatched cursors", async () => {
    const fxt = fixture();
    const first = await fxt.service.list(f.ownerId, fxt.input);
    await fxt.service.list(f.ownerId, { ...fxt.input, cursor: first.nextCursor! });
    expect(fxt.list).toHaveBeenLastCalledWith(f.ownerId, {
      ...fxt.input,
      position: fxt.page.nextPosition,
      expectedSnapshot: fxt.page.snapshot
    });
    for (const input of [
      { ...fxt.input, query: "changed", cursor: first.nextCursor! },
      { ...fxt.input, cursor: "forged" },
      { ...fxt.input, pageSize: 10, cursor: first.nextCursor! }
    ])
      await expect(fxt.service.list(f.ownerId, input)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fxt.list).toHaveBeenCalledTimes(2);
  });
  it("keeps stale rows readable with no active backlink or capture handle", async () => {
    const fxt = fixture();
    fxt.page.items[0]!.binding = null;
    const output = await fxt.service.list(f.ownerId, fxt.input);
    expect(output.items[0]).toMatchObject({ stale: true, externalUrl: null, captureHandle: null });
  });
  it("fails closed for an unregistered provider, disabled rollout or an excluded owner", async () => {
    const fxt = fixture();
    await expect(
      createLinearAvailableWorkService({
        environment: fxt.environment,
        registry: createIntegrationProviderRegistry([]),
        repository: { list: fxt.list }
      }).list(f.ownerId, fxt.input)
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });
    fxt.environment.UREDAN_LINEAR_ENABLED = "false";
    await expect(fxt.service.list(f.ownerId, fxt.input)).rejects.toMatchObject({
      code: "UNAVAILABLE"
    });
    fxt.environment.UREDAN_LINEAR_ENABLED = "true";
    await expect(fxt.service.list(f.viewerId, fxt.input)).rejects.toMatchObject({
      code: "UNAVAILABLE"
    });
    expect(fxt.list).not.toHaveBeenCalled();
  });
  it("uses the actual registered manifest only for the configured owner and read gate", async () => {
    const fxt = fixture();
    const service = createLinearAvailableWorkService({
      environment: { ...fxt.environment, VERCEL_ENV: "production" },
      now: () => fxt.now,
      repository: { list: fxt.list }
    });
    await expect(service.list(f.ownerId, fxt.input)).resolves.toMatchObject({
      provider: "linear",
      items: [expect.objectContaining({ itemKind: "issue" })]
    });
    expect(fxt.list).toHaveBeenCalledOnce();
    await expect(service.list(f.viewerId, fxt.input)).rejects.toMatchObject({
      code: "UNAVAILABLE"
    });
    await expect(
      createLinearAvailableWorkService({
        environment: { ...fxt.environment, UREDAN_LINEAR_ENABLED: "false" },
        repository: { list: fxt.list }
      }).list(f.ownerId, fxt.input)
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });
    expect(fxt.list).toHaveBeenCalledOnce();
  });
  it("rechecks rollout after the snapshot read", async () => {
    const fxt = fixture();
    fxt.list.mockImplementation(async () => {
      fxt.environment.UREDAN_LINEAR_ENABLED = "false";
      return fxt.page;
    });
    await expect(fxt.service.list(f.ownerId, fxt.input)).rejects.toMatchObject({
      code: "UNAVAILABLE"
    });
  });
});
