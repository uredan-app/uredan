import { z } from "zod";

import {
  slackAppIdSchemaV1,
  slackEnterpriseIdSchemaV1,
  slackProviderContractFailV1,
  slackProviderInstanceV1,
  slackTeamIdSchemaV1,
  slackUserIdSchemaV1,
  type SlackAcceptedBotScopeV1
} from "./contract-v1";

/**
 * Stable installation identity: the Slack app plus the Enterprise organization
 * when present and the workspace for a workspace-level install. An
 * organization-wide install has no workspace and is a different installation
 * from any workspace-level install inside that organization.
 */
export const slackInstallationIdentitySchemaV1 = z
  .object({
    appId: slackAppIdSchemaV1,
    enterpriseId: slackEnterpriseIdSchemaV1.nullable(),
    teamId: slackTeamIdSchemaV1.nullable(),
    isEnterpriseInstall: z.boolean()
  })
  .strict()
  .refine(({ enterpriseId, teamId, isEnterpriseInstall }) =>
    isEnterpriseInstall ? enterpriseId !== null && teamId === null : teamId !== null
  );
export type SlackInstallationIdentityV1 = z.output<typeof slackInstallationIdentitySchemaV1>;

export function slackInstallationKeyV1(input: SlackInstallationIdentityV1): string {
  const identity = slackInstallationIdentitySchemaV1.parse(input);
  const parts = [slackProviderInstanceV1, "app", identity.appId];
  if (identity.enterpriseId) parts.push("enterprise", identity.enterpriseId);
  if (identity.teamId) parts.push("team", identity.teamId);
  return parts.join("/");
}

export const slackHealthStatesV1 = [
  "healthy",
  "degraded",
  "reauthorization_required",
  "revoked"
] as const;
export type SlackHealthV1 = (typeof slackHealthStatesV1)[number];

export const slackGranularStatesV1 = [
  "connecting",
  "permission_required",
  "stale",
  "disconnected"
] as const;
export type SlackGranularStateV1 = (typeof slackGranularStatesV1)[number];

export interface SlackInstallationStateV1 {
  readonly key: string;
  readonly identity: SlackInstallationIdentityV1;
  readonly botUserId: string;
  readonly grantedScopes: readonly SlackAcceptedBotScopeV1[];
  readonly health: SlackHealthV1;
}

export interface SlackUserBindingStateV1 {
  readonly id: string;
  readonly ownerId: string;
  readonly installationKey: string;
  readonly slackUserId: string;
  readonly health: SlackHealthV1;
}

/** Signed provider context of one shortcut or interaction. Never authority. */
export const slackInvocationIdentitySchemaV1 = z
  .object({
    appId: slackAppIdSchemaV1,
    enterpriseId: slackEnterpriseIdSchemaV1.nullable(),
    teamId: slackTeamIdSchemaV1.nullable(),
    isEnterpriseInstall: z.boolean(),
    userId: slackUserIdSchemaV1,
    /** The invoking user's home workspace when Slack supplies it. */
    userTeamId: slackTeamIdSchemaV1.nullable()
  })
  .strict();
export type SlackInvocationIdentityV1 = z.output<typeof slackInvocationIdentitySchemaV1>;

export function slackInvocationInstallationIdentityV1(
  invocation: SlackInvocationIdentityV1
): SlackInstallationIdentityV1 {
  const parsed = slackInvocationIdentitySchemaV1.parse(invocation);
  const identity = slackInstallationIdentitySchemaV1.safeParse({
    appId: parsed.appId,
    enterpriseId: parsed.enterpriseId,
    teamId: parsed.isEnterpriseInstall ? null : parsed.teamId,
    isEnterpriseInstall: parsed.isEnterpriseInstall
  });
  if (!identity.success) return slackProviderContractFailV1("invalid_identity");
  return identity.data;
}

export type SlackInvocationResolutionV1 =
  | { readonly kind: "authorized"; readonly ownerId: string; readonly bindingId: string }
  /** Installed, but this exact Slack user has not authorized a Uredan owner. */
  | { readonly kind: "authorization_required" }
  | { readonly kind: "not_installed" }
  | {
      readonly kind: "unavailable";
      readonly reason:
        | "capability_disabled"
        | "external_user"
        | "installation_unavailable"
        | "binding_unavailable";
    };

