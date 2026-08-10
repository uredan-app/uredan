import { z } from "zod";

import {
  parseCalendarIdentityKeyring,
  parseCalendarSecretKeyring,
  type CalendarSecretKeyring
} from "./calendar-secret-envelope";

const booleanFlagSchema = z.enum(["true", "false"]).optional();
const googleModeSchema = z.enum(["mock", "live"]);

export const GOOGLE_CALENDAR_CALLBACK_PATH = "/api/integrations/calendar/google/callback" as const;
export const GOOGLE_CALENDAR_WEBHOOK_PATH =
  "/api/integrations/calendar/google/notifications" as const;

export interface CalendarIntegrationEnvironment {
  readonly GOOGLE_CALENDAR_OAUTH_CLIENT_ID?: string;
  readonly GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET?: string;
  readonly NEXT_PUBLIC_APP_URL?: string;
  readonly NODE_ENV?: string;
  readonly UREDAN_CALENDAR_CREDENTIAL_ACTIVE_KEY?: string;
  readonly UREDAN_CALENDAR_CREDENTIAL_KEYS?: string;
  readonly UREDAN_CALENDAR_IDENTITY_ACTIVE_KEY?: string;
  readonly UREDAN_CALENDAR_IDENTITY_KEYS?: string;
  readonly UREDAN_CALENDAR_PLATFORM_ENABLED?: string;
  readonly UREDAN_GOOGLE_CALENDAR_ENABLED?: string;
  readonly UREDAN_GOOGLE_CALENDAR_MODE?: string;
  readonly UREDAN_GOOGLE_CALENDAR_ROLLOUT_OWNER_IDS?: string;
  readonly VERCEL_ENV?: string;
}

export type GoogleCalendarProviderConfig = Readonly<{
  callbackUrl: string;
  clientId: string;
  clientSecret: string;
  mode: "live";
  webhookUrl: string;
}>;

export type MockGoogleCalendarProviderConfig = Readonly<{
  callbackUrl: string;
  mode: "mock";
  webhookUrl: string;
}>;

export type CalendarIntegrationConfig =
  | Readonly<{
      appOrigin: string;
      googleEnabled: false;
      google: null;
      platformEnabled: false;
      secrets: null;
    }>
  | Readonly<{
      appOrigin: string;
      googleEnabled: false;
      google: null;
      platformEnabled: true;
      secrets: CalendarIntegrationSecrets;
    }>
  | Readonly<{
      appOrigin: string;
      googleEnabled: true;
      google: GoogleCalendarProviderConfig | MockGoogleCalendarProviderConfig;
      platformEnabled: true;
      secrets: CalendarIntegrationSecrets;
    }>;

export type CalendarIntegrationSecrets = Readonly<{
  credentialKeys: CalendarSecretKeyring;
  identityKeys: CalendarSecretKeyring;
}>;

export type CalendarIntegrationRolloutState = Readonly<{
  enabled: boolean;
  available: boolean;
}>;

const rolloutOwnerIdSchema = z.uuid();

function calendarRolloutOwnerIds(
  environment: CalendarIntegrationEnvironment
): ReadonlySet<string> | null {
  const candidate = environment.UREDAN_GOOGLE_CALENDAR_ROLLOUT_OWNER_IDS?.trim();
  if (!candidate) return null;
  const ownerIds = candidate.split(",").map((value) => rolloutOwnerIdSchema.parse(value.trim()));
  if (ownerIds.length > 25 || new Set(ownerIds).size !== ownerIds.length) {
    throw new Error(
      "UREDAN_GOOGLE_CALENDAR_ROLLOUT_OWNER_IDS must contain at most 25 unique owner IDs."
    );
  }
  return new Set(ownerIds);
}

function exactAppOrigin(environment: CalendarIntegrationEnvironment): string {
  const candidate = environment.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000";
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error("NEXT_PUBLIC_APP_URL must be an absolute URL.");
  }

  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  ) {
    throw new Error("NEXT_PUBLIC_APP_URL must contain only an HTTP or HTTPS origin.");
  }

  const deployed = Boolean(environment.VERCEL_ENV) || environment.NODE_ENV === "production";
  if (deployed && url.protocol !== "https:") {
    throw new Error("Deployed calendar integrations require an HTTPS application origin.");
  }
  return url.origin;
}

function requiredSecret(value: string | undefined, name: string, minimum: number): string {
  const secret = value?.trim();
  if (!secret || secret.length < minimum) {
    throw new Error(`${name} must contain at least ${minimum} characters.`);
  }
  return secret;
}

