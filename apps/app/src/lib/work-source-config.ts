import { z } from "zod";

import {
  parseWorkSourceKeyring,
  type WorkSourceSecretKeyring
} from "./work-source-secret-envelope";

export const GITHUB_CALLBACK_PATH = "/api/integrations/github/callback" as const;
export const GITHUB_WEBHOOK_PATH = "/api/integrations/github/webhook" as const;

export interface WorkSourceEnvironment {
  readonly GITHUB_APP_CLIENT_ID?: string;
  readonly GITHUB_APP_CLIENT_SECRET?: string;
  readonly GITHUB_APP_ID?: string;
  readonly GITHUB_APP_PRIVATE_KEY?: string;
  readonly GITHUB_APP_SLUG?: string;
  readonly GITHUB_APP_WEBHOOK_SECRET?: string;
  readonly NEXT_PUBLIC_APP_URL?: string;
  readonly NODE_ENV?: string;
  readonly UREDAN_GITHUB_ENABLED?: string;
  readonly UREDAN_GITHUB_DISCUSSIONS_ENABLED?: string;
  readonly UREDAN_GITHUB_MODE?: string;
  readonly UREDAN_GITHUB_ROLLOUT_OWNER_IDS?: string;
  readonly UREDAN_WORK_SOURCES_CREDENTIAL_ACTIVE_KEY?: string;
  readonly UREDAN_WORK_SOURCES_CREDENTIAL_KEYS?: string;
  readonly UREDAN_WORK_SOURCES_ENABLED?: string;
  readonly UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY?: string;
  readonly UREDAN_WORK_SOURCES_IDENTITY_KEYS?: string;
  readonly VERCEL_ENV?: string;
}

export type GithubLiveConfig = Readonly<{
  mode: "live";
  appId: string;
  appSlug: string;
  clientId: string;
  clientSecret: string;
  privateKey: string;
  webhookSecret: string;
  callbackUrl: string;
  webhookUrl: string;
}>;

export type GithubMockConfig = Readonly<{
  mode: "mock";
  appSlug: "uredan-local";
  callbackUrl: string;
  webhookUrl: string;
}>;

export type WorkSourceConfig = Readonly<{
  appOrigin: string;
  platformEnabled: boolean;
  githubEnabled: boolean;
  githubDiscussionsEnabled: boolean;
  github: GithubLiveConfig | GithubMockConfig | null;
  secrets: null | {
    credentialKeys: WorkSourceSecretKeyring;
    identityKeys: WorkSourceSecretKeyring;
  };
}>;

export type WorkSourcePlatformConfig = Readonly<{
  appOrigin: string;
  platformEnabled: boolean;
  secrets: WorkSourceConfig["secrets"];
}>;

const flag = z.enum(["true", "false"]).optional();
const rolloutOwnerId = z.uuid();

function appOrigin(environment: WorkSourceEnvironment): string {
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
  const deployed = Boolean(environment.VERCEL_ENV) || environment.NODE_ENV === "production";
  if (deployed && url.protocol !== "https:") {
    throw new Error("Deployed work-source integrations require an HTTPS application origin.");
  }
  return url.origin;
}

function required(value: string | undefined, name: string, minimum = 1): string {
  const parsed = value?.trim();
  if (!parsed || parsed.length < minimum) throw new Error(`${name} is required.`);
  return parsed;
}

function ownerAllowlist(environment: WorkSourceEnvironment): ReadonlySet<string> | null {
  const value = environment.UREDAN_GITHUB_ROLLOUT_OWNER_IDS?.trim();
  if (!value) return null;
  const ids = value.split(",").map((entry) => rolloutOwnerId.parse(entry.trim()));
  if (ids.length > 25 || new Set(ids).size !== ids.length) {
    throw new Error("UREDAN_GITHUB_ROLLOUT_OWNER_IDS must contain at most 25 unique owner IDs.");
  }
  return new Set(ids);
}

export function resolveWorkSourcePlatformConfig(
  environment: WorkSourceEnvironment = process.env
): WorkSourcePlatformConfig {
  const origin = appOrigin(environment);
  const platformEnabled = flag.parse(environment.UREDAN_WORK_SOURCES_ENABLED) === "true";
  if (!platformEnabled) {
    return {
      appOrigin: origin,
      platformEnabled: false,
      secrets: null
    };
  }
  const secrets = {
    credentialKeys: parseWorkSourceKeyring({
      activeKeyVersion: environment.UREDAN_WORK_SOURCES_CREDENTIAL_ACTIVE_KEY,
      encodedKeys: environment.UREDAN_WORK_SOURCES_CREDENTIAL_KEYS,
      activeName: "UREDAN_WORK_SOURCES_CREDENTIAL_ACTIVE_KEY",
      keysName: "UREDAN_WORK_SOURCES_CREDENTIAL_KEYS"
    }),
    identityKeys: parseWorkSourceKeyring({
      activeKeyVersion: environment.UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY,
      encodedKeys: environment.UREDAN_WORK_SOURCES_IDENTITY_KEYS,
      activeName: "UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY",
      keysName: "UREDAN_WORK_SOURCES_IDENTITY_KEYS"
    })
  };
  return { appOrigin: origin, platformEnabled: true, secrets };
}

