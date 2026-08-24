import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import {
  integrationConnections,
  integrationOAuthTransactions,
  workSourceConnections
} from "../src/schema";

describe("provider-neutral integration connection schema", () => {
  it("keeps encrypted grants separate from provider identity and presentation", () => {
    expect(Object.keys(integrationConnections)).toEqual(
      expect.arrayContaining([
        "id",
        "ownerId",
        "providerSubjectId",
        "providerAccountHash",
        "providerAccountKeyVersion",
        "grantRevision",
        "accountLabel",
        "grantedScopes",
        "secretCiphertext",
        "secretNonce",
        "secretAuthTag",
        "secretKeyVersion",
        "health",
        "state"
      ])
    );
    expect(Object.keys(integrationConnections)).not.toEqual(
      expect.arrayContaining([
        "accessToken",
        "refreshToken",
        "email",
        "tenantId",
        "objectId",
        "profileId"
      ])
    );

    const config = getTableConfig(integrationConnections);
    expect(config.foreignKeys.map(({ onDelete }) => onDelete)).toEqual(["cascade", "no action"]);
    expect(config.uniqueConstraints.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "integration_connections_owner_id_unique",
        "integration_connections_owner_id_subject_unique",
        "integration_connections_provider_subject_unique"
      ])
    );
    expect(config.checks.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "integration_connections_account_hash_valid",
        "integration_connections_key_versions_valid",
        "integration_connections_grant_revision_valid",
        "integration_connections_account_label_valid",
        "integration_connections_scopes_valid",
        "integration_connections_secret_valid",
        "integration_connections_health_valid",
        "integration_connections_state_valid",
        "integration_connections_status_reason_valid",
        "integration_connections_failure_count_valid"
      ])
    );
    expect(config.indexes.map(({ config: index }) => index.name)).toEqual(
      expect.arrayContaining([
        "integration_connections_owner_health_idx",
        "integration_connections_secret_key_rotation_idx",
        "integration_connections_retry_idx"
      ])
    );
  });

  it("binds durable OAuth state to one owner session and optional exact reconnect", () => {
    expect(Object.keys(integrationOAuthTransactions)).toEqual(
      expect.arrayContaining([
        "id",
        "ownerId",
        "provider",
        "stateHash",
        "sessionIdHash",
        "sessionIdKeyVersion",
        "mode",
        "authorizationIntent",
        "expectedConnectionId",
        "expectedProviderSubjectId",
        "expectedGrantRevision",
        "payloadCiphertext",
        "payloadNonce",
        "payloadAuthTag",
        "payloadKeyVersion",
        "expiresAt",
        "consumedAt",
        "outcome",
        "resultingConnectionId"
      ])
    );
    expect(Object.keys(integrationOAuthTransactions)).not.toEqual(
      expect.arrayContaining(["state", "sessionId", "nonce", "codeVerifier", "authorizationCode"])
    );

    const config = getTableConfig(integrationOAuthTransactions);
    expect(config.foreignKeys).toHaveLength(3);
    expect(config.foreignKeys.every(({ onDelete }) => onDelete === "cascade")).toBe(true);
    expect(config.uniqueConstraints.map(({ name }) => name)).toContain(
      "integration_oauth_transactions_state_hash_unique"
    );
    expect(config.checks.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "integration_oauth_transactions_provider_valid",
        "integration_oauth_transactions_state_hash_valid",
        "integration_oauth_transactions_session_hash_valid",
        "integration_oauth_transactions_session_key_version_valid",
        "integration_oauth_transactions_mode_valid",
        "integration_oauth_transactions_intent_valid",
        "integration_oauth_transactions_reconnect_valid",
        "integration_oauth_transactions_payload_valid",
        "integration_oauth_transactions_consumed_valid",
        "integration_oauth_transactions_result_valid",
        "integration_oauth_transactions_expiry_valid"
      ])
    );
  });

  it("does not widen the deployed GitHub v1 connection table", () => {
    const config = getTableConfig(workSourceConnections);
    expect(config.checks.map(({ name }) => name)).toContain(
      "work_source_connections_provider_valid"
    );
  });
});
