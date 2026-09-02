import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import {
  gmailCaptureReceipts,
  gmailMessageSourceProjections,
  taskIntegrationSourceLinks
} from "../src/schema";

describe("Gmail capture persistence schema", () => {
  it("allows plural task sources while enforcing one active task per exact resource", () => {
    const config = getTableConfig(taskIntegrationSourceLinks);

    expect(Object.keys(taskIntegrationSourceLinks)).toEqual(
      expect.arrayContaining([
        "id",
        "ownerId",
        "taskId",
        "resourceId",
        "provider",
        "relationshipMode",
        "directionPolicyVersion",
        "state",
        "detachedAt",
        "detachedReason",
        "version"
      ])
    );
    expect(config.uniqueConstraints.map(({ name }) => name)).not.toEqual(
      expect.arrayContaining(["task_integration_source_links_owner_task_unique"])
    );
    expect(config.indexes.map(({ config: index }) => index.name)).toEqual(
      expect.arrayContaining([
        "task_integration_source_links_owner_active_resource_uq",
        "task_integration_source_links_owner_task_state_idx"
      ])
    );
    expect(
      config.indexes.find(
        ({ config: index }) =>
          index.name === "task_integration_source_links_owner_active_resource_uq"
      )?.config.unique
    ).toBe(true);
    expect(config.foreignKeys).toHaveLength(3);
    expect(config.foreignKeys.map((foreignKey) => foreignKey.reference().name)).toEqual(
      expect.arrayContaining(["task_integration_source_links_resource_provider_fk"])
    );
  });

  it("retains only the bounded Gmail source projection", () => {
    expect(Object.keys(gmailMessageSourceProjections)).toEqual(
      expect.arrayContaining([
        "ownerId",
        "resourceId",
        "provider",
        "connectionId",
        "providerSubjectId",
        "accountLabel",
        "messageId",
        "threadId",
        "subject",
        "replyTo",
        "rfcMessageId",
        "references",
        "externalUrl",
        "backlinkState",
        "capturedAt",
        "lastConfirmedAt",
        "version"
      ])
    );
    expect(Object.keys(gmailMessageSourceProjections)).not.toEqual(
      expect.arrayContaining([
        "body",
        "htmlBody",
        "textBody",
        "quotedHistory",
        "attachments",
        "rawMessage",
        "accessToken",
        "refreshToken",
        "fromAddress"
      ])
    );

    const config = getTableConfig(gmailMessageSourceProjections);
    expect(config.primaryKeys[0]?.name).toBe("gmail_message_source_projections_pk");
    expect(config.foreignKeys.map(({ onDelete }) => onDelete)).toEqual(
      expect.arrayContaining(["cascade", "set null"])
    );
    expect(config.checks.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "gmail_message_source_projections_provider_valid",
        "gmail_message_source_projections_identity_valid",
        "gmail_message_source_projections_metadata_valid",
        "gmail_message_source_projections_url_valid",
        "gmail_message_source_projections_backlink_valid"
      ])
    );
  });

  it("keeps capture replay receipts durable and content-free", () => {
    expect(Object.keys(gmailCaptureReceipts)).toEqual(
      expect.arrayContaining([
        "ownerId",
        "interactionId",
        "requestDigest",
        "connectionId",
        "providerSubjectId",
        "taskId",
        "resourceId",
        "linkId",
        "created",
        "createdAt"
      ])
    );
    expect(Object.keys(gmailCaptureReceipts)).not.toEqual(
      expect.arrayContaining([
        "subject",
        "replyTo",
        "rfcMessageId",
        "references",
        "externalUrl",
        "body",
        "accountLabel"
      ])
    );
    const config = getTableConfig(gmailCaptureReceipts);
    expect(config.primaryKeys[0]?.name).toBe("gmail_capture_receipts_pk");
    expect(config.checks.map(({ name }) => name)).toContain(
      "gmail_capture_receipts_request_digest_valid"
    );
  });

  it("ships the authority as one expand-only migration", () => {
    const migration = readFileSync(
      new URL("../migrations/0045_new_bucky.sql", import.meta.url),
      "utf8"
    );

    expect(migration).toContain('CREATE TABLE "task_integration_source_links"');
    expect(migration).toContain('CREATE TABLE "gmail_message_source_projections"');
    expect(migration).toContain('CREATE TABLE "gmail_capture_receipts"');
    expect(migration).toContain(
      'CREATE UNIQUE INDEX "task_integration_source_links_owner_active_resource_uq"'
    );
    expect(migration).not.toMatch(/^\s*(?:DROP|TRUNCATE|INSERT|UPDATE)\b/im);
    expect(migration).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(migration).not.toContain('ALTER TABLE "tasks"');
    expect(migration).not.toContain('ALTER TABLE "integration_source_resources"');
    expect(migration).not.toContain('ALTER TABLE "integration_connections"');
  });
});
import { readFileSync } from "node:fs";
