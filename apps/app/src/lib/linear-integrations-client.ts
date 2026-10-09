import { z } from "zod";

const uuid = z.uuid().transform((value) => value.toLowerCase());
const label = (maximum: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(maximum)
    .refine((value) =>
      [...value].every((character) => {
        const codePoint = character.codePointAt(0)!;
        return (
          codePoint > 31 &&
          (codePoint < 127 || codePoint > 159) &&
          (codePoint < 8_234 || codePoint > 8_238) &&
          (codePoint < 8_294 || codePoint > 8_297)
        );
      })
    );
const unique = (values: readonly string[]) => new Set(values).size === values.length;
const ids = (maximum: number) => z.array(uuid).max(maximum).refine(unique);
const version = z.number().int().min(1).max(2_147_483_647);
const team = z.object({ id: uuid, key: label(32), name: label(220) }).strict();
const project = z.object({ id: uuid, name: label(220), teamIds: ids(100).min(1) }).strict();
export const linearClientSelectedScopeSchema = z
  .object({
    teams: z
      .array(
        z
          .object({
            teamId: uuid,
            projectIds: ids(500).nullable(),
            includeUnprojected: z.boolean()
          })
          .strict()
      )
      .max(100)
  })
  .strict()
  .refine(
    (value) =>
      unique(value.teams.map(({ teamId }) => teamId)) &&
      value.teams.reduce((count, team) => count + 1 + (team.projectIds?.length ?? 0), 0) <= 500
  );
export const linearClientScopeSchema = z
  .object({
    accountId: uuid,
    workspaceId: uuid,
    scopeVersion: version,
    grantRevision: z.number().int().positive(),
    paused: z.boolean(),
    selectedScope: linearClientSelectedScopeSchema,
    available: z.boolean(),
    readOnly: z.boolean()
  })
  .strict();
export const linearClientCatalogSchema = z
  .object({
    accountId: uuid,
    scopeVersion: version,
    grantRevision: z.number().int().positive(),
    teams: z.array(team).max(100),
    projects: z.array(project).max(100),
    teamHasMore: z.boolean(),
    projectHasMore: z.boolean(),
    selectedTeams: z.array(team).max(100),
    selectedProjects: z.array(project).max(500)
  })
  .strict()
  .refine((value) =>
    [value.teams, value.projects, value.selectedTeams, value.selectedProjects].every((values) =>
      unique(values.map(({ id }) => id))
    )
  );
export const linearClientAccountsSchema = z
  .object({
    enabled: z.boolean(),
    available: z.boolean(),
    issueCreateAvailable: z.boolean(),
    readOnly: z.boolean(),
    accounts: z
      .array(
        z
          .object({
            id: uuid,
            provider: z.literal("linear"),
            label: label(100),
            workspaceId: uuid,
            workspaceName: label(100),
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
            scopeVersion: version,
            lastConfirmedAt: z.iso.datetime({ offset: true }).nullable()
          })
          .strict()
      )
      .max(25)
  })
  .strict()
  .refine((value) => unique(value.accounts.map(({ id }) => id)));
export type LinearClientAccounts = z.output<typeof linearClientAccountsSchema>;
export type LinearClientScope = z.output<typeof linearClientScopeSchema>;
export type LinearClientCatalog = z.output<typeof linearClientCatalogSchema>;
export type LinearClientSelectedScope = z.output<typeof linearClientSelectedScopeSchema>;

export class LinearSettingsRequestError extends Error {
  constructor(readonly status: number) {
    super(
      status === 409
        ? "This account changed. Reload choices before saving again."
        : status === 429
          ? "Linear needs a short wait before retrying."
          : status === 403
            ? "This account cannot make the requested change. Check access or reconnect."
            : status === 404
              ? "This Linear account is no longer connected."
              : "Linear settings could not be loaded or changed. Your edits have been preserved."
    );
    this.name = "LinearSettingsRequestError";
  }
}

async function request<S extends z.ZodType>(
  path: string,
  schema: S,
  init?: RequestInit
): Promise<z.output<S>> {
  const response = await fetch(`/api/integrations/linear/${path}`, {
    ...init,
    cache: "no-store",
    headers: {
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {})
    }
  });
  if (!response.ok) throw new LinearSettingsRequestError(response.status);
  const result = schema.safeParse(await response.json());
  if (!result.success) throw new LinearSettingsRequestError(502);
  return result.data;
}
function accountPath(accountId: string, child = "") {
  return `accounts/${uuid.parse(accountId)}${child ? `/${child}` : ""}`;
}
function owned<T extends { accountId: string }>(accountId: string, result: T): T {
  if (result.accountId !== accountId.toLowerCase()) throw new LinearSettingsRequestError(502);
  return result;
}
export const linearSettingsClient = {
  accounts: (signal?: AbortSignal) => request("accounts", linearClientAccountsSchema, { signal }),
  scope: async (accountId: string, signal?: AbortSignal) =>
    owned(
      accountId,
      await request(accountPath(accountId, "scope"), linearClientScopeSchema, { signal })
    ),
  catalog: async (
    accountId: string,
    input: { teamIds: readonly string[]; teamSearch?: string; projectSearch?: string },
    signal?: AbortSignal
  ) => {
    const search = new URLSearchParams();
    if (input.teamIds.length) search.set("teamIds", ids(100).parse(input.teamIds).join(","));
    if (input.teamSearch?.trim()) search.set("teamSearch", label(100).parse(input.teamSearch));
    if (input.projectSearch?.trim())
      search.set("projectSearch", label(100).parse(input.projectSearch));
    return owned(
      accountId,
      await request(
        `${accountPath(accountId, "catalog")}${search.size ? `?${search}` : ""}`,
        linearClientCatalogSchema,
        { signal }
      )
    );
  },
  save: async (scope: LinearClientScope, selectedScope: LinearClientSelectedScope) =>
    owned(
      scope.accountId,
      await request(accountPath(scope.accountId, "scope"), linearClientScopeSchema, {
        method: "PUT",
        body: JSON.stringify({
          expectedScopeVersion: scope.scopeVersion,
          expectedGrantRevision: scope.grantRevision,
          selectedScope: linearClientSelectedScopeSchema.parse(selectedScope)
        })
      })
    ),
  pause: async (scope: LinearClientScope, paused: boolean) =>
    owned(
      scope.accountId,
      await request(accountPath(scope.accountId, "pause"), linearClientScopeSchema, {
        method: "PUT",
        body: JSON.stringify({
          expectedScopeVersion: scope.scopeVersion,
          expectedGrantRevision: scope.grantRevision,
          paused
        })
      })
    ),
  disconnect: (accountId: string) =>
    request(
      accountPath(accountId),
      z
        .object({
          disconnected: z.literal(true),
          remoteRevocation: z.enum(["revoked", "unconfirmed"])
        })
        .strict(),
      { method: "DELETE" }
    )
};
