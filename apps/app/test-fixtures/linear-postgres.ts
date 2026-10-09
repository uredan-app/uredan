import { createHash, randomUUID } from "node:crypto";

import { linearWorkResourceV1Schema } from "@uredan/application";
import { createLinearConnectionRepository, createLinearObservationRepository } from "@uredan/db";
import type { PostgresTestHarness } from "@uredan/db/testing";

import { linearObservationFixture as f } from "./linear-observations";

export async function seedLinearPostgresAccount(harness: PostgresTestHarness) {
  const candidate = {
    hash: createHash("sha256").update(f.viewerId).digest("hex"),
    keyVersion: "v1"
  };
  const { connection } = await createLinearConnectionRepository().confirmConnection(f.ownerId, {
    id: randomUUID(),
    provider: "linear",
    providerInstance: f.workspaceId,
    providerSubjectHash: candidate.hash,
    providerSubjectKeyVersion: "v1",
    providerSubjectCandidates: [candidate],
    providerAccountHash: candidate.hash,
    providerAccountKeyVersion: "v1",
    providerAccountCandidates: [candidate],
    accountLabel: "Synthetic account",
    grantedScopes: ["read"],
    secret: {
      ciphertext: "A".repeat(32),
      nonce: "B".repeat(16),
      authTag: "C".repeat(22),
      keyVersion: "v1"
    },
    accessTokenExpiresAt: new Date(Date.now() + 3600_000),
    refreshTokenExpiresAt: null
  });
  await harness.queryRows(
    `insert into linear_connection_scopes (owner_id,connection_id,provider_subject_id,workspace_id,viewer_id,workspace_name,workspace_url_key,selected_scope) values ($1,$2,$3,$4,$5,'Synthetic workspace','synthetic',$6::jsonb)`,
    [
      f.ownerId,
      connection.id,
      connection.providerSubjectId,
      f.workspaceId,
      f.viewerId,
      JSON.stringify({ teams: [{ teamId: f.teamId, projectIds: null, includeUnprojected: true }] })
    ]
  );
  const claim = await createLinearConnectionRepository().claimConnectionDiscovery(
    f.ownerId,
    connection.id,
    { expectedGrantRevision: 1, leaseMilliseconds: 120_000 }
  );
  if (claim.kind !== "claimed") throw new Error();
  const now = new Date(Date.now() - 60_000).toISOString();
  const base = {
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
    providerUpdatedAt: now,
    lastConfirmedAt: now
  };
  const observed = await createLinearObservationRepository().confirmSnapshot(
    f.ownerId,
    connection.id,
    {
      expectedProviderSubjectId: connection.providerSubjectId,
      expectedWorkspaceId: f.workspaceId,
      expectedViewerId: f.viewerId,
      expectedGrantRevision: 1,
      expectedScopeVersion: 1,
      claimToken: claim.claim.claimToken,
      resources: [
        linearWorkResourceV1Schema.parse({
          ...base,
          identity: {
            provider: "linear",
            providerInstanceId: f.workspaceId,
            resourceType: "issue",
            immutableResourceId: f.issueId
          }
        }),
        linearWorkResourceV1Schema.parse({
          ...base,
          title: "Synthetic project",
          identifier: null,
          estimate: null,
          providerState: { id: f.stateId, name: "Planned", type: "planned" },
          externalUrl: "https://linear.app/synthetic/project/synthetic-project/overview",
          targetDate: { kind: "timeframe", label: "Q4 2026", precision: "quarter" },
          identity: {
            provider: "linear",
            providerInstanceId: f.workspaceId,
            resourceType: "project",
            immutableResourceId: f.projectId
          }
        })
      ]
    }
  );
  return { connection, resourceIds: observed.resourceIds };
}
