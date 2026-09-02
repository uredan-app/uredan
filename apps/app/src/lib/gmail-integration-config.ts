import { z } from "zod";

import { GMAIL_OAUTH_CALLBACK_PATH } from "./gmail-oauth-provider";
import { parseGmailKeyring, type GmailSecretKeyring } from "./gmail-secret-envelope";

export interface GmailIntegrationEnvironment {
  readonly GOOGLE_GMAIL_ADDON_OAUTH_CLIENT_ID?: string;
  readonly GOOGLE_GMAIL_OAUTH_CLIENT_ID?: string;
  readonly GOOGLE_GMAIL_OAUTH_CLIENT_SECRET?: string;
  readonly NEXT_PUBLIC_APP_URL?: string;
  readonly NODE_ENV?: string;
  readonly UREDAN_GMAIL_CAPTURE_ENABLED?: string;
  readonly UREDAN_GMAIL_CREDENTIAL_ACTIVE_KEY?: string;
  readonly UREDAN_GMAIL_CREDENTIAL_KEYS?: string;
  readonly UREDAN_GMAIL_DRAFT_ENABLED?: string;
  readonly UREDAN_GMAIL_ENABLED?: string;
  readonly UREDAN_GMAIL_IDENTITY_ACTIVE_KEY?: string;
  readonly UREDAN_GMAIL_IDENTITY_KEYS?: string;
  readonly UREDAN_GMAIL_MODE?: string;
  readonly UREDAN_GMAIL_PLATFORM_ENABLED?: string;
  readonly UREDAN_GMAIL_ROLLOUT_OWNER_IDS?: string;
  readonly VERCEL_ENV?: string;
}

export type GmailIntegrationSecrets = Readonly<{
  credentialKeys: GmailSecretKeyring;
  identityKeys: GmailSecretKeyring;
}>;

export type GmailIntegrationConfig = Readonly<{
  appOrigin: string;
  captureEnabled: boolean;
  appsScript: null | {
    audience: string;
    captureEndpoint: string;
  };
  draftEnabled: boolean;
  platformEnabled: boolean;
  providerEnabled: boolean;
  oauth: null | {
    callbackUrl: string;
    clientId: string;
    clientSecret: string;
    mode: "live";
  };
  secrets: GmailIntegrationSecrets | null;
}>;

const flagSchema = z.enum(["true", "false"]).optional();
const ownerIdSchema = z.uuid();

function exactOrigin(environment: GmailIntegrationEnvironment): string {
  const candidate = environment.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000";
  const url = new URL(candidate);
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
  if (
    (environment.VERCEL_ENV || environment.NODE_ENV === "production") &&
    url.protocol !== "https:"
  ) {
    throw new Error("Deployed Gmail integrations require an HTTPS application origin.");
  }
  return url.origin;
}

function isDeployedEnvironment(environment: GmailIntegrationEnvironment): boolean {
  return Boolean(environment.VERCEL_ENV) || environment.NODE_ENV === "production";
}

function required(value: string | undefined, name: string, minimum: number): string {
  if (!value || value.trim() !== value || value.length < minimum || value.length > 512) {
    throw new Error(`${name} is not valid.`);
  }
  return value;
}

function secrets(environment: GmailIntegrationEnvironment): GmailIntegrationSecrets {
  return {
    credentialKeys: parseGmailKeyring({
      activeKeyVersion: environment.UREDAN_GMAIL_CREDENTIAL_ACTIVE_KEY,
      encodedKeys: environment.UREDAN_GMAIL_CREDENTIAL_KEYS,
      activeName: "UREDAN_GMAIL_CREDENTIAL_ACTIVE_KEY",
      keysName: "UREDAN_GMAIL_CREDENTIAL_KEYS"
    }),
    identityKeys: parseGmailKeyring({
      activeKeyVersion: environment.UREDAN_GMAIL_IDENTITY_ACTIVE_KEY,
      encodedKeys: environment.UREDAN_GMAIL_IDENTITY_KEYS,
      activeName: "UREDAN_GMAIL_IDENTITY_ACTIVE_KEY",
      keysName: "UREDAN_GMAIL_IDENTITY_KEYS"
    })
  };
}

/**
 * Resolves only the credential material needed for best-effort provider
 * revocation. Account deletion must remain able to purge local Gmail data and
 * attempt revocation while capability and provider rollout switches are off.
 */
export function resolveGmailIntegrationSecretsForCleanup(
  environment: GmailIntegrationEnvironment = process.env
): GmailIntegrationSecrets {
  return secrets(environment);
}

function rolloutOwners(environment: GmailIntegrationEnvironment): ReadonlySet<string> | null {
  const value = environment.UREDAN_GMAIL_ROLLOUT_OWNER_IDS?.trim();
  if (!value) return null;
  const ids = value.split(",").map((entry) => ownerIdSchema.parse(entry.trim()));
  if (ids.length > 25 || new Set(ids).size !== ids.length) {
    throw new Error("UREDAN_GMAIL_ROLLOUT_OWNER_IDS must contain at most 25 unique owner IDs.");
  }
  return new Set(ids);
}

