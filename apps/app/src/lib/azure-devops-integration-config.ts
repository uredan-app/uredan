import { z } from "zod";

import { AZURE_DEVOPS_ENTRA_CALLBACK_PATH } from "./azure-devops-entra-provider";
import { resolveWorkSourcePlatformConfig, type WorkSourceEnvironment } from "./work-source-config";
import type { WorkSourceSecretKeyring } from "./work-source-secret-envelope";

export interface AzureDevOpsIntegrationEnvironment extends WorkSourceEnvironment {
  readonly AZURE_DEVOPS_ENTRA_CLIENT_ID?: string;
  readonly AZURE_DEVOPS_ENTRA_CLIENT_SECRET?: string;
  readonly UREDAN_AZURE_DEVOPS_BOARDS_ENABLED?: string;
  readonly UREDAN_AZURE_DEVOPS_ENABLED?: string;
  readonly UREDAN_AZURE_DEVOPS_PREPARE_ENABLED?: string;
  readonly UREDAN_AZURE_DEVOPS_REPOS_ENABLED?: string;
  readonly UREDAN_AZURE_DEVOPS_ROLLOUT_OWNER_IDS?: string;
}

export type AzureDevOpsIntegrationConfig = Readonly<{
  appOrigin: string;
  platformEnabled: boolean;
  providerEnabled: boolean;
  boardsEnabled: boolean;
  reposEnabled: boolean;
  prepareEnabled: false;
  oauth: null | {
    callbackUrl: string;
    clientId: string;
    clientSecret: string;
  };
  secrets: null | {
    credentialKeys: WorkSourceSecretKeyring;
    identityKeys: WorkSourceSecretKeyring;
  };
}>;

const flag = z.enum(["true", "false"]).optional();
const ownerIdSchema = z.uuid();
const entraClientIdSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  .transform((value) => value.toLowerCase());

function required(value: string | undefined, name: string, minimum: number): string {
  if (!value || value.trim() !== value || value.length < minimum) {
    throw new Error(`${name} is required.`);
  }
  return value;
}

function ownerAllowlist(
  environment: AzureDevOpsIntegrationEnvironment
): ReadonlySet<string> | null {
  const value = environment.UREDAN_AZURE_DEVOPS_ROLLOUT_OWNER_IDS?.trim();
  if (!value) return null;
  const owners = value.split(",").map((entry) => ownerIdSchema.parse(entry.trim()));
  if (owners.length > 25 || new Set(owners).size !== owners.length) {
    throw new Error(
      "UREDAN_AZURE_DEVOPS_ROLLOUT_OWNER_IDS must contain at most 25 unique owner IDs."
    );
  }
  return new Set(owners);
}

export function resolveAzureDevOpsIntegrationConfig(
  environment: AzureDevOpsIntegrationEnvironment = process.env
): AzureDevOpsIntegrationConfig {
  const shared = resolveWorkSourcePlatformConfig(environment);
  const providerRequested = flag.parse(environment.UREDAN_AZURE_DEVOPS_ENABLED) === "true";
  const boardsRequested = flag.parse(environment.UREDAN_AZURE_DEVOPS_BOARDS_ENABLED) === "true";
  const reposRequested = flag.parse(environment.UREDAN_AZURE_DEVOPS_REPOS_ENABLED) === "true";
  const prepareRequested = flag.parse(environment.UREDAN_AZURE_DEVOPS_PREPARE_ENABLED) === "true";

  if (
    (providerRequested || boardsRequested || reposRequested || prepareRequested) &&
    !shared.platformEnabled
  ) {
    throw new Error(
      "UREDAN_WORK_SOURCES_ENABLED must be true before an Azure DevOps gate is enabled."
    );
  }
  if ((boardsRequested || reposRequested || prepareRequested) && !providerRequested) {
    throw new Error(
      "UREDAN_AZURE_DEVOPS_ENABLED must be true before an Azure DevOps capability gate is enabled."
    );
  }
  if (prepareRequested) {
    throw new Error("Azure DevOps prepare is not implemented and must remain disabled.");
  }

  const providerEnabled = shared.platformEnabled && providerRequested;
  if (!providerEnabled) {
    return {
      appOrigin: shared.appOrigin,
      platformEnabled: shared.platformEnabled,
      providerEnabled: false,
      boardsEnabled: false,
      reposEnabled: false,
      prepareEnabled: false,
      oauth: null,
      secrets: shared.secrets
    };
  }
  if (!shared.secrets) throw new Error("Work-source secret keyrings are unavailable.");
  const clientId = entraClientIdSchema.parse(
    required(environment.AZURE_DEVOPS_ENTRA_CLIENT_ID, "AZURE_DEVOPS_ENTRA_CLIENT_ID", 36)
  );
  const clientSecret = required(
    environment.AZURE_DEVOPS_ENTRA_CLIENT_SECRET,
    "AZURE_DEVOPS_ENTRA_CLIENT_SECRET",
    16
  );
  if (clientSecret.length > 512 || /\s/.test(clientSecret)) {
    throw new Error(
      "AZURE_DEVOPS_ENTRA_CLIENT_SECRET must contain 16 to 512 non-whitespace characters."
    );
  }

  return {
    appOrigin: shared.appOrigin,
    platformEnabled: true,
    providerEnabled: true,
    boardsEnabled: boardsRequested,
    reposEnabled: reposRequested,
    prepareEnabled: false,
    oauth: {
      callbackUrl: new URL(AZURE_DEVOPS_ENTRA_CALLBACK_PATH, shared.appOrigin).toString(),
      clientId,
      clientSecret
    },
    secrets: shared.secrets
  };
}

export function resolveAzureDevOpsRolloutState(
  environment: AzureDevOpsIntegrationEnvironment = process.env,
  ownerId?: string
): { enabled: boolean; available: boolean } {
  const enabled = environment.UREDAN_WORK_SOURCES_ENABLED === "true";
  if (!enabled || environment.UREDAN_AZURE_DEVOPS_ENABLED !== "true") {
    return { enabled, available: false };
  }
  try {
    const config = resolveAzureDevOpsIntegrationConfig(environment);
    const allowlist = ownerAllowlist(environment);
    const ownerAllowed =
      ownerId === undefined || allowlist === null || allowlist.has(ownerIdSchema.parse(ownerId));
    return { enabled: true, available: config.providerEnabled && ownerAllowed };
  } catch {
    return { enabled: true, available: false };
  }
}
