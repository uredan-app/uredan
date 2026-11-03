import { z } from "zod";

import {
  evaluateSlackBotGrantV1,
  parseSlackScopeListV1,
  slackAppIdSchemaV1,
  slackDisplayLabelV1,
  slackEnterpriseIdSchemaV1,
  slackIdentityUserScopesV1,
  slackProviderContractFailV1,
  slackRequestedBotScopesV1,
  slackTeamIdSchemaV1,
  slackUserIdSchemaV1,
  type SlackEnabledCapabilitiesV1,
  type SlackGrantEvaluationV1
} from "./contract-v1";
import {
  slackInstallationIdentitySchemaV1,
  slackInstallationKeyV1,
  type SlackInstallationIdentityV1,
  type SlackVerifiedUserIdentityV1
} from "./installation-v1";

export const slackOAuthOriginV1 = "https://slack.com" as const;
export const slackInstallAuthorizePathV1 = "/oauth/v2/authorize" as const;
export const slackIdentityAuthorizePathV1 = "/openid/connect/authorize" as const;

/**
 * The exact Slack Web API methods the installation and binding foundation may
 * call. Capture, mention, and publication methods belong to their own slices.
 */
export const slackAdministrationOperationAllowlistV1 = Object.freeze([
  Object.freeze({
    id: "oauth_v2_access" as const,
    method: "POST" as const,
    url: "https://slack.com/api/oauth.v2.access" as const
  }),
  Object.freeze({
    id: "openid_connect_token" as const,
    method: "POST" as const,
    url: "https://slack.com/api/openid.connect.token" as const
  }),
  Object.freeze({
    id: "openid_connect_user_info" as const,
    method: "POST" as const,
    url: "https://slack.com/api/openid.connect.userInfo" as const
  }),
  Object.freeze({
    id: "auth_test" as const,
    method: "POST" as const,
    url: "https://slack.com/api/auth.test" as const
  }),
  Object.freeze({
    id: "auth_revoke" as const,
    method: "POST" as const,
    url: "https://slack.com/api/auth.revoke" as const
  })
]);
export type SlackAdministrationOperationIdV1 =
  (typeof slackAdministrationOperationAllowlistV1)[number]["id"];

export function slackAdministrationOperationV1(id: SlackAdministrationOperationIdV1) {
  const operation = slackAdministrationOperationAllowlistV1.find((entry) => entry.id === id);
  if (!operation) return slackProviderContractFailV1("invalid_request");
  return operation;
}

/**
 * A provider credential that redacts itself when stringified or serialized,
 * so an accidental log line or JSON body never contains the token.
 */
export class SlackCredentialV1 {
  readonly #value: string;

  constructor(value: string) {
    this.#value = value;
  }

  reveal(): string {
    return this.#value;
  }

  toString(): string {
    return "[redacted]";
  }

  toJSON(): string {
    return "[redacted]";
  }

  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return "SlackCredentialV1 [redacted]";
  }
}

const opaqueStatePattern = /^[A-Za-z0-9_-]{43}$/;
const clientIdPattern = /^[0-9]{6,20}\.[0-9]{6,20}$/;
const botTokenPattern = /^(?:xoxe\.)?xoxb-[A-Za-z0-9-]{10,500}$/;
const refreshTokenPattern = /^xoxe-[0-9]-[A-Za-z0-9-]{10,500}$/;
const userTokenPattern = /^xoxp-[A-Za-z0-9-]{10,500}$/;

function exactRedirectUri(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return slackProviderContractFailV1("invalid_configuration");
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.toString() !== value
  ) {
    return slackProviderContractFailV1("invalid_configuration");
  }
  return value;
}

function assertClientAndState(clientId: string, state: string) {
  if (!clientIdPattern.test(clientId)) return slackProviderContractFailV1("invalid_configuration");
  if (!opaqueStatePattern.test(state)) return slackProviderContractFailV1("invalid_request");
}

/**
 * Builds the install or upgrade consent URL. User scopes are always empty:
 * installing never grants Uredan a token for the installer.
 */