/**
 * Resolves a verified Slack invocation to at most one trusted Uredan owner.
 * The installer, the bot identity, and any other member's binding are never
 * consulted: only an exact installation-and-user binding authorizes data.
 */
export function resolveSlackInvocationPrincipalV1(input: {
  readonly invocation: SlackInvocationIdentityV1;
  readonly installation: SlackInstallationStateV1 | null;
  readonly binding: SlackUserBindingStateV1 | null;
  readonly captureEnabled: boolean;
}): SlackInvocationResolutionV1 {
  if (!input.captureEnabled) return { kind: "unavailable", reason: "capability_disabled" };
  const invocation = slackInvocationIdentitySchemaV1.parse(input.invocation);
  const key = slackInstallationKeyV1(slackInvocationInstallationIdentityV1(invocation));

  // A workspace-level install can prove only its own members. A Slack Connect
  // user from another workspace is never offered a binding through it.
  if (
    !invocation.isEnterpriseInstall &&
    invocation.userTeamId !== null &&
    invocation.userTeamId !== invocation.teamId
  ) {
    return { kind: "unavailable", reason: "external_user" };
  }
  if (!input.installation) return { kind: "not_installed" };
  if (input.installation.key !== key) return slackProviderContractFailV1("identity_mismatch");
  if (input.installation.health === "revoked") return { kind: "not_installed" };
  if (input.installation.health === "reauthorization_required") {
    return { kind: "unavailable", reason: "installation_unavailable" };
  }
  if (invocation.userId === input.installation.botUserId) {
    return slackProviderContractFailV1("invalid_identity");
  }
  if (!input.binding || input.binding.health === "revoked") {
    return { kind: "authorization_required" };
  }
  if (input.binding.installationKey !== key || input.binding.slackUserId !== invocation.userId) {
    return slackProviderContractFailV1("identity_mismatch");
  }
  if (input.binding.health === "reauthorization_required") {
    return { kind: "unavailable", reason: "binding_unavailable" };
  }
  return { kind: "authorized", ownerId: input.binding.ownerId, bindingId: input.binding.id };
}

export interface SlackVerifiedUserIdentityV1 {
  readonly userId: string;
  readonly teamId: string;
  readonly enterpriseId: string | null;
}

/**
 * Candidate installation keys for a Slack identity proven in the browser,
 * most specific first. The workspace install wins over an organization-wide
 * install for the same member.
 */
export function slackCandidateInstallationKeysV1(
  appId: string,
  identity: SlackVerifiedUserIdentityV1
): readonly string[] {
  const keys = [
    slackInstallationKeyV1({
      appId,
      enterpriseId: identity.enterpriseId,
      teamId: identity.teamId,
      isEnterpriseInstall: false
    })
  ];
  if (identity.enterpriseId) {
    keys.push(
      slackInstallationKeyV1({
        appId,
        enterpriseId: identity.enterpriseId,
        teamId: null,
        isEnterpriseInstall: true
      })
    );
  }
  return Object.freeze(keys);
}

export type SlackBindingDecisionV1 =
  | { readonly kind: "create"; readonly installationKey: string; readonly slackUserId: string }
  | { readonly kind: "already_bound"; readonly bindingId: string }
  /** The Slack user is bound to another Uredan owner; nothing is revealed. */
  | { readonly kind: "bound_elsewhere" }
  | { readonly kind: "not_installed" };

/**
 * Decides one Slack-user/Uredan-owner binding after both identities are
 * proven: the owner by the validated Uredan session that started the OAuth
 * transaction, the Slack user by Slack in that same transaction.
 */
