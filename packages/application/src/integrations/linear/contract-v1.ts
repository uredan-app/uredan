import { z } from "zod";

import { dateOnlySchema } from "../../schemas";
import { TASK_TITLE_MAX_LENGTH } from "../../task-content-limits";
import { boundedWorkSourceDisplayText } from "../../work-sources/provider-adapter";
import { integrationSourceIdentitySchema } from "../source-identity";

export const linearProvider = "linear" as const;
export const linearManifestVersion = 1 as const;
export const linearDirectionPolicyVersion = "linear-v1" as const;
export const linearReadScopes = ["read"] as const;
export const linearCreateScopes = ["read", "issues:create"] as const;
export const linearReviewTtlMilliseconds = 10 * 60_000;
export const linearObservationRetentionMilliseconds = 7 * 24 * 60 * 60_000;
export const linearContentCleanupMilliseconds = 24 * 60 * 60_000;

export const linearUuidSchema = z.uuid().overwrite((value) => value.toLowerCase());
const label = boundedWorkSourceDisplayText;
const uniqueIds = (values: readonly string[]) => new Set(values).size === values.length;

export const linearResourceKindSchema = z.enum(["issue", "project"]);
export const linearIdentityV1Schema = integrationSourceIdentitySchema
  .extend({
    provider: z.literal(linearProvider),
    providerInstanceId: linearUuidSchema,
    resourceType: linearResourceKindSchema,
    immutableResourceId: linearUuidSchema
  })
  .strict();

export const linearGrantedScopesSchema = z
  .array(z.enum(linearCreateScopes))
  .min(1)
  .max(2)
  .refine(uniqueIds)
  .refine((scopes) => scopes.includes("read"))
  .overwrite((scopes) => linearCreateScopes.filter((scope) => scopes.includes(scope)));

export const linearSourceUrlSchema = z
  .url()
  .max(2_048)
  .refine((value) => {
    const url = new URL(value);
    return (
      url.origin === "https://linear.app" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash &&
      value === url.toString() &&
      /^\/[a-zA-Z0-9][a-zA-Z0-9-]{0,99}\/(?:issue\/[a-zA-Z][a-zA-Z0-9]*-[1-9][0-9]*(?:\/[a-zA-Z0-9][a-zA-Z0-9-]{0,249})?|project\/[a-zA-Z0-9][a-zA-Z0-9-]{0,249}(?:\/overview)?)$/.test(
        url.pathname
      )
    );
  }, "Expected an exact provider-confirmed Linear issue or project URL.");

export const linearTeamV1Schema = z
  .object({ id: linearUuidSchema, key: label(32), name: label(220) })
  .strict();
export const linearProjectContextV1Schema = z
  .object({ id: linearUuidSchema, name: label(220) })
  .strict();

export const linearTeamSelectionV1Schema = z
  .object({
    teamId: linearUuidSchema,
    projectIds: z.array(linearUuidSchema).max(500).refine(uniqueIds).nullable(),
    includeUnprojected: z.boolean()
  })
  .strict();
export const linearSelectedScopeV1Schema = z
  .object({
    teams: z
      .array(linearTeamSelectionV1Schema)
      .max(100)
      .refine((teams) => uniqueIds(teams.map(({ teamId }) => teamId)))
  })
  .strict()
  .refine(
    ({ teams }) =>
      teams.reduce((count, team) => count + 1 + (team.projectIds?.length ?? 0), 0) <= 500
  );

export const linearProviderStateV1Schema = z
  .object({
    id: linearUuidSchema,
    name: label(128),
    type: z.enum([
      "triage",
      "backlog",
      "unstarted",
      "started",
      "planned",
      "paused",
      "completed",
      "canceled",
      "unknown"
    ])
  })
  .strict();

export const linearSourceDateV1Schema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("exact"), value: dateOnlySchema }).strict(),
  z
    .object({
      kind: z.literal("timeframe"),
      label: label(64),
      precision: z.enum(["month", "quarter", "half_year", "year"])
    })
    .strict()
]);