function calendarSecrets(environment: CalendarIntegrationEnvironment): CalendarIntegrationSecrets {
  return {
    credentialKeys: parseCalendarSecretKeyring({
      activeKeyVersion: environment.UREDAN_CALENDAR_CREDENTIAL_ACTIVE_KEY,
      encodedKeys: environment.UREDAN_CALENDAR_CREDENTIAL_KEYS
    }),
    identityKeys: parseCalendarIdentityKeyring({
      activeKeyVersion: environment.UREDAN_CALENDAR_IDENTITY_ACTIVE_KEY,
      encodedKeys: environment.UREDAN_CALENDAR_IDENTITY_KEYS
    })
  };
}

export function resolveCalendarIntegrationConfig(
  environment: CalendarIntegrationEnvironment = process.env
): CalendarIntegrationConfig {
  const appOrigin = exactAppOrigin(environment);
  const platformEnabled =
    booleanFlagSchema.parse(environment.UREDAN_CALENDAR_PLATFORM_ENABLED) === "true";
  const googleFlag = booleanFlagSchema.parse(environment.UREDAN_GOOGLE_CALENDAR_ENABLED) === "true";

  if (!platformEnabled) {
    return { appOrigin, platformEnabled: false, googleEnabled: false, google: null, secrets: null };
  }

  const secrets = calendarSecrets(environment);
  if (!googleFlag) {
    return { appOrigin, platformEnabled: true, googleEnabled: false, google: null, secrets };
  }

  const mode = googleModeSchema.parse(environment.UREDAN_GOOGLE_CALENDAR_MODE);
  const deployed = Boolean(environment.VERCEL_ENV) || environment.NODE_ENV === "production";
  if (mode === "mock") {
    if (deployed) throw new Error("Mock Google Calendar is not allowed in deployed environments.");
    return {
      appOrigin,
      platformEnabled: true,
      googleEnabled: true,
      secrets,
      google: {
        mode,
        callbackUrl: new URL(GOOGLE_CALENDAR_CALLBACK_PATH, appOrigin).toString(),
        webhookUrl: new URL(GOOGLE_CALENDAR_WEBHOOK_PATH, appOrigin).toString()
      }
    };
  }

  const clientId = requiredSecret(
    environment.GOOGLE_CALENDAR_OAUTH_CLIENT_ID,
    "GOOGLE_CALENDAR_OAUTH_CLIENT_ID",
    20
  );
  if (clientId.length > 512 || /\s/.test(clientId)) {
    throw new Error("GOOGLE_CALENDAR_OAUTH_CLIENT_ID is not valid.");
  }
  const clientSecret = requiredSecret(
    environment.GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET,
    "GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET",
    16
  );
  if (clientSecret.length > 512 || /\s/.test(clientSecret)) {
    throw new Error("GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET is not valid.");
  }

  return {
    appOrigin,
    platformEnabled: true,
    googleEnabled: true,
    secrets,
    google: {
      callbackUrl: new URL(GOOGLE_CALENDAR_CALLBACK_PATH, appOrigin).toString(),
      clientId,
      clientSecret,
      mode,
      webhookUrl: new URL(GOOGLE_CALENDAR_WEBHOOK_PATH, appOrigin).toString()
    }
  };
}

/**
 * Presentation and provider-neutral event reads must remain available when a
 * provider is killed or misconfigured. Only provider mutation/sync handlers
 * use the strict resolver above.
 */
export function resolveCalendarIntegrationRolloutState(
  environment: CalendarIntegrationEnvironment = process.env,
  ownerId?: string
): CalendarIntegrationRolloutState {
  const enabled = environment.UREDAN_CALENDAR_PLATFORM_ENABLED === "true";
  const googleEnabled = enabled && environment.UREDAN_GOOGLE_CALENDAR_ENABLED === "true";
  if (!enabled || !googleEnabled) {
    return { enabled, available: false };
  }
  try {
    const config = resolveCalendarIntegrationConfig(environment);
    const rolloutOwnerIds = calendarRolloutOwnerIds(environment);
    const ownerAvailable =
      ownerId === undefined ||
      rolloutOwnerIds === null ||
      rolloutOwnerIds.has(rolloutOwnerIdSchema.parse(ownerId));
    return {
      enabled: config.platformEnabled,
      available: config.googleEnabled && ownerAvailable
    };
  } catch {
    return { enabled: true, available: false };
  }
}
