import { createAzureDevOpsWorkSyncApplication } from "@uredan/application";
import { createAzureDevOpsWorkRepository, type AzureDevOpsWorkRepository } from "@uredan/db";
import { z } from "zod";

import {
  resolveAzureDevOpsIntegrationConfig,
  type AzureDevOpsIntegrationEnvironment
} from "./azure-devops-integration-config";
import {
  createAzureDevOpsIntegrationService,
  type AzureDevOpsIntegrationService
} from "./azure-devops-integration-service";

/** A selected scope becomes due again once its last complete set is older. */
export const AZURE_DEVOPS_WORK_SYNC_INTERVAL_MILLISECONDS = 5 * 60_000;

export function createAzureDevOpsWorkSyncService(
  dependencies: {
    environment?: AzureDevOpsIntegrationEnvironment;
    repository?: Pick<AzureDevOpsWorkRepository, "dueSyncTargets">;
    integration?: Pick<AzureDevOpsIntegrationService, "syncWork">;
  } = {}
) {
  const environment = dependencies.environment ?? process.env;
  let repository = dependencies.repository;
  let integration = dependencies.integration;
  let cohort: string[] | null = null;
  return createAzureDevOpsWorkSyncApplication({
    configured() {
      if (
        environment.UREDAN_WORK_SOURCES_ENABLED !== "true" ||
        environment.UREDAN_AZURE_DEVOPS_ENABLED !== "true"
      )
        return false;
      const config = resolveAzureDevOpsIntegrationConfig(environment);
      if (!config.providerEnabled || (!config.boardsEnabled && !config.reposEnabled)) return false;
      const owners = environment.UREDAN_AZURE_DEVOPS_ROLLOUT_OWNER_IDS?.trim();
      cohort = owners
        ? z
            .array(z.uuid().transform((value) => value.toLowerCase()))
            .min(1)
            .max(25)
            .refine((ids) => new Set(ids).size === ids.length)
            .parse(owners.split(",").map((value) => value.trim()))
        : null;
      return true;
    },
    dueTargets(limit) {
      return (repository ??= createAzureDevOpsWorkRepository()).dueSyncTargets(cohort, {
        limit,
        staleAfterMilliseconds: AZURE_DEVOPS_WORK_SYNC_INTERVAL_MILLISECONDS
      });
    },
    sync(ownerId, connectionId) {
      return (integration ??= createAzureDevOpsIntegrationService({ environment })).syncWork(
        ownerId,
        connectionId
      );
    }
  });
}
