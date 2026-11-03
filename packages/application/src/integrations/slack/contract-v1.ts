import { z } from "zod";

export const slackProviderIdV1 = "slack" as const;
export const slackProviderInstanceV1 = "slack.com" as const;

/**
 * Independent default-off gates accepted by ADR 0049. Lists has a reserved
 * gate so that `lists:write` can never be requested through another switch,
 * but it has no accepted capability until #410.
 */
export const slackGateNamesV1 = {
  platform: "UREDAN_SLACK_PLATFORM_ENABLED",
  provider: "UREDAN_SLACK_ENABLED",
  capture: "UREDAN_SLACK_CAPTURE_ENABLED",
  mentions: "UREDAN_SLACK_MENTIONS_ENABLED",
  publish: "UREDAN_SLACK_PUBLISH_ENABLED",
  lists: "UREDAN_SLACK_LISTS_ENABLED",
  rolloutOwners: "UREDAN_SLACK_ROLLOUT_OWNER_IDS"
} as const;

export const slackCapabilityIdsV1 = [
  "selected_message_capture",
  "app_mention_observation",
  "reviewed_post",
  "list_projection"
] as const;
export type SlackCapabilityIdV1 = (typeof slackCapabilityIdsV1)[number];

/**
 * The one bot scope each capability adds. Selected-message capture is the
 * mandatory base grant and uses only `commands`.
 */
export const slackCapabilityBotScopeV1 = Object.freeze({
  selected_message_capture: "commands",
  app_mention_observation: "app_mentions:read",
  reviewed_post: "chat:write",
  list_projection: "lists:write"
} as const satisfies Record<SlackCapabilityIdV1, string>);

export const slackCaptureBotScopesV1 = Object.freeze(["commands"] as const);
export const slackOptionalBotScopesV1 = Object.freeze([
  "app_mentions:read",
  "chat:write",
  "lists:write"
] as const);
export const slackAcceptedBotScopesV1 = Object.freeze([
  ...slackCaptureBotScopesV1,
  ...slackOptionalBotScopesV1
] as const);
export type SlackAcceptedBotScopeV1 = (typeof slackAcceptedBotScopesV1)[number];

/**
 * Individual Slack-user/Uredan-owner binding proves the Slack user through
 * Sign in with Slack. `openid` grants identity claims only; the resulting user
 * token is used once for `openid.connect.userInfo` and never retained.
 */
export const slackIdentityUserScopesV1 = Object.freeze(["openid"] as const);

/**
 * Scopes Uredan must never request or accept for capture, mentions, or the
 * first publication contract. A grant containing one is rejected rather than
 * silently stored.
 */
export const slackExcludedScopesV1 = Object.freeze([
  "channels:history",
  "groups:history",
  "im:history",
  "mpim:history",
  "channels:read",
  "groups:read",
  "im:read",
  "mpim:read",
  "search:read",
  "files:read",
  "reactions:read",
  "users:read",
  "users:read.email",
  "users.profile:read",
  "chat:write.public",
  "chat:write.customize",
  "incoming-webhook"
] as const);

export const slackProviderContractErrorCodesV1 = [
  "invalid_configuration",
  "invalid_request",
  "invalid_signature",
  "stale_request",
  "invalid_response",
  "invalid_identity",
  "identity_mismatch",
  "wrong_workspace",
  "missing_scope",
  "unexpected_scope",
  "provider_rejected"
] as const;
export type SlackProviderContractErrorCodeV1 = (typeof slackProviderContractErrorCodesV1)[number];

/**
 * Carries only a static code. Provider bodies, identifiers, and tokens are
 * never attached, so the error is safe to pass to allowlisted telemetry.
 */
export class SlackProviderContractErrorV1 extends Error {
  constructor(readonly code: SlackProviderContractErrorCodeV1) {
    super("Slack provider contract validation failed.");
    this.name = "SlackProviderContractErrorV1";
  }
}

export function slackProviderContractFailV1(code: SlackProviderContractErrorCodeV1): never {
  throw new SlackProviderContractErrorV1(code);
}

// Slack object IDs are opaque uppercase alphanumerics with a type prefix.
const slackIdBody = "[A-Z0-9]{2,30}";
export const slackAppIdSchemaV1 = z.string().regex(new RegExp(`^A${slackIdBody}$`));
export const slackTeamIdSchemaV1 = z.string().regex(new RegExp(`^T${slackIdBody}$`));
export const slackEnterpriseIdSchemaV1 = z.string().regex(new RegExp(`^E${slackIdBody}$`));
export const slackUserIdSchemaV1 = z.string().regex(new RegExp(`^[UW]${slackIdBody}$`));
export const slackBotIdSchemaV1 = z.string().regex(new RegExp(`^B${slackIdBody}$`));