export function resolveGmailIntegrationConfig(
  environment: GmailIntegrationEnvironment = process.env
): GmailIntegrationConfig {
  const appOrigin = exactOrigin(environment);
  const platformRequested = flagSchema.parse(environment.UREDAN_GMAIL_PLATFORM_ENABLED) === "true";
  const providerRequested = flagSchema.parse(environment.UREDAN_GMAIL_ENABLED) === "true";
  const captureRequested = flagSchema.parse(environment.UREDAN_GMAIL_CAPTURE_ENABLED) === "true";
  const draftRequested = flagSchema.parse(environment.UREDAN_GMAIL_DRAFT_ENABLED) === "true";
  if ((providerRequested || captureRequested || draftRequested) && !platformRequested) {
    throw new Error("UREDAN_GMAIL_PLATFORM_ENABLED must be true before a Gmail gate is enabled.");
  }
  if ((captureRequested || draftRequested) && !providerRequested) {
    throw new Error("UREDAN_GMAIL_ENABLED must be true before a Gmail capability gate is enabled.");
  }
  if (!platformRequested) {
    return {
      appOrigin,
      platformEnabled: false,
      providerEnabled: false,
      captureEnabled: false,
      appsScript: null,
      draftEnabled: false,
      oauth: null,
      secrets: null
    };
  }
  const keyrings = secrets(environment);
  if (!providerRequested) {
    return {
      appOrigin,
      platformEnabled: true,
      providerEnabled: false,
      captureEnabled: false,
      appsScript: null,
      draftEnabled: false,
      oauth: null,
      secrets: keyrings
    };
  }
  if (environment.UREDAN_GMAIL_MODE !== "live") {
    throw new Error("UREDAN_GMAIL_MODE must be live when Gmail is enabled.");
  }
  if (isDeployedEnvironment(environment) && rolloutOwners(environment) === null) {
    throw new Error(
      "UREDAN_GMAIL_ROLLOUT_OWNER_IDS must contain an explicit protected cohort in deployed environments."
    );
  }
  const clientId = required(
    environment.GOOGLE_GMAIL_OAUTH_CLIENT_ID,
    "GOOGLE_GMAIL_OAUTH_CLIENT_ID",
    20
  );
  const clientSecret = required(
    environment.GOOGLE_GMAIL_OAUTH_CLIENT_SECRET,
    "GOOGLE_GMAIL_OAUTH_CLIENT_SECRET",
    16
  );
  if (/\s/.test(clientId) || /\s/.test(clientSecret)) {
    throw new Error("Google Gmail OAuth credentials must not contain whitespace.");
  }
  const appsScriptAudience = captureRequested
    ? required(
        environment.GOOGLE_GMAIL_ADDON_OAUTH_CLIENT_ID,
        "GOOGLE_GMAIL_ADDON_OAUTH_CLIENT_ID",
        20
      )
    : null;
  if (appsScriptAudience && /\s/.test(appsScriptAudience)) {
    throw new Error("The Gmail Apps Script OAuth client ID must not contain whitespace.");
  }
  return {
    appOrigin,
    platformEnabled: true,
    providerEnabled: true,
    captureEnabled: captureRequested,
    appsScript: appsScriptAudience
      ? {
          audience: appsScriptAudience,
          captureEndpoint: new URL("/api/integrations/gmail/add-on/capture", appOrigin).toString()
        }
      : null,
    draftEnabled: draftRequested,
    oauth: {
      callbackUrl: new URL(GMAIL_OAUTH_CALLBACK_PATH, appOrigin).toString(),
      clientId,
      clientSecret,
      mode: "live"
    },
    secrets: keyrings
  };
}

export function resolveGmailRolloutState(
  environment: GmailIntegrationEnvironment = process.env,
  ownerId?: string
): { enabled: boolean; available: boolean; captureAvailable: boolean; draftAvailable: boolean } {
  const enabled = environment.UREDAN_GMAIL_PLATFORM_ENABLED === "true";
  if (!enabled || environment.UREDAN_GMAIL_ENABLED !== "true") {
    return { enabled, available: false, captureAvailable: false, draftAvailable: false };
  }
  try {
    const config = resolveGmailIntegrationConfig(environment);
    const allowlist = rolloutOwners(environment);
    const ownerAllowed =
      ownerId === undefined || allowlist === null || allowlist.has(ownerIdSchema.parse(ownerId));
    const available = config.providerEnabled && ownerAllowed;
    return {
      enabled: true,
      available,
      captureAvailable: available && config.captureEnabled,
      draftAvailable: available && config.draftEnabled
    };
  } catch {
    return { enabled: true, available: false, captureAvailable: false, draftAvailable: false };
  }
}
