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
