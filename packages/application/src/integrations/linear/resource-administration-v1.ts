import { z } from "zod";

import { boundedWorkSourceDisplayText } from "../../work-sources/provider-adapter";
import { linearSelectedScopeV1Schema, linearTeamV1Schema, linearUuidSchema } from "./contract-v1";

const version = z.number().int().min(1).max(2_147_483_647);
const editableVersion = version.max(2_147_483_646);
const uniqueIds = (values: readonly string[]) => new Set(values).size === values.length;
const ids = (maximum: number) => z.array(linearUuidSchema).max(maximum).refine(uniqueIds);
const search = boundedWorkSourceDisplayText(100).optional();
const resourceCatalogProject = z
  .object({
    id: linearUuidSchema,
    name: boundedWorkSourceDisplayText(220),
    teamIds: ids(100).min(1)
  })
  .strict();

export const linearScopeInputV1Schema = z.object({ accountId: linearUuidSchema }).strict();
export const linearScopeOutputV1Schema = z
  .object({
    accountId: linearUuidSchema,
    workspaceId: linearUuidSchema,
    scopeVersion: version,
    grantRevision: z.number().int().positive(),
    paused: z.boolean(),
    selectedScope: linearSelectedScopeV1Schema,
    available: z.boolean(),
    readOnly: z.boolean()
  })
  .strict();
export const linearScopeUpdateInputV1Schema = z
  .object({
    accountId: linearUuidSchema,
    expectedScopeVersion: editableVersion,
    expectedGrantRevision: z.number().int().positive(),
    selectedScope: linearSelectedScopeV1Schema
  })
  .strict();
export const linearPauseUpdateInputV1Schema = z
  .object({
    accountId: linearUuidSchema,
    expectedScopeVersion: editableVersion,
    expectedGrantRevision: z.number().int().positive(),
    paused: z.boolean()
  })
  .strict();
export const linearCatalogInputV1Schema = z
  .object({
    accountId: linearUuidSchema,
    teamIds: ids(100),
    teamSearch: search,
    projectSearch: search
  })
  .strict();
export const linearCatalogOutputV1Schema = z
  .object({
    accountId: linearUuidSchema,
    scopeVersion: version,
    grantRevision: z.number().int().positive(),
    teams: z.array(linearTeamV1Schema).max(100),
    projects: z.array(resourceCatalogProject).max(100),
    teamHasMore: z.boolean(),
    projectHasMore: z.boolean(),
    selectedTeams: z.array(linearTeamV1Schema).max(100),
    selectedProjects: z.array(resourceCatalogProject).max(500)
  })
  .strict()
  .superRefine((value, context) => {
    for (const key of ["teams", "projects", "selectedTeams", "selectedProjects"] as const) {
      if (!uniqueIds(value[key].map(({ id }) => id)))
        context.addIssue({
          code: "custom",
          path: [key],
          message: "Catalog resources must be unique."
        });
    }
  });

export type LinearScopeStateV1 = z.output<typeof linearScopeOutputV1Schema>;
export type LinearCatalogStateV1 = z.output<typeof linearCatalogOutputV1Schema>;

export const linearResourceAdministrationCapabilitySchemasById = {
  "linear.accounts.scope.read_v1": {
    input: linearScopeInputV1Schema,
    output: linearScopeOutputV1Schema
  },
  "linear.accounts.scope.update_v1": {
    input: linearScopeUpdateInputV1Schema,
    output: linearScopeOutputV1Schema
  },
  "linear.accounts.pause.update_v1": {
    input: linearPauseUpdateInputV1Schema,
    output: linearScopeOutputV1Schema
  },
  "linear.accounts.catalog.read_v1": {
    input: linearCatalogInputV1Schema,
    output: linearCatalogOutputV1Schema
  }
} as const;
