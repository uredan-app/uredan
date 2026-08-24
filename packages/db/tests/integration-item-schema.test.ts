import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import {
  integrationItemCollections,
  integrationItemObservations,
  integrationSourceResources,
  taskExternalWorkLinks
} from "../src/schema";

describe("provider-neutral integration item schema", () => {
  it("persists zero-or-more replacement collections in an exact connection scope", () => {
    expect(Object.keys(integrationItemCollections)).toEqual(
      expect.arrayContaining([
        "id",
        "ownerId",
        "connectionId",
        "providerSubjectId",
        "provider",
        "providerInstance",
        "scopeResourceId",
        "scopeResourceType",
        "itemKind",
        "confirmedGrantRevision",
        "scopeObservationVersion",
        "parentObservationVersion",
        "rootObservationVersion",
        "setDigest",
        "generation",
        "lastConfirmedAt"
      ])
    );
    expect(Object.keys(integrationItemCollections)).not.toEqual(
      expect.arrayContaining(["title", "externalUrl", "rawPayload", "cursor", "secret"])
    );

    const config = getTableConfig(integrationItemCollections);
    expect(config.uniqueConstraints.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "integration_item_collections_owner_id_unique",
        "integration_item_collections_observation_fk_unique",
        "integration_item_collections_scope_unique"
      ])
    );
    expect(config.foreignKeys.map((foreignKey) => foreignKey.reference().name)).toEqual(
      expect.arrayContaining([
        "integration_item_collections_connection_subject_fk",
        "integration_item_collections_scope_identity_fk",
        "integration_item_collections_scope_observation_fk"
      ])
    );
    expect(config.checks.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "integration_item_collections_provider_valid",
        "integration_item_collections_instance_valid",
        "integration_item_collections_scope_valid",
        "integration_item_collections_grant_valid",
        "integration_item_collections_scope_versions_valid",
        "integration_item_collections_set_digest_valid",
        "integration_item_collections_version_valid"
      ])
    );
  });

  it("stores one complete bounded observation without creating a second identity authority", () => {
    expect(Object.keys(integrationItemObservations)).toEqual(
      expect.arrayContaining([
        "id",
        "ownerId",
        "collectionId",
        "connectionId",
        "provider",
        "providerInstance",
        "itemResourceId",
        "itemKind",
        "sourceNumber",
        "title",
        "providerTypeLabel",
        "providerStateLabel",
        "providerStateCategory",
        "lifecycleState",
        "relationship",
        "externalUrl",
        "revision",
        "projectionDigest",
        "providerCreatedAt",
        "providerUpdatedAt",
        "providerClosedAt",
        "lastConfirmedAt",
        "retentionExpiresAt",
        "stale",
        "availableForCapture",
        "collectionGeneration",
        "version"
      ])
    );
    expect(Object.keys(integrationItemObservations)).not.toEqual(
      expect.arrayContaining([
        "description",
        "notes",
        "comments",
        "reviewers",
        "email",
        "rawPayload",
        "providerToken"
      ])
    );

    const config = getTableConfig(integrationItemObservations);
    expect(config.uniqueConstraints.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "integration_item_observations_owner_id_unique",
        "integration_item_observations_owner_item_unique"
      ])
    );
    expect(config.foreignKeys.map((foreignKey) => foreignKey.reference().name)).toEqual(
      expect.arrayContaining([
        "integration_item_observations_collection_fk",
        "integration_item_observations_item_identity_fk"
      ])
    );
    expect(config.checks.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "integration_item_observations_provider_valid",
        "integration_item_observations_instance_valid",
        "integration_item_observations_display_valid",
        "integration_item_observations_relationship_valid",
        "integration_item_observations_state_valid",
        "integration_item_observations_capture_valid",
        "integration_item_observations_revision_valid",
        "integration_item_observations_digest_valid",
        "integration_item_observations_url_valid",
        "integration_item_observations_retention_valid",
        "integration_item_observations_version_valid"
      ])
    );
  });

  it("reuses the canonical source identity and leaves the live GitHub link authority singular", () => {
    const sourceConfig = getTableConfig(integrationSourceResources);
    expect(sourceConfig.uniqueConstraints.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "integration_source_resources_owner_id_provider_uq",
        "integration_source_resources_digest_unique"
      ])
    );

    const linkConfig = getTableConfig(taskExternalWorkLinks);
    expect(taskExternalWorkLinks.itemId.notNull).toBe(true);
    expect(linkConfig.checks.map(({ name }) => name)).toContain(
      "task_external_work_links_provider_valid"
    );
    expect(linkConfig.uniqueConstraints.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "task_external_work_links_owner_task_unique",
        "task_external_work_links_owner_item_unique"
      ])
    );
  });
});