export function createSlackInstallAuthorizationUrlV1(input: {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly state: string;
  readonly enabled: SlackEnabledCapabilitiesV1;
  /** Pins a reconnect or upgrade to the exact workspace. */
  readonly teamId?: string | null;
}): string {
  assertClientAndState(input.clientId, input.state);
  const url = new URL(slackInstallAuthorizePathV1, slackOAuthOriginV1);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("scope", slackRequestedBotScopesV1(input.enabled).join(","));
  url.searchParams.set("user_scope", "");
  url.searchParams.set("redirect_uri", exactRedirectUri(input.redirectUri));
  url.searchParams.set("state", input.state);
  if (input.teamId) url.searchParams.set("team", slackTeamIdSchemaV1.parse(input.teamId));
  return url.toString();
}

/**
 * Builds the Sign in with Slack request that proves one Slack user for an
 * individual Uredan binding. It requests only `openid`.
 */
export function createSlackIdentityAuthorizationUrlV1(input: {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly state: string;
  readonly nonce: string;
  readonly teamId?: string | null;
}): string {
  assertClientAndState(input.clientId, input.state);
  if (!opaqueStatePattern.test(input.nonce)) return slackProviderContractFailV1("invalid_request");
  const url = new URL(slackIdentityAuthorizePathV1, slackOAuthOriginV1);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", slackIdentityUserScopesV1.join(" "));
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", exactRedirectUri(input.redirectUri));
  url.searchParams.set("state", input.state);
  url.searchParams.set("nonce", input.nonce);
  if (input.teamId) url.searchParams.set("team", slackTeamIdSchemaV1.parse(input.teamId));
  return url.toString();
}

export type SlackOAuthCallbackV1 =
  | { readonly kind: "code"; readonly state: string; readonly code: string }
  | { readonly kind: "cancelled"; readonly state: string }
  | { readonly kind: "error"; readonly state: string };

/**
 * Parses an OAuth return. Exactly one of `code` or `error` is accepted, and
 * the provider error text is reduced to a static outcome.
 */
export function parseSlackOAuthCallbackV1(query: {
  readonly state: string | null;
  readonly code: string | null;
  readonly error: string | null;
}): SlackOAuthCallbackV1 {
  if (!query.state || !opaqueStatePattern.test(query.state)) {
    return slackProviderContractFailV1("invalid_request");
  }
  if (Boolean(query.code) === Boolean(query.error)) {
    return slackProviderContractFailV1("invalid_request");
  }
  if (query.error) {
    return query.error === "access_denied"
      ? { kind: "cancelled", state: query.state }
      : { kind: "error", state: query.state };
  }
  if (!/^[A-Za-z0-9._-]{8,512}$/.test(query.code!)) {
    return slackProviderContractFailV1("invalid_request");
  }
  return { kind: "code", state: query.state, code: query.code! };
}

const providerErrorSchema = z
  .object({ ok: z.literal(false), error: z.string().regex(/^[a-z][a-z0-9_]{0,79}$/) })
  .loose();

/** Reduces an `ok: false` body to Slack's static error code, or null. */
export function slackProviderErrorCodeV1(body: unknown): string | null {
  const parsed = providerErrorSchema.safeParse(body);
  return parsed.success ? parsed.data.error : null;
}

const namedSlackObject = <T extends z.ZodType<string>>(id: T) =>
  z.object({ id, name: z.unknown().optional() }).loose();

const botAccessResponseSchema = z
  .object({
    ok: z.literal(true),
    app_id: slackAppIdSchemaV1,
    token_type: z.literal("bot"),
    access_token: z.string().regex(botTokenPattern),
    scope: z.string(),
    bot_user_id: slackUserIdSchemaV1,
    team: namedSlackObject(slackTeamIdSchemaV1).nullable().optional(),
    enterprise: namedSlackObject(slackEnterpriseIdSchemaV1).nullable().optional(),
    is_enterprise_install: z.boolean(),
    refresh_token: z.string().regex(refreshTokenPattern).optional(),
    expires_in: z
      .number()
      .int()
      .positive()
      .max(7 * 24 * 60 * 60)
      .optional()
  })
  .loose()
  .refine(
    ({ refresh_token, expires_in }) => (refresh_token === undefined) === (expires_in === undefined)
  );

const authedUserSchema = z
  .object({
    id: slackUserIdSchemaV1,
    scope: z.string().optional(),
    access_token: z.unknown().optional(),
    token_type: z.unknown().optional()
  })
  .loose();

export interface SlackBotCredentialGrantV1 {
  readonly accessToken: SlackCredentialV1;
  readonly refreshToken: SlackCredentialV1 | null;
  /** Absolute expiry for a rotating token; null for a non-expiring token. */
  readonly expiresAt: Date | null;
}