export function resolveWorkSourceConfig(
  environment: WorkSourceEnvironment = process.env
): WorkSourceConfig {
  const platform = resolveWorkSourcePlatformConfig(environment);
  const githubEnabled =
    platform.platformEnabled && flag.parse(environment.UREDAN_GITHUB_ENABLED) === "true";
  const githubDiscussionsEnabled =
    githubEnabled && flag.parse(environment.UREDAN_GITHUB_DISCUSSIONS_ENABLED) === "true";
  if (!platform.platformEnabled) {
    return {
      ...platform,
      githubEnabled: false,
      githubDiscussionsEnabled: false,
      github: null
    };
  }
  if (!githubEnabled) {
    return {
      ...platform,
      githubEnabled: false,
      githubDiscussionsEnabled: false,
      github: null
    };
  }
  const mode = z.enum(["mock", "live"]).parse(environment.UREDAN_GITHUB_MODE);
  const callbackUrl = new URL(GITHUB_CALLBACK_PATH, platform.appOrigin).toString();
  const webhookUrl = new URL(GITHUB_WEBHOOK_PATH, platform.appOrigin).toString();
  const deployed = Boolean(environment.VERCEL_ENV) || environment.NODE_ENV === "production";
  if (mode === "mock") {
    if (deployed)
      throw new Error("Mock GitHub integration is not allowed in deployed environments.");
    return {
      ...platform,
      githubEnabled: true,
      githubDiscussionsEnabled,
      github: { mode, appSlug: "uredan-local", callbackUrl, webhookUrl }
    };
  }
  const privateKey = required(
    environment.GITHUB_APP_PRIVATE_KEY,
    "GITHUB_APP_PRIVATE_KEY",
    64
  ).replace(/\\n/g, "\n");
  if (!privateKey.includes("BEGIN") || !privateKey.includes("PRIVATE KEY")) {
    throw new Error("GITHUB_APP_PRIVATE_KEY must be a PEM private key.");
  }
  return {
    ...platform,
    githubEnabled: true,
    githubDiscussionsEnabled,
    github: {
      mode,
      appId: z
        .string()
        .regex(/^[1-9]\d{0,19}$/)
        .parse(required(environment.GITHUB_APP_ID, "GITHUB_APP_ID")),
      appSlug: z
        .string()
        .regex(/^[a-z0-9-]{1,100}$/)
        .parse(required(environment.GITHUB_APP_SLUG, "GITHUB_APP_SLUG")),
      clientId: required(environment.GITHUB_APP_CLIENT_ID, "GITHUB_APP_CLIENT_ID", 8),
      clientSecret: required(environment.GITHUB_APP_CLIENT_SECRET, "GITHUB_APP_CLIENT_SECRET", 16),
      privateKey,
      webhookSecret: required(
        environment.GITHUB_APP_WEBHOOK_SECRET,
        "GITHUB_APP_WEBHOOK_SECRET",
        24
      ),
      callbackUrl,
      webhookUrl
    }
  };
}

export function resolveWorkSourceRolloutState(
  environment: WorkSourceEnvironment = process.env,
  ownerId?: string
): { enabled: boolean; available: boolean; discussionsAvailable: boolean } {
  const enabled = environment.UREDAN_WORK_SOURCES_ENABLED === "true";
  if (!enabled || environment.UREDAN_GITHUB_ENABLED !== "true") {
    return { enabled, available: false, discussionsAvailable: false };
  }
  try {
    const config = resolveWorkSourceConfig(environment);
    const allowlist = ownerAllowlist(environment);
    const availableToOwner =
      ownerId === undefined || allowlist === null || allowlist.has(rolloutOwnerId.parse(ownerId));
    const available = config.githubEnabled && availableToOwner;
    return {
      enabled: config.platformEnabled,
      available,
      discussionsAvailable: available && config.githubDiscussionsEnabled
    };
  } catch {
    return { enabled: true, available: false, discussionsAvailable: false };
  }
}
