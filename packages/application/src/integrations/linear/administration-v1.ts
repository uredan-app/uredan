import { z } from "zod";

import { linearUuidSchema } from "./contract-v1";

export const linearAuthorizationInputV1Schema = z
  .object({
    connectionId: linearUuidSchema.optional(),
    enableCreate: z.boolean().optional()
  })
  .strict();
export const linearAuthorizationOutputV1Schema = z
  .object({
    authorizationUrl: z
      .url()
      .max(8_192)
      .refine((value) => {
        const url = new URL(value);
        return (
          url.origin === "https://linear.app" &&
          url.pathname === "/oauth/authorize" &&
          !url.hash &&
          !url.username &&
          !url.password
        );
      })
  })
  .strict();
export const linearAuthorizationOutcomeV1Schema = z
  .object({
    kind: z.enum([
      "connected",
      "already_connected",
      "cancelled",
      "wrong_account",
      "permission_required",
      "unsupported_account",
      "error"
    ]),
    accountId: linearUuidSchema.nullable()
  })
  .strict();
export const linearAccountIdInputV1Schema = z.object({ accountId: linearUuidSchema }).strict();
export const linearDisconnectOutputV1Schema = z
  .object({
    disconnected: z.literal(true),
    remoteRevocation: z.enum(["revoked", "unconfirmed"])
  })
  .strict();
export const linearAccountsOutputV1Schema = z
  .object({
    enabled: z.boolean(),
    available: z.boolean(),
    issueCreateAvailable: z.boolean(),
    readOnly: z.boolean(),
    accounts: z
      .array(
        z
          .object({
            id: linearUuidSchema,
            provider: z.literal("linear"),
            label: z.string().trim().min(1).max(100),
            workspaceId: linearUuidSchema,
            workspaceName: z.string().trim().min(1).max(100),
            workspaceUrlKey: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/),
            health: z.enum(["healthy", "degraded", "reauthorization_required", "revoked"]),
            state: z
              .enum([
                "connecting",
                "syncing",
                "stale",
                "paused",
                "needs_attention",
                "permission_required",
                "disconnected"
              ])
              .nullable(),
            statusReason: z
              .string()
              .regex(/^[a-z0-9][a-z0-9._-]{0,79}$/)
              .nullable(),
            issueCreateGranted: z.boolean(),
            selectedTeamCount: z.number().int().min(0).max(100),
            scopeVersion: z.number().int().positive(),
            lastConfirmedAt: z.iso.datetime({ offset: true }).nullable()
          })
          .strict()
      )
      .max(25)
  })
  .strict();
export type LinearAccountsStateV1 = z.output<typeof linearAccountsOutputV1Schema>;

export const linearAdministrationCapabilitySchemasById = {
  "linear.accounts.read_v1": { input: z.object({}).strict(), output: linearAccountsOutputV1Schema },
  "linear.accounts.authorize_v1": {
    input: z.object({}).strict(),
    output: linearAuthorizationOutputV1Schema
  },
  "linear.accounts.reconnect_v1": {
    input: linearAccountIdInputV1Schema,
    output: linearAuthorizationOutputV1Schema
  },
  "linear.accounts.issue_permission_v1": {
    input: linearAccountIdInputV1Schema,
    output: linearAuthorizationOutputV1Schema
  },
  "linear.accounts.callback_v1": {
    input: z
      .object({
        state: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        code: z.string().min(1).max(4_096).nullable(),
        error: z.string().min(1).max(4_096).nullable()
      })
      .strict()
      .refine((value) => Boolean(value.code) !== Boolean(value.error)),
    output: linearAuthorizationOutcomeV1Schema
  },
  "linear.accounts.disconnect_v1": {
    input: linearAccountIdInputV1Schema,
    output: linearDisconnectOutputV1Schema
  }
} as const;
