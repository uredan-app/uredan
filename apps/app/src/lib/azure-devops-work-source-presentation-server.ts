import "server-only";
import { createAzureDevOpsTaskSourceRepository } from "@uredan/db";

import {
  resolveAzureDevOpsIntegrationConfig,
  resolveAzureDevOpsRolloutState,
  type AzureDevOpsIntegrationEnvironment
} from "./azure-devops-integration-config";

/** Whether the Planner and Tasks hosts may compose Azure DevOps Available work. */
export function azureDevOpsWorkSourceAvailableForOwner(
  ownerId: string,
  environment: AzureDevOpsIntegrationEnvironment = process.env
): boolean {
  if (typeof ownerId !== "string" || !ownerId) return false;
  if (!resolveAzureDevOpsRolloutState(environment, ownerId).available) return false;
  try {
    const config = resolveAzureDevOpsIntegrationConfig(environment);
    return config.boardsEnabled || config.reposEnabled;
  } catch {
    return false;
  }
}

/**
 * Whether task details should read retained Azure DevOps provenance. Owners
 * outside the rollout with no active Azure DevOps link never pay for the read,
 * while a link captured before a rollout rollback stays visible.
 */
export async function azureDevOpsTaskSourcesVisibleForOwner(
  ownerId: string,
  environment: AzureDevOpsIntegrationEnvironment = process.env,
  sources?: Pick<ReturnType<typeof createAzureDevOpsTaskSourceRepository>, "ownerHasActiveSources">
): Promise<boolean> {
  if (azureDevOpsWorkSourceAvailableForOwner(ownerId, environment)) return true;
  if (typeof ownerId !== "string" || !ownerId) return false;
  try {
    return await (sources ?? createAzureDevOpsTaskSourceRepository()).ownerHasActiveSources(
      ownerId
    );
  } catch {
    return false;
  }
}
