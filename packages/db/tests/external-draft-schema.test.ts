import { readFileSync } from "node:fs";

import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import { EXTERNAL_DRAFT_COMMAND_CIPHERTEXT_MAX_CHARACTERS } from "../src";
import { externalDraftCommands, externalDraftReceipts } from "../src/schema";

describe("external draft persistence schema", () => {
  it("keeps replay commands encrypted and exact-owner/account/task bound", () => {
    expect(Object.keys(externalDraftCommands)).toEqual(
      expect.arrayContaining([
        "ownerId",
        "idempotencyKey",
        "provider",
        "providerSubjectId",
        "connectionId",
        "connectionGrantRevision",
        "taskId",
        "taskVersion",
        "previewRevision",
        "previewDigest",
        "contentDigest",
        "requestDigest",
        "state",
        "commandCiphertext",
        "commandNonce",
        "commandAuthTag",
        "commandKeyVersion",
        "payloadExpiresAt",
        "dispatchStartedAt"
      ])
    );
    expect(Object.keys(externalDraftCommands)).not.toEqual(
      expect.arrayContaining([
        "to",
        "cc",
        "bcc",
        "subject",
        "body",
        "mime",
        "accessToken",
        "refreshToken",
        "providerException"
      ])
    );

    const config = getTableConfig(externalDraftCommands);
    expect(config.primaryKeys[0]?.name).toBe("external_draft_commands_pk");
    expect(config.foreignKeys.map(({ onDelete }) => onDelete)).toEqual(["cascade", "restrict"]);
    expect(config.indexes.map(({ config: index }) => index.name)).toEqual(
      expect.arrayContaining([
        "external_draft_commands_owner_task_idx",
        "external_draft_commands_payload_expiry_idx"
      ])
    );
    expect(config.checks.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "external_draft_commands_provider_valid",
        "external_draft_commands_versions_valid",
        "external_draft_commands_digests_valid",
        "external_draft_commands_state_valid",
        "external_draft_commands_dispatch_valid",
        "external_draft_commands_envelope_valid",
        "external_draft_commands_timestamps_valid"
      ])
    );
    expect(EXTERNAL_DRAFT_COMMAND_CIPHERTEXT_MAX_CHARACTERS).toBe(Math.ceil((1_048_576 * 4) / 3));
  });

  it("keeps durable receipts content-free after encrypted command cleanup", () => {
    expect(Object.keys(externalDraftReceipts)).toEqual(
      expect.arrayContaining([
        "ownerId",
        "idempotencyKey",
        "provider",
        "providerSubjectId",
        "connectionId",
        "connectionGrantRevision",
        "taskId",
        "taskVersion",
        "previewRevision",
        "previewDigest",
        "contentDigest",
        "requestDigest",
        "status",
        "providerDraftId",
        "providerDraftUrl",
        "recordedAt"
      ])
    );
    expect(Object.keys(externalDraftReceipts)).not.toEqual(
      expect.arrayContaining([
        "to",
        "cc",
        "bcc",
        "subject",
        "body",
        "mime",
        "accountLabel",
        "providerException"
      ])
    );

    const config = getTableConfig(externalDraftReceipts);
    expect(config.primaryKeys[0]?.name).toBe("external_draft_receipts_pk");
    expect(config.foreignKeys.map(({ onDelete }) => onDelete)).toEqual(["cascade"]);
    expect(config.checks.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "external_draft_receipts_provider_valid",
        "external_draft_receipts_versions_valid",
        "external_draft_receipts_digests_valid",
        "external_draft_receipts_result_valid",
        "external_draft_receipts_timestamps_valid"
      ])
    );
  });

  it("uses one expand-only migration without altering deployed tables", () => {
    const migration = readFileSync(
      new URL("../migrations/0043_remarkable_scarecrow.sql", import.meta.url),
      "utf8"
    );
    expect(migration).toContain('CREATE TABLE "external_draft_commands"');
    expect(migration).toContain('CREATE TABLE "external_draft_receipts"');
    expect(migration).toContain('CONSTRAINT "external_draft_commands_connection_subject_fk"');
    expect(migration).toContain('command_ciphertext") between 16 and 1398102');
    expect(migration).not.toMatch(/\b(?:DROP|TRUNCATE|INSERT)\b/i);
    expect(migration).not.toMatch(/\bUPDATE\s+(?!no\s+action)/i);
    expect(migration).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(migration).not.toContain('ALTER TABLE "tasks"');
    expect(migration).not.toContain('ALTER TABLE "integration_connections"');
  });
});
