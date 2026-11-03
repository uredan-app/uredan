import { z } from "zod";

import {
  parseWorkSourceKeyring,
  type WorkSourceSecretKeyring
} from "./work-source-secret-envelope";

export const SLACK_OAUTH_CALLBACK_PATH = "/api/integrations/slack/callback";
export const SLACK_EVENTS_PATH = "/api/integrations/slack/events";

export interface SlackIntegrationEnvironment {
  readonly NEXT_PUBLIC_APP_URL?: string;
  readonly NODE_ENV?: string;
  readonly SLACK_APP_ID?: string;
  readonly SLACK_CLIENT_ID?: string;
  readonly SLACK_CLIENT_SECRET?: string;
  readonly SLACK_SIGNING_SECRET?: string;
  readonly UREDAN_SLACK_CREDENTIAL_ACTIVE_KEY?: string;
  readonly UREDAN_SLACK_CREDENTIAL_KEYS?: string;
  readonly UREDAN_SLACK_ENABLED?: string;
  readonly UREDAN_SLACK_IDENTITY_ACTIVE_KEY?: string;
  readonly UREDAN_SLACK_IDENTITY_KEYS?: string;
  readonly UREDAN_SLACK_PLATFORM_ENABLED?: string;
  readonly UREDAN_SLACK_ROLLOUT_OWNER_IDS?: string;
  readonly VERCEL_ENV?: string;
}

export type SlackIntegrationSecrets = Readonly<{
  credentialKeys: WorkSourceSecretKeyring;
  identityKeys: WorkSourceSecretKeyring;
}>;

export type SlackIntegrationConfig = Readonly<{
  appOrigin: string;
  platformEnabled: boolean;
  providerEnabled: boolean;
  provider: null | {
    appId: string;
    clientId: string;
    clientSecret: string;
    signingSecret: string;
    callbackUrl: string;
  };
  secrets: SlackIntegrationSecrets | null;
}>;

const flagSchema = z.enum(["true", "false"]).optional();
const ownerIdSchema = z.uuid();

function isDeployedEnvironment(environment: SlackIntegrationEnvironment): boolean {
  return Boolean(environment.VERCEL_ENV) || environment.NODE_ENV === "production";
}

function exactOrigin(environment: SlackIntegrationEnvironment): string {
  const url = new URL(environment.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000");
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error("NEXT_PUBLIC_APP_URL must contain only an HTTP or HTTPS origin.");
  }
  if (isDeployedEnvironment(environment) && url.protocol !== "https:") {
    throw new Error("Deployed Slack integrations require an HTTPS application origin.");
  }
  return url.origin;
}

function exact(value: string | undefined, name: string, pattern: RegExp): string {
  if (!value || !pattern.test(value)) throw new Error(`${name} is not valid.`);
  return value;
}

function secrets(environment: SlackIntegrationEnvironment): SlackIntegrationSecrets {
  return {
    credentialKeys: parseWorkSourceKeyring({
      activeKeyVersion: environment.UREDAN_SLACK_CREDENTIAL_ACTIVE_KEY,
      encodedKeys: environment.UREDAN_SLACK_CREDENTIAL_KEYS,
      activeName: "UREDAN_SLACK_CREDENTIAL_ACTIVE_KEY",
      keysName: "UREDAN_SLACK_CREDENTIAL_KEYS"
    }),
    identityKeys: parseWorkSourceKeyring({
      activeKeyVersion: environment.UREDAN_SLACK_IDENTITY_ACTIVE_KEY,
      encodedKeys: environment.UREDAN_SLACK_IDENTITY_KEYS,
      activeName: "UREDAN_SLACK_IDENTITY_ACTIVE_KEY",
      keysName: "UREDAN_SLACK_IDENTITY_KEYS"
    })
  };
}

/**
 * Account deletion and provider revocation events must be able to purge
 * local Slack credentials while the rollout switches are off.
 */
