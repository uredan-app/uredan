import { createHash, randomUUID } from "node:crypto";

import {
  createLinearConnectionRepository,
  createLinearObservationRepository,
  type LinearObservationResourceInput
} from "../../src";
import type { PostgresTestHarness } from "../../src/testing";
import { linearFixture as f } from "./linear-work";

export async function seedLinearAccount(
  harness: PostgresTestHarness,
  resources: LinearObservationResourceInput[],
  viewer: string = f.viewer,
  selectedTeamIds: readonly string[] = [f.team]
) {
  const candidate = { hash: createHash("sha256").update(viewer).digest("hex"), keyVersion: "v1" };
  const { connection } = await createLinearConnectionRepository(harness.database).confirmConnection(
    f.owner,
    {
      id: randomUUID(),
      provider: "linear",
      providerInstance: f.workspace,
      providerSubjectHash: candidate.hash,
      providerSubjectKeyVersion: "v1",
      providerSubjectCandidates: [candidate],
      providerAccountHash: candidate.hash,
      providerAccountKeyVersion: "v1",
      providerAccountCandidates: [candidate],
      accountLabel: viewer === f.viewer ? "Synthetic first account" : "Synthetic second account",
      grantedScopes: ["read"],
      secret: {
        ciphertext: "A".repeat(32),
        nonce: "B".repeat(16),
        authTag: "C".repeat(22),
        keyVersion: "v1"
      },
      accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
      refreshTokenExpiresAt: null
    }
  );
  await harness.queryRows(
    `insert into linear_connection_scopes (owner_id,connection_id,provider_subject_id,workspace_id,viewer_id,workspace_name,workspace_url_key,selected_scope) values ($1,$2,$3,$4,$5,'Synthetic workspace','synthetic',$6::jsonb)`,
    [
      f.owner,
      connection.id,
      connection.providerSubjectId,
      f.workspace,
      viewer,
      JSON.stringify({
        teams: selectedTeamIds.map((teamId) => ({
          teamId,
          projectIds: null,
          includeUnprojected: true
        }))
      })
    ]
  );
  const claim = await createLinearConnectionRepository(harness.database).claimConnectionDiscovery(
    f.owner,
    connection.id,
    { expectedGrantRevision: 1, leaseMilliseconds: 120_000 }
  );
  if (claim.kind !== "claimed") throw new Error("Synthetic claim missing.");
  const observed = await createLinearObservationRepository(harness.database).confirmSnapshot(
    f.owner,
    connection.id,
    {
      expectedProviderSubjectId: connection.providerSubjectId,
      expectedWorkspaceId: f.workspace,
      expectedViewerId: viewer,
      expectedGrantRevision: 1,
      expectedScopeVersion: 1,
      claimToken: claim.claim.claimToken,
      resources
    }
  );
  return { connection, resourceIds: observed.resourceIds };
}