export interface SlackInstallationGrantV1 {
  readonly identity: SlackInstallationIdentityV1;
  readonly key: string;
  readonly workspaceLabel: string;
  readonly botUserId: string;
  readonly grant: SlackGrantEvaluationV1;
  readonly credential: SlackBotCredentialGrantV1;
  /** The Slack user who completed the install; bound only to that session's owner. */
  readonly authorizingUserId: string;
}

function projectBotAccess(
  body: unknown,
  expectedAppId: string,
  now: Date
): {
  readonly parsed: z.output<typeof botAccessResponseSchema>;
  readonly identity: SlackInstallationIdentityV1;
  readonly credential: SlackBotCredentialGrantV1;
} {
  if (slackProviderErrorCodeV1(body)) return slackProviderContractFailV1("provider_rejected");
  const parsed = botAccessResponseSchema.safeParse(body);
  if (!parsed.success) return slackProviderContractFailV1("invalid_response");
  if (parsed.data.app_id !== expectedAppId) {
    return slackProviderContractFailV1("identity_mismatch");
  }
  const identity = slackInstallationIdentitySchemaV1.safeParse({
    appId: parsed.data.app_id,
    enterpriseId: parsed.data.enterprise?.id ?? null,
    teamId: parsed.data.is_enterprise_install ? null : (parsed.data.team?.id ?? null),
    isEnterpriseInstall: parsed.data.is_enterprise_install
  });
  if (!identity.success) return slackProviderContractFailV1("invalid_identity");
  return {
    parsed: parsed.data,
    identity: identity.data,
    credential: Object.freeze({
      accessToken: new SlackCredentialV1(parsed.data.access_token),
      refreshToken: parsed.data.refresh_token
        ? new SlackCredentialV1(parsed.data.refresh_token)
        : null,
      expiresAt:
        parsed.data.expires_in === undefined
          ? null
          : new Date(now.getTime() + parsed.data.expires_in * 1_000)
    })
  };
}

/**
 * Projects an `oauth.v2.access` install, reinstall, or upgrade response. The
 * raw body is discarded by the caller after this returns.
 */
export function projectSlackInstallationAccessResponseV1(
  body: unknown,
  options: {
    readonly appId: string;
    readonly enabled: SlackEnabledCapabilitiesV1;
    readonly now: Date;
    /** Required workspace when reconnecting or upgrading an exact installation. */
    readonly expectedKey?: string | null;
  }
): SlackInstallationGrantV1 {
  const { parsed, identity, credential } = projectBotAccess(body, options.appId, options.now);
  const key = slackInstallationKeyV1(identity);
  if (options.expectedKey && options.expectedKey !== key) {
    return slackProviderContractFailV1("wrong_workspace");
  }
  const authedUser = authedUserSchema.safeParse((body as { authed_user?: unknown }).authed_user);
  if (!authedUser.success) return slackProviderContractFailV1("invalid_response");
  // Install requests no user scope, so a user token here is broader than the
  // accepted contract and the grant is rejected rather than stored.
  if (
    authedUser.data.access_token !== undefined ||
    (authedUser.data.scope !== undefined && authedUser.data.scope.trim() !== "")
  ) {
    return slackProviderContractFailV1("unexpected_scope");
  }
  if (authedUser.data.id === parsed.bot_user_id) {
    return slackProviderContractFailV1("invalid_identity");
  }
  const grant = evaluateSlackBotGrantV1(parseSlackScopeListV1(parsed.scope), options.enabled);
  const label = identity.isEnterpriseInstall ? parsed.enterprise?.name : parsed.team?.name;
  return Object.freeze({
    identity,
    key,
    workspaceLabel: slackDisplayLabelV1(label, "Slack workspace"),
    botUserId: parsed.bot_user_id,
    grant,
    credential,
    authorizingUserId: authedUser.data.id
  });
}

/**
 * Projects a token-rotation refresh. The refreshed grant must belong to the
 * exact same installation and bot; anything else is an identity mismatch.
 */
