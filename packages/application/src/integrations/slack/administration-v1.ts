import { z } from "zod";

import { slackCapabilityIdsV1, slackDisplayLabelV1 } from "./contract-v1";

const bindingIdSchema = z.uuid();
const healthSchema = z.enum(["healthy", "degraded", "reauthorization_required", "revoked"]);

export const slackAuthorizationOutcomeKindsV1 = [
  "connected",
  "already_connected",
  "cancelled",
  "wrong_workspace",
  "wrong_account",
  "bound_elsewhere",
  "not_installed",
  "permission_required",
  "error"
] as const;

export const slackAuthorizationInputV1Schema = z
  .object({ intent: z.enum(["install", "link"]) })
  .strict();
export const slackAuthorizationOutputV1Schema = z
  .object({
    authorizationUrl: z
      .url()
      .max(8_192)
      .refine((value) => {
        const url = new URL(value);
        return (
          url.origin === "https://slack.com" &&
          ["/oauth/v2/authorize", "/openid/connect/authorize"].includes(url.pathname) &&
          !url.hash &&
          !url.username &&
          !url.password
        );
      })
  })
  .strict();
export const slackAuthorizationOutcomeV1Schema = z
  .object({
    kind: z.enum(slackAuthorizationOutcomeKindsV1),
    bindingId: bindingIdSchema.nullable()
  })
  .strict();
export const slackBindingIdInputV1Schema = z.object({ bindingId: bindingIdSchema }).strict();
export const slackDisconnectOutputV1Schema = z
  .object({
    disconnected: z.literal(true),
    remoteRevocation: z.enum(["revoked", "unconfirmed", "not_required"])
  })
  .strict();

export const slackWorkspaceBindingV1Schema = z
  .object({
    id: bindingIdSchema,
    workspaceLabel: z
      .string()
      .min(1)
      .max(100)
      .refine((value) => slackDisplayLabelV1(value, "") === value),
    organizationInstall: z.boolean(),
    health: healthSchema,
    state: z.enum(["permission_required", "stale", "disconnected"]).nullable(),
    statusReason: z
      .string()
      .regex(/^[a-z0-9][a-z0-9._-]{0,79}$/)
      .nullable(),
    linkState: z.enum(["linked", "revoked"]),
    grantedCapabilities: z.array(z.enum(slackCapabilityIdsV1)).max(4),
    retainedUnusedScopes: z
      .array(z.enum(["app_mentions:read", "chat:write", "lists:write"]))
      .max(3),
    lastSuccessfulAction: z.enum(["linked", "reconnected"]),
    lastSuccessfulActionAt: z.iso.datetime({ offset: true })
  })
  .strict();

export const slackAccountsOutputV1Schema = z
  .object({
    enabled: z.boolean(),
    available: z.boolean(),
    readOnly: z.boolean(),
    workspaces: z.array(slackWorkspaceBindingV1Schema).max(25)
  })
  .strict();
export type SlackAccountsStateV1 = z.output<typeof slackAccountsOutputV1Schema>;

/**
 * Slack installation, Slack-user binding, reconnect, and disconnect are
 * Settings account administration under ADR 0049's recorded exemption. Task
 * capture and reviewed publication are not covered and need browser/MCP parity.
 */
export const slackAdministrationCapabilitySchemasById = {
  "slack.accounts.read_v1": {
    input: z.object({}).strict(),
    output: slackAccountsOutputV1Schema
  },
  "slack.accounts.authorize_v1": {
    input: slackAuthorizationInputV1Schema,
    output: slackAuthorizationOutputV1Schema
  },
  "slack.accounts.reconnect_v1": {
    input: slackBindingIdInputV1Schema,
    output: slackAuthorizationOutputV1Schema
  },
  "slack.accounts.callback_v1": {
    input: z
      .object({
        state: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        code: z.string().min(1).max(512).nullable(),
        error: z.string().min(1).max(256).nullable()
      })
      .strict()
      .refine((value) => Boolean(value.code) !== Boolean(value.error)),
    output: slackAuthorizationOutcomeV1Schema
  },
  "slack.accounts.disconnect_v1": {
    input: slackBindingIdInputV1Schema,
    output: slackDisconnectOutputV1Schema
  }
} as const;
