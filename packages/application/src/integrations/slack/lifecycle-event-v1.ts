import { z } from "zod";

import {
  slackAppIdSchemaV1,
  slackEnterpriseIdSchemaV1,
  slackProviderContractFailV1,
  slackTeamIdSchemaV1,
  slackUserIdSchemaV1
} from "./contract-v1";
import {
  slackInstallationIdentitySchemaV1,
  slackInstallationKeyV1,
  type SlackInstallationIdentityV1
} from "./installation-v1";

/**
 * Installation lifecycle events need no OAuth scope. They are verified
 * deduplicated hints; no message, channel, or history event is accepted here.
 */
export const slackLifecycleEventTypesV1 = ["app_uninstalled", "tokens_revoked"] as const;

const eventIdSchema = z.string().regex(/^Ev[A-Z0-9]{6,40}$/);

const urlVerificationSchema = z
  .object({
    type: z.literal("url_verification"),
    challenge: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/)
  })
  .loose();

const eventCallbackSchema = z
  .object({
    type: z.literal("event_callback"),
    api_app_id: slackAppIdSchemaV1,
    team_id: slackTeamIdSchemaV1.optional(),
    enterprise_id: z.preprocess(
      (value) => (value === "" || value === null ? undefined : value),
      slackEnterpriseIdSchemaV1.optional()
    ),
    is_enterprise_install: z.boolean().optional(),
    event_id: eventIdSchema,
    event: z.object({ type: z.string().max(100) }).loose()
  })
  .loose();

const tokensRevokedSchema = z
  .object({
    type: z.literal("tokens_revoked"),
    tokens: z
      .object({
        oauth: z.array(slackUserIdSchemaV1).max(1_000).optional(),
        bot: z.array(slackUserIdSchemaV1).max(100).optional()
      })
      .loose()
  })
  .loose();

export type SlackLifecycleEventV1 =
  | { readonly kind: "url_verification"; readonly challenge: string }
  | {
      readonly kind: "app_uninstalled";
      readonly eventId: string;
      readonly identity: SlackInstallationIdentityV1;
      readonly installationKey: string;
    }
  | {
      readonly kind: "tokens_revoked";
      readonly eventId: string;
      readonly identity: SlackInstallationIdentityV1;
      readonly installationKey: string;
      readonly revokedBotUserIds: readonly string[];
    }
  | { readonly kind: "ignored" };

/**
 * Projects an already signature-verified Events API body. Unknown event types
 * are ignored without retaining their payload.
 */
export function projectSlackLifecycleEventV1(
  body: unknown,
  options: { readonly appId: string }
): SlackLifecycleEventV1 {
  const verification = urlVerificationSchema.safeParse(body);
  if (verification.success) {
    return { kind: "url_verification", challenge: verification.data.challenge };
  }
  const parsed = eventCallbackSchema.safeParse(body);
  if (!parsed.success) return slackProviderContractFailV1("invalid_request");
  if (parsed.data.api_app_id !== options.appId) {
    return slackProviderContractFailV1("identity_mismatch");
  }
  const type = parsed.data.event.type;
  if (!(slackLifecycleEventTypesV1 as readonly string[]).includes(type)) {
    return { kind: "ignored" };
  }
  const isEnterpriseInstall = parsed.data.is_enterprise_install === true;
  const identity = slackInstallationIdentitySchemaV1.safeParse({
    appId: parsed.data.api_app_id,
    enterpriseId: parsed.data.enterprise_id ?? null,
    teamId: isEnterpriseInstall ? null : (parsed.data.team_id ?? null),
    isEnterpriseInstall
  });
  if (!identity.success) return slackProviderContractFailV1("invalid_identity");
  const installationKey = slackInstallationKeyV1(identity.data);
  if (type === "app_uninstalled") {
    return {
      kind: "app_uninstalled",
      eventId: parsed.data.event_id,
      identity: identity.data,
      installationKey
    };
  }
  const revoked = tokensRevokedSchema.safeParse(parsed.data.event);
  if (!revoked.success) return slackProviderContractFailV1("invalid_request");
  return {
    kind: "tokens_revoked",
    eventId: parsed.data.event_id,
    identity: identity.data,
    installationKey,
    revokedBotUserIds: Object.freeze([...(revoked.data.tokens.bot ?? [])])
  };
}
