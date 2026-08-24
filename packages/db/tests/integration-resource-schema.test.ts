import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import {
  integrationResourceObservations,
  integrationSourceResources,
  taskExternalWorkLinks
} from "../src/schema";

describe("provider-neutral integration resource schema", () => {
  it("keeps canonical source identity content-free and digest-keyed", () => {
    expect(Object.keys(integrationSourceResources)).toEqual(
      expect.arrayContaining([
        "id",
        "ownerId",
        "provider",
        "providerInstance",
        "resourceType",
        "immutableResourceId",
        "sourceIdentityDigest",
        "lifecycleState",
        "lifecycleVersion",
        "tombstonedAt",
        "tombstoneReason"
      ])
    );
    expect(Object.keys(integrationSourceResources)).not.toEqual(
      expect.arrayContaining(["label", "title", "externalUrl", "cursor", "relationship"])
    );

    const config = getTableConfig(integrationSourceResources);
    expect(config.uniqueConstraints.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "integration_source_resources_owner_id_unique",
        "integration_source_resources_owner_id_provider_uq",
        "integration_source_resources_digest_unique"
      ])
    );
    expect(config.uniqueConstraints.map(({ name }) => name)).not.toEqual(
      expect.arrayContaining(["integration_source_resources_exact_identity_unique"])
    );
    expect(config.checks.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "integration_source_resources_provider_valid",
        "integration_source_resources_instance_valid",
        "integration_source_resources_type_valid",
        "integration_source_resources_immutable_id_valid",
        "integration_source_resources_digest_valid",
        "integration_source_resources_lifecycle_valid"
      ])
    );
  });

  it("binds resource observations to one owner, connection subject, and same-connection parent", () => {
    expect(Object.keys(integrationResourceObservations)).toEqual(
      expect.arrayContaining([
        "id",
        "ownerId",
        "connectionId",
        "providerSubjectId",
        "provider",
        "resourceId",
        "parentResourceId",
        "label",
        "selected",
        "providerAvailable",
        "confirmedGrantRevision",
        "health",
        "state",
        "version",
        "lastConfirmedAt"
      ])
    );
    expect(Object.keys(integrationResourceObservations)).not.toEqual(
      expect.arrayContaining(["providerInstance", "immutableResourceId", "secret", "cursor"])
    );

    const config = getTableConfig(integrationResourceObservations);
    expect(config.foreignKeys).toHaveLength(4);
    expect(config.foreignKeys.map((foreignKey) => foreignKey.reference().name)).toEqual(
      expect.arrayContaining([
        "integration_resource_observations_connection_subject_fk",
        "integration_resource_observations_resource_provider_fk",
        "integration_resource_observations_connection_parent_fk"
      ])
    );
    expect(
      config.foreignKeys.find((foreignKey) =>
        foreignKey.reference().name?.includes("connection_subject")
      )?.onDelete
    ).toBe("cascade");
    expect(config.uniqueConstraints.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "integration_resource_observations_owner_id_unique",
        "integration_resource_observations_owner_conn_resource_uq"
      ])
    );
    expect(
      config.uniqueConstraints
        .find(({ name }) => name === "integration_resource_observations_owner_conn_resource_uq")
        ?.columns.map(({ name }) => name)
    ).toEqual(["owner_id", "connection_id", "provider", "resource_id"]);
    expect(config.checks.map(({ name }) => name)).toContain(
      "integration_resource_observations_provider_valid"
    );
  });

  it("leaves the deployed GitHub link authority unchanged", () => {
    const config = getTableConfig(taskExternalWorkLinks);
    expect(config.checks.map(({ name }) => name)).toContain(
      "task_external_work_links_provider_valid"
    );
    expect(config.uniqueConstraints.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "task_external_work_links_owner_task_unique",
        "task_external_work_links_owner_item_unique"
      ])
    );
  });
});