export function projectSlackTokenRotationResponseV1(
  body: unknown,
  options: {
    readonly appId: string;
    readonly enabled: SlackEnabledCapabilitiesV1;
    readonly now: Date;
    readonly installationKey: string;
    readonly botUserId: string;
  }
): { readonly credential: SlackBotCredentialGrantV1; readonly grant: SlackGrantEvaluationV1 } {
  const { parsed, identity, credential } = projectBotAccess(body, options.appId, options.now);
  if (
    slackInstallationKeyV1(identity) !== options.installationKey ||
    parsed.bot_user_id !== options.botUserId
  ) {
    return slackProviderContractFailV1("identity_mismatch");
  }
  if (!credential.refreshToken || !credential.expiresAt) {
    return slackProviderContractFailV1("invalid_response");
  }
  return Object.freeze({
    credential,
    grant: evaluateSlackBotGrantV1(parseSlackScopeListV1(parsed.scope), options.enabled)
  });
}

const identityTokenResponseSchema = z
  .object({
    ok: z.literal(true),
    access_token: z.string().regex(userTokenPattern),
    token_type: z.literal("Bearer")
  })
  .loose();

/** Projects the one-use user token from `openid.connect.token`. */
export function projectSlackIdentityTokenResponseV1(body: unknown): SlackCredentialV1 {
  if (slackProviderErrorCodeV1(body)) return slackProviderContractFailV1("provider_rejected");
  const parsed = identityTokenResponseSchema.safeParse(body);
  if (!parsed.success) return slackProviderContractFailV1("invalid_response");
  return new SlackCredentialV1(parsed.data.access_token);
}

const userInfoResponseSchema = z
  .object({
    ok: z.literal(true),
    sub: slackUserIdSchemaV1,
    "https://slack.com/user_id": slackUserIdSchemaV1,
    "https://slack.com/team_id": slackTeamIdSchemaV1,
    "https://slack.com/enterprise_id": slackEnterpriseIdSchemaV1.optional(),
    "https://slack.com/team_name": z.unknown().optional()
  })
  .loose();

/**
 * Projects `openid.connect.userInfo` to immutable identity only. Name, email,
 * avatar, and every other profile claim are discarded.
 */
export function projectSlackIdentityUserInfoV1(body: unknown): SlackVerifiedUserIdentityV1 & {
  readonly workspaceLabel: string;
} {
  if (slackProviderErrorCodeV1(body)) return slackProviderContractFailV1("provider_rejected");
  const parsed = userInfoResponseSchema.safeParse(body);
  if (!parsed.success) return slackProviderContractFailV1("invalid_response");
  if (parsed.data.sub !== parsed.data["https://slack.com/user_id"]) {
    return slackProviderContractFailV1("invalid_identity");
  }
  return Object.freeze({
    userId: parsed.data["https://slack.com/user_id"],
    teamId: parsed.data["https://slack.com/team_id"],
    enterpriseId: parsed.data["https://slack.com/enterprise_id"] ?? null,
    workspaceLabel: slackDisplayLabelV1(
      parsed.data["https://slack.com/team_name"],
      "Slack workspace"
    )
  });
}

const authTestResponseSchema = z
  .object({
    ok: z.literal(true),
    team_id: slackTeamIdSchemaV1.optional(),
    // Slack reports an empty string outside Enterprise Grid.
    enterprise_id: z.preprocess(
      (value) => (value === "" ? undefined : value),
      slackEnterpriseIdSchemaV1.optional()
    ),
    user_id: slackUserIdSchemaV1,
    is_enterprise_install: z.boolean().optional()
  })
  .loose();

export type SlackInstallationProbeV1 =
  | { readonly kind: "healthy" }
  | { readonly kind: "identity_changed" }
  | { readonly kind: "provider_error"; readonly errorCode: string | null };

/**
 * Interprets an `auth.test` health probe with the bot token. A different bot
 * user means the original bot was removed and must be reinstalled.
 */
export function projectSlackInstallationProbeV1(
  body: unknown,
  installation: { readonly identity: SlackInstallationIdentityV1; readonly botUserId: string }
): SlackInstallationProbeV1 {
  const errorCode = slackProviderErrorCodeV1(body);
  if (errorCode) return { kind: "provider_error", errorCode };
  const parsed = authTestResponseSchema.safeParse(body);
  if (!parsed.success) return { kind: "provider_error", errorCode: null };
  const identity = installation.identity;
  if (
    parsed.data.user_id !== installation.botUserId ||
    (parsed.data.enterprise_id ?? null) !== identity.enterpriseId ||
    (!identity.isEnterpriseInstall && parsed.data.team_id !== identity.teamId)
  ) {
    return { kind: "identity_changed" };
  }
  return { kind: "healthy" };
}
