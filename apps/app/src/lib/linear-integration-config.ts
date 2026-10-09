import { z } from "zod";

import { LINEAR_OAUTH_CALLBACK_PATH, type LinearOAuthConfiguration } from "./linear-oauth-provider";
import { parseLinearKeyring, type LinearSecretKeyring } from "./linear-secret-envelope";

export interface LinearIntegrationEnvironment {
  readonly LINEAR_OAUTH_CLIENT_ID?: string;
  readonly LINEAR_OAUTH_CLIENT_SECRET?: string;
  readonly NEXT_PUBLIC_APP_URL?: string;
  readonly NODE_ENV?: string;
  readonly UREDAN_WORK_SOURCES_ENABLED?: string;
  readonly UREDAN_LINEAR_ENABLED?: string;
  readonly UREDAN_LINEAR_ISSUE_CREATE_ENABLED?: string;
  readonly UREDAN_LINEAR_MODE?: string;
  readonly UREDAN_LINEAR_ROLLOUT_OWNER_IDS?: string;
  readonly UREDAN_LINEAR_CREDENTIAL_ACTIVE_KEY?: string;
  readonly UREDAN_LINEAR_CREDENTIAL_KEYS?: string;
  readonly UREDAN_LINEAR_IDENTITY_ACTIVE_KEY?: string;
  readonly UREDAN_LINEAR_IDENTITY_KEYS?: string;
  readonly VERCEL_ENV?: string;
}

export type LinearIntegrationSecrets = Readonly<{
  credentialKeys: LinearSecretKeyring;
  identityKeys: LinearSecretKeyring;
}>;
export type LinearIntegrationConfig = Readonly<{
  appOrigin: string;
  platformEnabled: boolean;
  providerEnabled: boolean;
  issueCreateEnabled: boolean;
  oauth: LinearOAuthConfiguration | null;
  secrets: LinearIntegrationSecrets | null;
}>;

const flag = z.enum(["true", "false"]).optional();

function origin(environment: LinearIntegrationEnvironment): string {
  const value = environment.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000";
  const url = new URL(value);
  const deployed = Boolean(environment.VERCEL_ENV) || environment.NODE_ENV === "production";
  const local = url.protocol === "http:" && url.hostname === "localhost" && !deployed;
  if (
    (url.protocol !== "https:" && !local) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error("Linear requires an exact HTTPS application origin or undeployed localhost.");
  }
  return url.origin;
}

function owners(environment: LinearIntegrationEnvironment): ReadonlySet<string> | null {
  const value = environment.UREDAN_LINEAR_ROLLOUT_OWNER_IDS?.trim();
  if (!value) return null;
  const ids = value.split(",").map((item) => z.uuid().parse(item.trim()).toLowerCase());
  if (ids.length > 25 || new Set(ids).size !== ids.length) {
    throw new Error("UREDAN_LINEAR_ROLLOUT_OWNER_IDS must contain at most 25 unique owner IDs.");
  }
  return new Set(ids);
}

export function resolveLinearIntegrationSecretsForCleanup(
  environment: LinearIntegrationEnvironment = process.env
): LinearIntegrationSecrets {
  const result = {
    credentialKeys: parseLinearKeyring({
      activeKeyVersion: environment.UREDAN_LINEAR_CREDENTIAL_ACTIVE_KEY,
      encodedKeys: environment.UREDAN_LINEAR_CREDENTIAL_KEYS,
      activeName: "UREDAN_LINEAR_CREDENTIAL_ACTIVE_KEY",
      keysName: "UREDAN_LINEAR_CREDENTIAL_KEYS"
    }),
    identityKeys: parseLinearKeyring({
      activeKeyVersion: environment.UREDAN_LINEAR_IDENTITY_ACTIVE_KEY,
      encodedKeys: environment.UREDAN_LINEAR_IDENTITY_KEYS,
      activeName: "UREDAN_LINEAR_IDENTITY_ACTIVE_KEY",
      keysName: "UREDAN_LINEAR_IDENTITY_KEYS"
    })
  };
  if ([...result.credentialKeys.keys.keys()].some((key) => result.identityKeys.keys.has(key))) {
    throw new Error("Linear credential and identity keyrings must use separate keys.");
  }
  return result;
}

export function resolveLinearIntegrationConfig(
  environment: LinearIntegrationEnvironment = process.env
): LinearIntegrationConfig {
  const appOrigin = origin(environment);
  const platformEnabled = flag.parse(environment.UREDAN_WORK_SOURCES_ENABLED) === "true";
  const providerEnabled = flag.parse(environment.UREDAN_LINEAR_ENABLED) === "true";
  const issueCreateEnabled = flag.parse(environment.UREDAN_LINEAR_ISSUE_CREATE_ENABLED) === "true";
  if ((providerEnabled || issueCreateEnabled) && !platformEnabled) {
    throw new Error("UREDAN_WORK_SOURCES_ENABLED must be true before enabling Linear.");
  }
  if (issueCreateEnabled && !providerEnabled) {
    throw new Error("UREDAN_LINEAR_ENABLED must be true before enabling issue creation.");
  }
  const disabled = {
    appOrigin,
    platformEnabled,
    providerEnabled: false,
    issueCreateEnabled: false,
    oauth: null,
    secrets: null
  } as const;
  if (!providerEnabled) return disabled;
  if (environment.UREDAN_LINEAR_MODE !== "live") {
    throw new Error("UREDAN_LINEAR_MODE must be live when Linear is enabled.");
  }
  const cohort = owners(environment);
  if ((environment.VERCEL_ENV || environment.NODE_ENV === "production") && cohort === null) {
    throw new Error("Deployed Linear requires an explicit protected owner cohort.");
  }
  const credential = (value: string | undefined, name: string) => {
    if (!value || value.length > 512 || !/^[\x21-\x7e]+$/.test(value)) {
      throw new Error(`${name} is invalid.`);
    }
    return value;
  };
  return {
    appOrigin,
    platformEnabled,
    providerEnabled,
    issueCreateEnabled,
    secrets: resolveLinearIntegrationSecretsForCleanup(environment),
    oauth: {
      callbackUrl: new URL(LINEAR_OAUTH_CALLBACK_PATH, appOrigin).toString(),
      clientId: credential(environment.LINEAR_OAUTH_CLIENT_ID, "LINEAR_OAUTH_CLIENT_ID"),
      clientSecret: credential(environment.LINEAR_OAUTH_CLIENT_SECRET, "LINEAR_OAUTH_CLIENT_SECRET")
    }
  };
}

export function resolveLinearRolloutState(
  environment: LinearIntegrationEnvironment = process.env,
  ownerId?: string
): { enabled: boolean; available: boolean; issueCreateAvailable: boolean } {
  const enabled = environment.UREDAN_WORK_SOURCES_ENABLED === "true";
  try {
    const config = resolveLinearIntegrationConfig(environment);
    const cohort = owners(environment);
    const ownerAllowed =
      ownerId === undefined || cohort === null || cohort.has(z.uuid().parse(ownerId).toLowerCase());
    const available = config.providerEnabled && ownerAllowed;
    return { enabled, available, issueCreateAvailable: available && config.issueCreateEnabled };
  } catch {
    return { enabled, available: false, issueCreateAvailable: false };
  }
}