/** Candidate v1 projection; does not widen the deployed GitHub contracts. */
export const linearWorkResourceV1Schema = z
  .object({
    identity: linearIdentityV1Schema,
    title: label(TASK_TITLE_MAX_LENGTH),
    identifier: label(100).nullable(),
    workspace: z.object({ id: linearUuidSchema, name: label(100) }).strict(),
    teams: z
      .array(linearTeamV1Schema)
      .min(1)
      .max(100)
      .refine((teams) => uniqueIds(teams.map(({ id }) => id))),
    project: linearProjectContextV1Schema.nullable(),
    parentId: linearUuidSchema.nullable(),
    parentIdentifier: label(100).nullable(),
    providerState: linearProviderStateV1Schema,
    relationships: z
      .array(z.enum(["assigned", "author", "lead", "member"]))
      .max(4)
      .refine(uniqueIds),
    priority: z.number().int().min(0).max(4).nullable(),
    estimate: z.number().finite().min(0).max(1_000_000).nullable(),
    dueDate: dateOnlySchema.nullable(),
    startDate: linearSourceDateV1Schema.nullable(),
    targetDate: linearSourceDateV1Schema.nullable(),
    externalUrl: linearSourceUrlSchema,
    archivedAt: z.iso.datetime({ offset: true }).nullable(),
    providerUpdatedAt: z.iso.datetime({ offset: true }),
    lastConfirmedAt: z.iso.datetime({ offset: true })
  })
  .strict()
  .superRefine((value, context) => {
    const kind = value.identity.resourceType;
    const urlKind = new URL(value.externalUrl).pathname.split("/")[2];
    if (value.workspace.id !== value.identity.providerInstanceId || urlKind !== kind) {
      context.addIssue({ code: "custom", message: "Source identity and projection must agree." });
    }
    if (
      kind === "project" &&
      (value.project ||
        value.parentId ||
        value.parentIdentifier ||
        value.estimate !== null ||
        value.dueDate !== null ||
        value.relationships.some((value) => value === "assigned"))
    ) {
      context.addIssue({ code: "custom", message: "Project context cannot impersonate an issue." });
    }
    if (
      kind === "issue" &&
      (value.teams.length !== 1 ||
        value.startDate ||
        value.targetDate ||
        value.relationships.some((value) => value === "lead" || value === "member"))
    ) {
      context.addIssue({ code: "custom", message: "Issue context cannot impersonate a project." });
    }
    if (!value.parentId && value.parentIdentifier) {
      context.addIssue({ code: "custom", message: "Parent display context requires an exact ID." });
    }
    if (value.parentId === value.identity.immutableResourceId) {
      context.addIssue({ code: "custom", message: "An issue cannot be its own parent." });
    }
    const allowedStateTypes =
      kind === "issue"
        ? ["triage", "backlog", "unstarted", "started", "completed", "canceled", "unknown"]
        : ["backlog", "planned", "started", "paused", "completed", "canceled", "unknown"];
    if (!allowedStateTypes.includes(value.providerState.type)) {
      context.addIssue({ code: "custom", message: "State type must belong to the resource kind." });
    }
    if (
      kind === "issue" &&
      (!value.identifier ||
        !/^[A-Za-z][A-Za-z0-9]*-[1-9][0-9]*$/.test(value.identifier) ||
        new URL(value.externalUrl).pathname.split("/")[3] !== value.identifier)
    ) {
      context.addIssue({
        code: "custom",
        message: "The exact issue identifier and link must agree."
      });
    }
  });

export type LinearIdentityV1 = Readonly<z.output<typeof linearIdentityV1Schema>>;
export type LinearWorkResourceV1 = z.output<typeof linearWorkResourceV1Schema>;
export type LinearSelectedScopeV1 = z.output<typeof linearSelectedScopeV1Schema>;

export function isActiveLinearWorkV1(resourceValue: LinearWorkResourceV1): boolean {
  const resource = linearWorkResourceV1Schema.parse(resourceValue);
  return (
    resource.archivedAt === null &&
    !["completed", "canceled", "unknown"].includes(resource.providerState.type)
  );
}

export function linearResourceInSelectedScopeV1(
  resourceValue: LinearWorkResourceV1,
  scopeValue: LinearSelectedScopeV1
): boolean {
  const resource = linearWorkResourceV1Schema.parse(resourceValue);
  const scope = linearSelectedScopeV1Schema.parse(scopeValue);
  return resource.teams.some((team) => {
    const selected = scope.teams.find(({ teamId }) => teamId === team.id);
    if (!selected) return false;
    if (resource.identity.resourceType === "project") {
      return (
        selected.projectIds === null ||
        selected.projectIds.includes(resource.identity.immutableResourceId)
      );
    }
    if (!resource.project) return selected.includeUnprojected;
    return selected.projectIds === null || selected.projectIds.includes(resource.project.id);
  });
}