export function resolveSlackIntegrationSecretsForCleanup(
  environment: SlackIntegrationEnvironment = process.env
): SlackIntegrationSecrets {
  return secrets(environment);
}

function rolloutOwners(environment: SlackIntegrationEnvironment): ReadonlySet<string> | null {
  const value = environment.UREDAN_SLACK_ROLLOUT_OWNER_IDS?.trim();
  if (!value) return null;
  const ids = value.split(",").map((entry) => ownerIdSchema.parse(entry.trim()));
  if (ids.length > 25 || new Set(ids).size !== ids.length) {
    throw new Error("UREDAN_SLACK_ROLLOUT_OWNER_IDS must contain at most 25 unique owner IDs.");
  }
  return new Set(ids);
}

/**
 * Resolves the default-off Slack platform and provider gates. Optional Slack
 * capabilities (mentions, posting, Lists) have no runtime gate yet, so every
 * install requests exactly `commands`.
 */
export function resolveSlackIntegrationConfig(
  environment: SlackIntegrationEnvironment = process.env
): SlackIntegrationConfig {
  const appOrigin = exactOrigin(environment);
  const platformRequested = flagSchema.parse(environment.UREDAN_SLACK_PLATFORM_ENABLED) === "true";
  const providerRequested = flagSchema.parse(environment.UREDAN_SLACK_ENABLED) === "true";
  if (providerRequested && !platformRequested) {
    throw new Error("UREDAN_SLACK_PLATFORM_ENABLED must be true before Slack is enabled.");
  }
  if (!platformRequested) {
    return {
      appOrigin,
      platformEnabled: false,
      providerEnabled: false,
      provider: null,
      secrets: null
    };
  }
  const keyrings = secrets(environment);
  if (!providerRequested) {
    return {
      appOrigin,
      platformEnabled: true,
      providerEnabled: false,
      provider: null,
      secrets: keyrings
    };
  }
  if (isDeployedEnvironment(environment) && rolloutOwners(environment) === null) {
    throw new Error(
      "UREDAN_SLACK_ROLLOUT_OWNER_IDS must contain an explicit protected cohort in deployed environments."
    );
  }
  return {
    appOrigin,
    platformEnabled: true,
    providerEnabled: true,
    provider: {
      appId: exact(environment.SLACK_APP_ID, "SLACK_APP_ID", /^A[A-Z0-9]{2,30}$/),
      clientId: exact(environment.SLACK_CLIENT_ID, "SLACK_CLIENT_ID", /^[0-9]{6,20}\.[0-9]{6,20}$/),
      clientSecret: exact(
        environment.SLACK_CLIENT_SECRET,
        "SLACK_CLIENT_SECRET",
        /^[A-Za-z0-9]{16,128}$/
      ),
      signingSecret: exact(
        environment.SLACK_SIGNING_SECRET,
        "SLACK_SIGNING_SECRET",
        /^[A-Za-z0-9]{16,128}$/
      ),
      callbackUrl: new URL(SLACK_OAUTH_CALLBACK_PATH, appOrigin).toString()
    },
    secrets: keyrings
  };
}

export function resolveSlackRolloutState(
  environment: SlackIntegrationEnvironment = process.env,
  ownerId?: string
): { enabled: boolean; available: boolean } {
  const enabled = environment.UREDAN_SLACK_PLATFORM_ENABLED === "true";
  if (!enabled || environment.UREDAN_SLACK_ENABLED !== "true") {
    return { enabled, available: false };
  }
  try {
    const config = resolveSlackIntegrationConfig(environment);
    const allowlist = rolloutOwners(environment);
    const ownerAllowed =
      ownerId === undefined || allowlist === null || allowlist.has(ownerIdSchema.parse(ownerId));
    return { enabled: true, available: config.providerEnabled && ownerAllowed };
  } catch {
    return { enabled: true, available: false };
  }
}