export function decideSlackUserBindingV1(input: {
  readonly ownerId: string;
  readonly identity: SlackVerifiedUserIdentityV1;
  readonly installation: SlackInstallationStateV1 | null;
  readonly existingBinding: SlackUserBindingStateV1 | null;
  /** Set when reconnecting one exact binding. */
  readonly expected: { readonly installationKey: string; readonly slackUserId: string } | null;
}): SlackBindingDecisionV1 {
  slackUserIdSchemaV1.parse(input.identity.userId);
  if (!input.installation || input.installation.health === "revoked") {
    return { kind: "not_installed" };
  }
  const installation = input.installation.identity;
  const matchesInstallation = installation.isEnterpriseInstall
    ? input.identity.enterpriseId === installation.enterpriseId
    : input.identity.teamId === installation.teamId &&
      input.identity.enterpriseId === installation.enterpriseId;
  if (!matchesInstallation) return slackProviderContractFailV1("wrong_workspace");
  if (
    input.expected &&
    (input.expected.installationKey !== input.installation.key ||
      input.expected.slackUserId !== input.identity.userId)
  ) {
    return slackProviderContractFailV1("wrong_workspace");
  }
  if (input.identity.userId === input.installation.botUserId) {
    return slackProviderContractFailV1("invalid_identity");
  }
  const existing = input.existingBinding;
  if (existing && existing.health !== "revoked") {
    if (
      existing.installationKey !== input.installation.key ||
      existing.slackUserId !== input.identity.userId
    ) {
      return slackProviderContractFailV1("identity_mismatch");
    }
    return existing.ownerId === input.ownerId
      ? { kind: "already_bound", bindingId: existing.id }
      : { kind: "bound_elsewhere" };
  }
  return {
    kind: "create",
    installationKey: input.installation.key,
    slackUserId: input.identity.userId
  };
}

export type SlackInstallationMergeV1 =
  | { readonly kind: "created" }
  | { readonly kind: "reinstalled" }
  | { readonly kind: "upgraded"; readonly addedScopes: readonly SlackAcceptedBotScopeV1[] }
  | { readonly kind: "refreshed" };

/**
 * Reinstall and upgrade always merge into the same installation key. Slack
 * scopes are cumulative, so the provider-reported grant replaces the stored
 * one; a narrower report is honest current state, not a local shrink.
 */
export function mergeSlackInstallationV1(
  existing: SlackInstallationStateV1 | null,
  incoming: {
    readonly key: string;
    readonly botUserId: string;
    readonly grantedScopes: readonly SlackAcceptedBotScopeV1[];
  }
): SlackInstallationMergeV1 {
  if (!existing) return { kind: "created" };
  if (existing.key !== incoming.key) return slackProviderContractFailV1("identity_mismatch");
  if (existing.health === "revoked" || existing.botUserId !== incoming.botUserId) {
    return { kind: "reinstalled" };
  }
  const addedScopes = incoming.grantedScopes.filter(
    (scope) => !existing.grantedScopes.includes(scope)
  );
  return addedScopes.length > 0
    ? { kind: "upgraded", addedScopes: Object.freeze(addedScopes) }
    : { kind: "refreshed" };
}

export type SlackHealthImpactScopeV1 = "installation" | "binding" | "source" | "transient";

export interface SlackHealthImpactV1 {
  readonly scope: SlackHealthImpactScopeV1;
  readonly health: SlackHealthV1;
  readonly state: SlackGranularStateV1 | null;
  /** Static reason code safe for allowlisted telemetry and Settings copy. */
  readonly reason: string;
}

const slackProviderErrorImpactsV1: Readonly<Record<string, SlackHealthImpactV1>> = Object.freeze({
  token_revoked: {
    scope: "installation",
    health: "revoked",
    state: "disconnected",
    reason: "token_revoked"
  },
  app_uninstalled: {
    scope: "installation",
    health: "revoked",
    state: "disconnected",
    reason: "app_uninstalled"
  },
  invalid_auth: {
    scope: "installation",
    health: "reauthorization_required",
    state: null,
    reason: "invalid_auth"
  },
  not_authed: {
    scope: "installation",
    health: "reauthorization_required",
    state: null,
    reason: "invalid_auth"
  },
  token_expired: {
    scope: "installation",
    health: "reauthorization_required",
    state: null,
    reason: "token_expired"
  },
  invalid_refresh_token: {
    scope: "installation",
    health: "reauthorization_required",
    state: null,
    reason: "token_expired"
  },
  team_access_not_granted: {
    scope: "installation",
    health: "reauthorization_required",
    state: null,
    reason: "team_access_not_granted"
  },
  org_login_required: {
    scope: "installation",
    health: "reauthorization_required",
    state: null,
    reason: "org_login_required"
  },
  missing_scope: {
    scope: "installation",
    health: "degraded",
    state: "permission_required",
    reason: "missing_scope"
  },
  account_inactive: {
    scope: "binding",
    health: "revoked",
    state: "disconnected",
    reason: "account_inactive"
  },
  user_not_found: {
    scope: "binding",
    health: "revoked",
    state: "disconnected",
    reason: "account_inactive"
  },
  channel_not_found: {
    scope: "source",
    health: "degraded",
    state: "stale",
    reason: "source_unavailable"
  },
  not_in_channel: {
    scope: "source",
    health: "degraded",
    state: "stale",
    reason: "source_unavailable"
  },
  message_not_found: {
    scope: "source",
    health: "degraded",
    state: "stale",
    reason: "source_unavailable"
  },
  ratelimited: {
    scope: "transient",
    health: "degraded",
    state: null,
    reason: "rate_limited"
  }
});