export function containsUnsafeSlackTextCodePointV1(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0)!;
    if (
      codePoint <= 0x1f ||
      codePoint === 0x7f ||
      (codePoint >= 0x202a && codePoint <= 0x202e) ||
      (codePoint >= 0x2066 && codePoint <= 0x2069)
    ) {
      return true;
    }
  }
  return false;
}

/** Bounded untrusted presentation label; never identity. */
export function slackDisplayLabelV1(value: unknown, fallback: string, maximumLength = 100): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (
    !trimmed ||
    trimmed.length > maximumLength ||
    containsUnsafeSlackTextCodePointV1(trimmed) ||
    /[<>]/.test(trimmed)
  ) {
    return fallback;
  }
  return trimmed;
}

export interface SlackEnabledCapabilitiesV1 {
  readonly mentions: boolean;
  readonly publish: boolean;
  readonly lists: boolean;
}

export const slackCaptureOnlyCapabilitiesV1: SlackEnabledCapabilitiesV1 = Object.freeze({
  mentions: false,
  publish: false,
  lists: false
});

/**
 * Exact bot scopes for one install or upgrade request. Optional scopes are
 * requested only when their named capability is enabled.
 */
export function slackRequestedBotScopesV1(
  enabled: SlackEnabledCapabilitiesV1
): readonly SlackAcceptedBotScopeV1[] {
  return Object.freeze([
    "commands",
    ...(enabled.mentions ? (["app_mentions:read"] as const) : []),
    ...(enabled.publish ? (["chat:write"] as const) : []),
    ...(enabled.lists ? (["lists:write"] as const) : [])
  ]);
}

const slackScopeTokenPattern = /^[a-z][a-z0-9_.-]*(?::[a-z][a-z0-9_.-]*)*$/;

/** Parses Slack's comma-separated scope list without trusting its order. */
export function parseSlackScopeListV1(value: unknown): readonly string[] {
  if (typeof value !== "string" || value.length > 4_096) {
    return slackProviderContractFailV1("invalid_response");
  }
  if (value.trim() === "") return Object.freeze([]);
  const scopes = value.split(",").map((scope) => scope.trim());
  if (scopes.some((scope) => !slackScopeTokenPattern.test(scope) || scope.length > 100)) {
    return slackProviderContractFailV1("invalid_response");
  }
  return Object.freeze([...new Set(scopes)].sort());
}

export interface SlackGrantEvaluationV1 {
  /** Accepted scopes Slack reports as granted, in canonical order. */
  readonly grantedScopes: readonly SlackAcceptedBotScopeV1[];
  /** Capabilities that are both enabled and granted. */
  readonly availableCapabilities: readonly SlackCapabilityIdV1[];
  /** Enabled optional capabilities whose scope has not been granted yet. */
  readonly permissionRequired: readonly SlackCapabilityIdV1[];
  /**
   * Optional scopes still on the token although their capability is off.
   * Slack scopes are additive, so Settings must disclose the reinstall or
   * workspace-side revocation needed to remove them.
   */
  readonly retainedUnusedScopes: readonly SlackAcceptedBotScopeV1[];
}

/**
 * Validates a provider-reported bot grant. A grant without `commands`, or
 * carrying any scope outside the accepted set, is rejected so an install can
 * never silently store broader authority.
 */
export function evaluateSlackBotGrantV1(
  grantedScopes: readonly string[],
  enabled: SlackEnabledCapabilitiesV1
): SlackGrantEvaluationV1 {
  const accepted = new Set<string>(slackAcceptedBotScopesV1);
  if (grantedScopes.some((scope) => !accepted.has(scope))) {
    return slackProviderContractFailV1("unexpected_scope");
  }
  if (!grantedScopes.includes("commands")) {
    return slackProviderContractFailV1("missing_scope");
  }
  const granted = slackAcceptedBotScopesV1.filter((scope) => grantedScopes.includes(scope));
  const optional = [
    ["app_mention_observation", enabled.mentions],
    ["reviewed_post", enabled.publish],
    ["list_projection", enabled.lists]
  ] as const;
  const availableCapabilities: SlackCapabilityIdV1[] = ["selected_message_capture"];
  const permissionRequired: SlackCapabilityIdV1[] = [];
  const retainedUnusedScopes: SlackAcceptedBotScopeV1[] = [];
  for (const [capability, isEnabled] of optional) {
    const scope = slackCapabilityBotScopeV1[capability];
    const isGranted = granted.includes(scope);
    if (isEnabled && isGranted) availableCapabilities.push(capability);
    if (isEnabled && !isGranted) permissionRequired.push(capability);
    if (!isEnabled && isGranted) retainedUnusedScopes.push(scope);
  }
  return Object.freeze({
    grantedScopes: Object.freeze(granted),
    availableCapabilities: Object.freeze(availableCapabilities),
    permissionRequired: Object.freeze(permissionRequired),
    retainedUnusedScopes: Object.freeze(retainedUnusedScopes)
  });
}
