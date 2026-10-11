import { randomUUID } from "node:crypto";
import { createLinearConnectionRepository } from "@uredan/db";
import type { PostgresTestHarness } from "@uredan/db/testing";
import { resolveLinearIntegrationConfig } from "../src/lib/linear-integration-config";
import {
  encryptLinearSecret,
  linearIdentityHashCandidates
} from "../src/lib/linear-secret-envelope";
import { linearObservationFixture as f, linearObservationWire } from "./linear-observations";

/** Real encrypted synthetic credential/repositories; no live provider authority. */
export async function seedLinearPublicationPostgresAccount(harness: PostgresTestHarness) {
  const keys = resolveLinearIntegrationConfig().secrets!;
  const id = randomUUID();
  const identity = linearObservationWire().identity;
  const expiresAt = new Date(Date.now() + 3_600_000);
  const grantedScopes = ["read", "issues:create"];
  const subject = linearIdentityHashCandidates("provider_subject", f.viewerId, keys.identityKeys);
  const account = linearIdentityHashCandidates("provider_account", f.viewerId, keys.identityKeys);
  const secret = encryptLinearSecret(
    JSON.stringify({
      accessToken: "synthetic-read-create-token",
      refreshToken: "synthetic-refresh-token",
      expiresAt: expiresAt.toISOString(),
      grantedScopes,
      identity
    }),
    { ownerId: f.ownerId, connectionId: id, purpose: "provider-token" },
    keys.credentialKeys
  );
  const { connection } = await createLinearConnectionRepository().confirmConnection(f.ownerId, {
    id,
    provider: "linear",
    providerInstance: f.workspaceId,
    providerSubjectHash: subject[0]!.hash,
    providerSubjectKeyVersion: subject[0]!.keyVersion,
    providerSubjectCandidates: subject,
    providerAccountHash: account[0]!.hash,
    providerAccountKeyVersion: account[0]!.keyVersion,
    providerAccountCandidates: account,
    accountLabel: "Synthetic publication account",
    grantedScopes,
    secret,
    accessTokenExpiresAt: expiresAt,
    refreshTokenExpiresAt: null
  });
  await harness.queryRows(
    `insert into linear_connection_scopes(owner_id,connection_id,provider_subject_id,workspace_id,viewer_id,workspace_name,workspace_url_key,selected_scope) values($1,$2,$3,$4,$5,'Synthetic workspace','synthetic',$6::jsonb)`,
    [
      f.ownerId,
      id,
      connection.providerSubjectId,
      f.workspaceId,
      f.viewerId,
      JSON.stringify({ teams: [{ teamId: f.teamId, projectIds: null, includeUnprojected: true }] })
    ]
  );
  return connection;
}
