import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import {
  externalWorkItems,
  integrationProviderSubjects,
  taskExternalWorkLinks,
  workSourceConnections
} from "../src/schema";

describe("external-source identity compatibility schema", () => {
  it("owns provider subjects independently from mutable connections", () => {
    expect(Object.keys(integrationProviderSubjects)).toEqual(
      expect.arrayContaining([
        "id",
        "ownerId",
        "provider",
        "providerInstance",
        "providerSubjectHash",
        "providerSubjectKeyVersion",
        "createdAt",
        "updatedAt"
      ])
    );
    expect(Object.keys(integrationProviderSubjects)).not.toEqual(
      expect.arrayContaining(["email", "login", "displayName", "accessToken", "refreshToken"])
    );

    const config = getTableConfig(integrationProviderSubjects);
    expect(config.foreignKeys[0]?.onDelete).toBe("cascade");
    expect(config.uniqueConstraints.map((constraint) => constraint.name)).toEqual(
      expect.arrayContaining([
        "integration_provider_subjects_owner_id_unique",
        "integration_provider_subjects_identity_unique"
      ])
    );
    expect(config.checks.map((constraint) => constraint.name)).toEqual(
      expect.arrayContaining([
        "integration_provider_subjects_provider_valid",
        "integration_provider_subjects_instance_valid",
        "integration_provider_subjects_subject_hash_valid",
        "integration_provider_subjects_key_version_valid"
      ])
    );
  });

  it("keeps every field written by a previously deployed GitHub binary nullable", () => {
    for (const column of [
      workSourceConnections.providerInstance,
      workSourceConnections.providerSubjectId,
      externalWorkItems.providerInstance,
      externalWorkItems.resourceType,
      externalWorkItems.providerResourceId,
      taskExternalWorkLinks.providerInstance,
      taskExternalWorkLinks.resourceType,
      taskExternalWorkLinks.providerResourceId,
      taskExternalWorkLinks.sourceIdentityDigest,
      taskExternalWorkLinks.state,
      taskExternalWorkLinks.relationshipMode,
      taskExternalWorkLinks.directionPolicyVersion,
      taskExternalWorkLinks.detachedAt,
      taskExternalWorkLinks.detachedReason
    ]) {
      expect(column.notNull, column.name).toBe(false);
      expect(column.hasDefault, column.name).toBe(false);
    }
  });

  it("retains GitHub v1 singular-link ownership and deduplication constraints", () => {
    const config = getTableConfig(taskExternalWorkLinks);

    expect(taskExternalWorkLinks.itemId.notNull).toBe(true);
    expect(taskExternalWorkLinks.sourceIdentityDigest.getSQLType()).toBe("text");
    expect(taskExternalWorkLinks.sourceIdentityDigest.notNull).toBe(false);
    expect(taskExternalWorkLinks.sourceIdentityDigest.hasDefault).toBe(false);
    expect(config.uniqueConstraints.map((constraint) => constraint.name)).toEqual(
      expect.arrayContaining([
        "task_external_work_links_owner_id_unique",
        "task_external_work_links_owner_task_unique",
        "task_external_work_links_owner_item_unique"
      ])
    );
    expect(config.indexes.map((index) => index.config.name)).not.toEqual(
      expect.arrayContaining([
        "task_external_work_links_owner_active_item_unique",
        "task_external_work_links_owner_active_digest_unique",
        "task_external_work_links_owner_task_state_idx"
      ])
    );
  });
});