const transientProviderImpactV1: SlackHealthImpactV1 = Object.freeze({
  scope: "transient",
  health: "degraded",
  state: null,
  reason: "provider_unavailable"
});

/**
 * Maps a Slack Web API error code to the scope it can prove. Source-level and
 * transient failures never change installation or binding health, and none of
 * these outcomes claims a Slack object was deleted.
 */
export function slackHealthImpactFromProviderErrorV1(errorCode: unknown): SlackHealthImpactV1 {
  if (typeof errorCode !== "string" || !Object.hasOwn(slackProviderErrorImpactsV1, errorCode)) {
    return transientProviderImpactV1;
  }
  return slackProviderErrorImpactsV1[errorCode]!;
}

export interface SlackInstallationRevocationPlanV1 {
  readonly alreadyRevoked: boolean;
  readonly purgeBotCredential: true;
  readonly revokeDependentBindings: true;
  readonly purgePendingCaptureProjections: true;
  readonly preserveLocalTasksAndSourceLinks: true;
  readonly mutateSlackObjects: false;
}

/**
 * Workspace uninstall or bot-token revocation. Idempotent: repeating it after
 * a prior purge changes nothing further. It never deletes a Uredan task or
 * Slack message.
 */
export function planSlackInstallationRevocationV1(
  installation: Pick<SlackInstallationStateV1, "health"> | null
): SlackInstallationRevocationPlanV1 {
  return Object.freeze({
    alreadyRevoked: installation === null || installation.health === "revoked",
    purgeBotCredential: true,
    revokeDependentBindings: true,
    purgePendingCaptureProjections: true,
    preserveLocalTasksAndSourceLinks: true,
    mutateSlackObjects: false
  });
}

export interface SlackBindingDisconnectPlanV1 {
  readonly purgeBinding: true;
  /**
   * Only when no other Uredan owner still depends on the installation may its
   * credential be purged and remotely revoked. A shared install is never
   * removed for other members as a side effect of one owner's disconnect.
   */
  readonly purgeInstallationCredential: boolean;
  readonly remoteRevocation: "auth_revoke" | "none";
  readonly preserveLocalTasksAndSourceLinks: true;
  readonly mutateSlackObjects: false;
}

export function planSlackBindingDisconnectV1(input: {
  readonly installationHealth: SlackHealthV1;
  /** Active bindings for the installation, including the one disconnecting. */
  readonly activeBindingCount: number;
}): SlackBindingDisconnectPlanV1 {
  if (!Number.isInteger(input.activeBindingCount) || input.activeBindingCount < 0) {
    return slackProviderContractFailV1("invalid_request");
  }
  const lastBinding = input.activeBindingCount <= 1;
  return Object.freeze({
    purgeBinding: true,
    purgeInstallationCredential: lastBinding,
    remoteRevocation:
      lastBinding && input.installationHealth !== "revoked" ? "auth_revoke" : "none",
    preserveLocalTasksAndSourceLinks: true,
    mutateSlackObjects: false
  });
}

/**
 * Interprets a best-effort `auth.revoke` result. Errors proving the token is
 * already unusable count as revoked; everything else stays unconfirmed and
 * Settings explains the Slack app-management path.
 */
export function slackRemoteRevocationOutcomeV1(response: unknown): "revoked" | "unconfirmed" {
  if (response === null || typeof response !== "object") return "unconfirmed";
  const body = response as { ok?: unknown; revoked?: unknown; error?: unknown };
  if (body.ok === true && body.revoked === true) return "revoked";
  if (
    body.ok === false &&
    typeof body.error === "string" &&
    ["invalid_auth", "not_authed", "token_revoked", "account_inactive"].includes(body.error)
  ) {
    return "revoked";
  }
  return "unconfirmed";
}
