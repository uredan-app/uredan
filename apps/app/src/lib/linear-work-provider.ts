import { createHash } from "node:crypto";

import {
  boundedWorkSourceDisplayText,
  dateOnlySchema,
  linearResourceInSelectedScopeV1,
  linearSelectedScopeV1Schema,
  linearSourceUrlSchema,
  linearTeamV1Schema,
  linearUuidSchema,
  linearWorkResourceV1Schema,
  resolveLinearIssueDestinationContextV1,
  resolveLinearIssueDestinationContextV2,
  type LinearSelectedScopeV1,
  type LinearWorkResourceV1
} from "@uredan/application";
import { z } from "zod";

const ENDPOINT = "https://api.linear.app/graphql";
const RESPONSE_BYTES = 512 * 1_024;
const REQUEST_TIMEOUT_MS = 10_000;
const SESSION_TIMEOUT_MS = 120_000;
const MAX_REQUESTS = 250;
const MAX_RESOURCES = 7_500;
const MAX_COMPLEXITY = 7_500;
const PAGE_BUDGET = {
  teams: 50,
  projectCatalog: 20,
  issues: 50,
  projects: 10,
  issue: 1,
  project: 1,
  issueDestination: 102,
  issueDestinationV2: 103
} as const;
const PAGE_INFO = "pageInfo { hasNextPage endCursor }";
const VIEWER = "viewer { id organization { id name urlKey } }";
const TEAM = "id key name organization { id }";
const WORKFLOW = "id name type position updatedAt archivedAt team { id }";
const ISSUE = `id identifier title updatedAt archivedAt dueDate priority estimate url
  team { ${TEAM} } project { id name } parent { id identifier }
  state { id name type } assignee { id } creator { id }`;
const PROJECT = `id name updatedAt archivedAt priority url
  startDate startDateResolution targetDate targetDateResolution
  status { id name type } lead { id } creator { id }
  members(first: 1, filter: { id: { eq: $viewerId } }) { nodes { id } ${PAGE_INFO} }
  teams(first: 100, filter: { id: { in: $teamIds } }) { nodes { ${TEAM} } ${PAGE_INFO} }`;

/** Fixed, read-only operations. Callers cannot supply GraphQL or selection sets. */
export const linearWorkQueries = Object.freeze({
  teams: `query UredanLinearTeams($after: String, $filter: TeamFilter) {
    ${VIEWER} teams(first: 50, after: $after, filter: $filter, includeArchived: false) {
      nodes { ${TEAM} } ${PAGE_INFO}
    }
  }`,
  projectCatalog: `query UredanLinearProjectCatalog($after: String, $filter: ProjectFilter!, $teamIds: [ID!]!) {
    ${VIEWER} projects(first: 20, after: $after, filter: $filter, includeArchived: false, orderBy: createdAt) {
      nodes { id name teams(first: 100, filter: { id: { in: $teamIds } }) { nodes { ${TEAM} } ${PAGE_INFO} } }
      ${PAGE_INFO}
    }
  }`,
  issues: `query UredanLinearIssues($after: String, $filter: IssueFilter!) {
    ${VIEWER} issues(first: 50, after: $after, filter: $filter, includeArchived: true, orderBy: updatedAt) {
      nodes { ${ISSUE} } ${PAGE_INFO}
    }
  }`,
  projects: `query UredanLinearProjects($after: String, $filter: ProjectFilter!, $teamIds: [ID!]!, $viewerId: ID!) {
    ${VIEWER} projects(first: 10, after: $after, filter: $filter, includeArchived: true, orderBy: updatedAt) {
      nodes { ${PROJECT} } ${PAGE_INFO}
    }
  }`,
  issue: `query UredanLinearIssue($id: String!) { ${VIEWER} issue(id: $id) { ${ISSUE} } }`,
  project: `query UredanLinearProject($id: String!, $teamIds: [ID!]!, $viewerId: ID!) {
    ${VIEWER} project(id: $id) { ${PROJECT} }
  }`,
  issueDestination: `query UredanLinearIssueDestination($id: String!) {
    ${VIEWER} team(id: $id) {
      ${TEAM} updatedAt archivedAt triageEnabled
      triageIssueState { ${WORKFLOW} }
      states(first: 100, includeArchived: false) { nodes { ${WORKFLOW} } ${PAGE_INFO} }
    }
  }`,
  issueDestinationV2: `query UredanLinearIssueDestinationV2($id: String!) {
    ${VIEWER} team(id: $id) {
      ${TEAM} updatedAt archivedAt triageEnabled
      triageIssueState { ${WORKFLOW} }
      defaultIssueState { ${WORKFLOW} }
      states(first: 100, includeArchived: false) { nodes { ${WORKFLOW} } ${PAGE_INFO} }
    }
  }`
});

const label = boundedWorkSourceDisplayText;
const timestamp = z.iso.datetime({ offset: true });
const cursorSchema = z
  .string()
  .min(1)
  .max(1_024)
  .regex(/^[\x21-\x7e]+$/);
const pageInfoSchema = z
  .object({ hasNextPage: z.boolean(), endCursor: cursorSchema.nullable() })
  .strict()
  .refine((page) => !page.hasNextPage || page.endCursor !== null);
const organizationSchema = z
  .object({
    id: linearUuidSchema,
    name: label(100),
    urlKey: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/)
  })
  .strict();
const viewerSchema = z.object({ id: linearUuidSchema, organization: organizationSchema }).strict();
const teamSchema = linearTeamV1Schema
  .extend({ organization: z.object({ id: linearUuidSchema }).strict() })
  .strict();
const personSchema = z.object({ id: linearUuidSchema }).strict();
const stateSchema = z.object({ id: linearUuidSchema, name: label(128), type: label(64) }).strict();
const connection = <S extends z.ZodType>(node: S, maximum: number) =>
  z.object({ nodes: z.array(node).max(maximum), pageInfo: pageInfoSchema }).strict();
const issueSchema = z
  .object({
    id: linearUuidSchema,
    identifier: label(100),
    title: label(500),
    updatedAt: timestamp,
    archivedAt: timestamp.nullable(),
    dueDate: dateOnlySchema.nullable(),
    priority: z.number().int().min(0).max(4),
    estimate: z.number().finite().min(0).max(1_000_000).nullable(),
    url: linearSourceUrlSchema,
    team: teamSchema,
    project: z
      .object({ id: linearUuidSchema, name: label(220) })
      .strict()
      .nullable(),
    parent: z
      .object({ id: linearUuidSchema, identifier: label(100) })
      .strict()
      .nullable(),
    state: stateSchema,
    assignee: personSchema.nullable(),
    creator: personSchema.nullable()
  })
  .strict();
const dateResolution = z.enum(["month", "quarter", "halfYear", "year"]).nullable();
const projectSchema = z
  .object({
    id: linearUuidSchema,
    name: label(500),
    updatedAt: timestamp,
    archivedAt: timestamp.nullable(),
    priority: z.number().int().min(0).max(4),
    url: linearSourceUrlSchema,
    startDate: dateOnlySchema.nullable(),
    startDateResolution: dateResolution,
    targetDate: dateOnlySchema.nullable(),
    targetDateResolution: dateResolution,
    status: stateSchema,
    lead: personSchema.nullable(),
    creator: personSchema.nullable(),
    members: connection(personSchema, 1),
    teams: connection(teamSchema, 100)
  })
  .strict();
const catalogProjectSchema = z
  .object({ id: linearUuidSchema, name: label(220), teams: connection(teamSchema, 100) })
  .strict();
const workflowSchema = stateSchema
  .extend({
    type: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-z][a-z0-9_]*$/),
    position: z.number().finite(),
    updatedAt: timestamp,
    archivedAt: timestamp.nullable(),
    team: z.object({ id: linearUuidSchema }).strict()
  })
  .strict();
const destinationTeamSchema = teamSchema
  .extend({
    updatedAt: timestamp,
    archivedAt: timestamp.nullable(),
    triageEnabled: z.boolean(),
    triageIssueState: workflowSchema.nullable(),
    states: connection(workflowSchema, 100)
  })
  .strict();
const destinationTeamV2Schema = destinationTeamSchema
  .extend({ defaultIssueState: workflowSchema.nullable() })
  .strict();
const contextSchema = z
  .object({ workspaceId: linearUuidSchema, viewerId: linearUuidSchema })
  .strict();
const searchSchema = label(100).optional();
const sinceSchema = timestamp.optional();

export type LinearWorkProviderErrorCode =
  | "invalid_context"
  | "invalid_response"
  | "identity_mismatch"
  | "scope_mismatch"
  | "permission_required"
  | "resource_unavailable"
  | "rate_limited"
  | "budget_exceeded"
  | "busy";
export class LinearWorkProviderError extends Error {
  constructor(
    readonly code: LinearWorkProviderErrorCode,
    readonly retryAt: Date | null = null
  ) {
    super("Linear work could not be read.");
    this.name = "LinearWorkProviderError";
  }
}

/** Only an exact resource checked against the selected read scope can prove
 * this result. A session/context mismatch remains an incomplete refresh. */
export class LinearWorkResourceOutOfScopeError extends LinearWorkProviderError {
  constructor() {
    super("scope_mismatch");
  }
}

// These handles are single-use and private to a server-side read session. They
// must never be accepted as browser/MCP cursors or serialized into persisted state.
export type LinearProviderContinuation = Readonly<{ kind: "linear_provider_continuation" }>;
export type LinearProviderPage<T> = Readonly<{
  items: readonly T[];
  continuation: LinearProviderContinuation | null;
  complete: boolean;
  retryAt: Date | null;
  confirmedAt: Date;
}>;
export type LinearProviderProject = Readonly<{
  id: string;
  name: string;
  teams: readonly z.output<typeof linearTeamV1Schema>[];
}>;
type ProviderFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
type ReadFilter = Readonly<{ search?: string; updatedSince?: string }>;
type RawIssue = z.output<typeof issueSchema>;
type RawProject = z.output<typeof projectSchema>;
type Organization = z.output<typeof organizationSchema>;

function parse<S extends z.ZodType>(
  schema: S,
  value: unknown,
  code: LinearWorkProviderErrorCode = "invalid_response"
): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw new LinearWorkProviderError(code);
  return result.data;
}

function scopedFilter(scope: LinearSelectedScopeV1, kind: "issue" | "project") {
  const clauses = scope.teams.flatMap<object>((team) => {
    if (kind === "project")
      return team.projectIds?.length === 0
        ? []
        : [
            {
              accessibleTeams: { some: { id: { eq: team.teamId } } },
              ...(team.projectIds === null ? {} : { id: { in: team.projectIds } })
            }
          ];
    const projectClauses: unknown[] = [];
    if (team.projectIds === null) projectClauses.push({ project: { null: false } });
    else if (team.projectIds.length)
      projectClauses.push({ project: { id: { in: team.projectIds } } });
    if (team.includeUnprojected) projectClauses.push({ project: { null: true } });
    return projectClauses.length ? [{ team: { id: { eq: team.teamId } }, or: projectClauses }] : [];
  });
  return clauses.length ? { or: clauses } : null;
}

function sourceDate(
  value: string | null,
  resolution: z.output<typeof dateResolution>
): LinearWorkResourceV1["startDate"] {
  if (!value) {
    if (resolution !== null) throw new LinearWorkProviderError("invalid_response");
    return null;
  }
  if (!resolution) return { kind: "exact", value };
  const year = value.slice(0, 4);
  const month = Number(value.slice(5, 7));
  if (resolution === "month")
    return { kind: "timeframe", label: value.slice(0, 7), precision: "month" };
  if (resolution === "quarter")
    return { kind: "timeframe", label: `${year} Q${Math.ceil(month / 3)}`, precision: "quarter" };
  if (resolution === "halfYear")
    return { kind: "timeframe", label: `${year} H${month <= 6 ? 1 : 2}`, precision: "half_year" };
  return { kind: "timeframe", label: year, precision: "year" };
}

/** Response-driven provider quotas, never static assumed account limits. */
export function linearWorkRetryAt(headers: Headers, now: Date): Date | null {
  const delays: number[] = [];
  for (const prefix of ["Requests", "Endpoint-Requests", "Complexity"]) {
    const remaining = headers.get(`X-RateLimit-${prefix}-Remaining`);
    if (remaining === null || !/^\d{1,16}$/.test(remaining) || Number(remaining) > 0) continue;
    const reset = headers.get(`X-RateLimit-${prefix}-Reset`);
    delays.push(reset && /^\d{1,16}$/.test(reset) ? Number(reset) - now.getTime() : 60_000);
  }
  if (delays.length === 0) return null;
  return new Date(now.getTime() + Math.max(1_000, Math.min(900_000, Math.max(...delays))));
}

async function boundedJson(response: Response): Promise<unknown> {
  const length = response.headers.get("content-length");
  if (length && /^\d+$/.test(length) && Number(length) > RESPONSE_BYTES) {
    await response.body?.cancel();
    throw new LinearWorkProviderError("budget_exceeded");
  }
  if (!response.body) throw new LinearWorkProviderError("invalid_response");
  const reader = response.body.getReader();
  let bytes = 0;
  let text = "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      bytes += result.value.byteLength;
      if (bytes > RESPONSE_BYTES) {
        await reader.cancel();
        throw new LinearWorkProviderError("budget_exceeded");
      }
      text += decoder.decode(result.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export function createLinearWorkProvider(input: {
  accessToken: string;
  context: { workspaceId: string; viewerId: string };
  fetch?: ProviderFetch;
  now?: () => Date;
  beforeRequest?: () => Promise<void>;
}) {
  const context = parse(contextSchema, input.context, "invalid_context");
  const accessToken = parse(
    z
      .string()
      .min(1)
      .max(4_096)
      .regex(/^[\x21-\x7e]+$/),
    input.accessToken,
    "invalid_context"
  );
  const clock = input.now ?? (() => new Date());
  const startedAt = clock().getTime();
  const handles = new WeakMap<
    LinearProviderContinuation,
    { fingerprint: string; after: string; seen: Set<string> }
  >();
  let requests = 0;
  let resources = 0;
  let busy = false;
  let blockedUntil: Date | null = null;
  let verifiedOrganization: Organization | null = null;

  async function request<S extends z.ZodType>(
    operation: keyof typeof linearWorkQueries,
    variables: object,
    schema: S
  ) {
    if (busy) throw new LinearWorkProviderError("busy");
    if (input.beforeRequest) await input.beforeRequest();
    if (busy) throw new LinearWorkProviderError("busy");
    if (blockedUntil && blockedUntil.getTime() > clock().getTime())
      throw new LinearWorkProviderError("rate_limited", blockedUntil);
    if (
      requests >= MAX_REQUESTS ||
      resources + PAGE_BUDGET[operation] > MAX_RESOURCES ||
      clock().getTime() - startedAt >= SESSION_TIMEOUT_MS
    )
      throw new LinearWorkProviderError("budget_exceeded");
    requests += 1;
    busy = true;
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      Math.min(REQUEST_TIMEOUT_MS, SESSION_TIMEOUT_MS - (clock().getTime() - startedAt))
    );
    try {
      const response = await (input.fetch ?? fetch)(ENDPOINT, {
        method: "POST",
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
        headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ query: linearWorkQueries[operation], variables })
      });
      const confirmedAt = clock();
      blockedUntil = linearWorkRetryAt(response.headers, confirmedAt);
      if (response.status === 401 || response.status === 403)
        throw new LinearWorkProviderError("permission_required");
      if (response.status === 429) {
        const retry = response.headers.get("retry-after");
        blockedUntil ??= new Date(
          confirmedAt.getTime() +
            (retry && /^\d{1,9}$/.test(retry) ? Math.max(1, Math.min(900, Number(retry))) : 60) *
              1_000
        );
        throw new LinearWorkProviderError("rate_limited", blockedUntil);
      }
      const body = parse(
        z
          .object({
            data: z.unknown().optional(),
            errors: z.array(z.unknown()).max(100).optional(),
            extensions: z.unknown().optional()
          })
          .strict(),
        await boundedJson(response)
      );
      if (body.errors?.length) {
        const codes = body.errors
          .map((error) =>
            z
              .object({ extensions: z.object({ code: z.string().max(100) }).passthrough() })
              .passthrough()
              .safeParse(error)
          )
          .flatMap((result) => (result.success ? [result.data.extensions.code] : []));
        if (codes.includes("RATELIMITED")) {
          blockedUntil ??= new Date(confirmedAt.getTime() + 60_000);
          throw new LinearWorkProviderError("rate_limited", blockedUntil);
        }
        if (codes.some((code) => ["UNAUTHENTICATED", "FORBIDDEN"].includes(code)))
          throw new LinearWorkProviderError("permission_required");
        throw new LinearWorkProviderError("invalid_response");
      }
      if (!response.ok) throw new LinearWorkProviderError("invalid_response");
      const complexity = response.headers.get("X-Complexity");
      if (complexity && /^\d+(?:\.\d+)?$/.test(complexity) && Number(complexity) > MAX_COMPLEXITY)
        throw new LinearWorkProviderError("budget_exceeded");
      const data = parse(schema, body.data);
      return { data, confirmedAt, retryAt: blockedUntil };
    } catch (error) {
      if (error instanceof LinearWorkProviderError) throw error;
      // No raw network/provider message, content, URL, token or cause escapes.
      throw new LinearWorkProviderError("invalid_response");
    } finally {
      clearTimeout(timer);
      busy = false;
    }
  }

  function organization(viewer: z.output<typeof viewerSchema>) {
    if (viewer.id !== context.viewerId || viewer.organization.id !== context.workspaceId)
      throw new LinearWorkProviderError("identity_mismatch");
    if (verifiedOrganization && verifiedOrganization.urlKey !== viewer.organization.urlKey)
      throw new LinearWorkProviderError("scope_mismatch");
    verifiedOrganization = { ...viewer.organization };
    return viewer.organization;
  }
  function teams(values: z.output<typeof teamSchema>[], allowed?: readonly string[]) {
    if (new Set(values.map(({ id }) => id)).size !== values.length)
      throw new LinearWorkProviderError("invalid_response");
    return values.map(({ organization, ...team }) => {
      if (organization.id !== context.workspaceId)
        throw new LinearWorkProviderError("identity_mismatch");
      if (allowed && !allowed.includes(team.id))
        throw new LinearWorkProviderError("scope_mismatch");
      return team;
    });
  }
  function validateResourceContext(
    raw: RawIssue | RawProject,
    kind: "issue" | "project",
    org: Organization
  ) {
    const path = new URL(raw.url).pathname.split("/");
    if (path[1] !== org.urlKey) throw new LinearWorkProviderError("identity_mismatch");
    if (path[2] !== kind) throw new LinearWorkProviderError("invalid_response");
    const project = kind === "project" ? (raw as RawProject) : null;
    if (
      project &&
      (project.teams.pageInfo.hasNextPage ||
        project.members.pageInfo.hasNextPage ||
        project.members.nodes.some(({ id }) => id !== context.viewerId))
    )
      throw new LinearWorkProviderError("invalid_response");
  }
  function projection(
    raw: RawIssue | RawProject,
    kind: "issue" | "project",
    org: Organization,
    confirmedAt: Date
  ) {
    validateResourceContext(raw, kind, org);
    const issue = kind === "issue" ? (raw as RawIssue) : null;
    const project = kind === "project" ? (raw as RawProject) : null;
    const state = issue?.state ?? project!.status;
    const knownTypes = issue
      ? ["triage", "backlog", "unstarted", "started", "completed", "canceled"]
      : ["backlog", "planned", "started", "paused", "completed", "canceled"];
    return parse(linearWorkResourceV1Schema, {
      identity: {
        provider: "linear",
        providerInstanceId: org.id,
        resourceType: kind,
        immutableResourceId: raw.id
      },
      title: issue?.title ?? project!.name,
      identifier: issue?.identifier ?? null,
      workspace: { id: org.id, name: org.name },
      teams: teams(issue ? [issue.team] : project!.teams.nodes),
      project: issue?.project ?? null,
      parentId: issue?.parent?.id ?? null,
      parentIdentifier: issue?.parent?.identifier ?? null,
      providerState: {
        id: state.id,
        name: state.name,
        type: knownTypes.includes(state.type) ? state.type : "unknown"
      },
      relationships: [
        ...(issue?.assignee?.id === context.viewerId ? ["assigned"] : []),
        ...(raw.creator?.id === context.viewerId ? ["author"] : []),
        ...(project?.lead?.id === context.viewerId ? ["lead"] : []),
        ...(project?.members.nodes.some(({ id }) => id === context.viewerId) ? ["member"] : [])
      ],
      priority: raw.priority,
      estimate: issue?.estimate ?? null,
      dueDate: issue?.dueDate ?? null,
      startDate: project ? sourceDate(project.startDate, project.startDateResolution) : null,
      targetDate: project ? sourceDate(project.targetDate, project.targetDateResolution) : null,
      externalUrl: raw.url,
      archivedAt: raw.archivedAt,
      providerUpdatedAt: raw.updatedAt,
      lastConfirmedAt: confirmedAt.toISOString()
    });
  }
  function fingerprint(operation: string, values: object) {
    return createHash("sha256")
      .update(JSON.stringify({ operation, context, values }))
      .digest("hex");
  }
  function after(handle: LinearProviderContinuation | undefined, key: string) {
    if (!handle) return { value: null, seen: new Set<string>() };
    const saved = handles.get(handle);
    if (!saved || saved.fingerprint !== key) throw new LinearWorkProviderError("invalid_context");
    handles.delete(handle);
    return { value: saved.after, seen: saved.seen };
  }
  function page<T>(
    items: readonly T[],
    pageInfo: z.output<typeof pageInfoSchema>,
    key: string,
    seen: Set<string>,
    confirmedAt: Date
  ): LinearProviderPage<T> {
    resources += items.length;
    if (resources > MAX_RESOURCES) throw new LinearWorkProviderError("budget_exceeded");
    if (pageInfo.endCursor && seen.has(pageInfo.endCursor))
      throw new LinearWorkProviderError("invalid_response");
    const continuation = pageInfo.hasNextPage
      ? Object.freeze({ kind: "linear_provider_continuation" as const })
      : null;
    if (continuation) {
      seen.add(pageInfo.endCursor!);
      handles.set(continuation, { fingerprint: key, after: pageInfo.endCursor!, seen });
    }
    return {
      items,
      continuation,
      complete: !pageInfo.hasNextPage,
      retryAt: blockedUntil,
      confirmedAt
    };
  }
  function selected(value: LinearSelectedScopeV1) {
    const scope = parse(linearSelectedScopeV1Schema, value, "invalid_context");
    return {
      teams: [...scope.teams]
        .sort((a, b) => a.teamId.localeCompare(b.teamId))
        .map((team) => ({
          ...team,
          projectIds: team.projectIds ? [...team.projectIds].sort() : null
        }))
    };
  }
  async function listWork(
    kind: "issue" | "project",
    value: { scope: LinearSelectedScopeV1; continuation?: LinearProviderContinuation } & ReadFilter
  ) {
    const scope = selected(value.scope);
    const search = parse(searchSchema, value.search, "invalid_context");
    const updatedSince = parse(sinceSchema, value.updatedSince, "invalid_context");
    const base = scopedFilter(scope, kind);
    const operation = kind === "issue" ? "issues" : "projects";
    const key = fingerprint(operation, { scope, search, updatedSince });
    const next = after(value.continuation, key);
    if (!base)
      return page<LinearWorkResourceV1>(
        [],
        { hasNextPage: false, endCursor: null },
        key,
        next.seen,
        clock()
      );
    const filter = {
      and: [
        base,
        ...(search
          ? [{ [kind === "issue" ? "title" : "name"]: { containsIgnoreCase: search } }]
          : []),
        ...(updatedSince ? [{ updatedAt: { gte: updatedSince } }] : [])
      ]
    };
    const teamIds = scope.teams.map(({ teamId }) => teamId);
    const variables = {
      after: next.value,
      filter,
      ...(kind === "project" ? { teamIds, viewerId: context.viewerId } : {})
    };
    const schema =
      kind === "issue"
        ? z.object({ viewer: viewerSchema, issues: connection(issueSchema, 50) }).strict()
        : z.object({ viewer: viewerSchema, projects: connection(projectSchema, 10) }).strict();
    const { data, confirmedAt } = await request(operation, variables, schema);
    const org = organization(data.viewer);
    const result = "issues" in data ? data.issues : data.projects;
    if (new Set(result.nodes.map(({ id }) => id)).size !== result.nodes.length)
      throw new LinearWorkProviderError("invalid_response");
    const items = result.nodes.map((raw) => projection(raw, kind, org, confirmedAt));
    if (
      items.some(
        (item) =>
          !linearResourceInSelectedScopeV1(item, scope) ||
          item.teams.some(({ id }) => !teamIds.includes(id))
      )
    )
      throw new LinearWorkProviderError("scope_mismatch");
    return page(items, result.pageInfo, key, next.seen, confirmedAt);
  }

  return {
    getRetryAt() {
      return blockedUntil ? new Date(blockedUntil) : null;
    },
    getWorkspaceContext() {
      return verifiedOrganization
        ? {
            workspaceId: verifiedOrganization.id,
            workspaceName: verifiedOrganization.name,
            workspaceUrlKey: verifiedOrganization.urlKey,
            viewerId: context.viewerId
          }
        : null;
    },
    /** Internal configured-default metadata only. Existing review v1 and the
     * unavailable runtime protocol do not consume or gain authority from it. */
    async getIssueDestinationV2(value: { teamId: string; scope: LinearSelectedScopeV1 }) {
      const id = parse(linearUuidSchema, value.teamId, "invalid_context");
      const scope = selected(value.scope);
      const selectedTeam = scope.teams.find(({ teamId }) => teamId === id);
      if (
        !selectedTeam ||
        (!selectedTeam.includeUnprojected && selectedTeam.projectIds?.length === 0)
      )
        throw new LinearWorkResourceOutOfScopeError();
      const { data, confirmedAt } = await request(
        "issueDestinationV2",
        { id },
        z.object({ viewer: viewerSchema, team: destinationTeamV2Schema.nullable() }).strict()
      );
      const org = organization(data.viewer);
      const team = data.team;
      if (!team || team.archivedAt) throw new LinearWorkProviderError("resource_unavailable");
      const relations = [team.defaultIssueState, team.triageIssueState];
      if (
        team.id !== id ||
        team.organization.id !== context.workspaceId ||
        team.states.nodes.some((state) => state.team.id !== id) ||
        relations.some((state) => state && state.team.id !== id)
      )
        throw new LinearWorkProviderError("identity_mismatch");
      if (
        team.states.pageInfo.hasNextPage ||
        team.states.nodes.some(({ archivedAt }) => archivedAt) ||
        relations.some((state) => state?.archivedAt)
      )
        throw new LinearWorkProviderError("invalid_response");
      const state = (metadata: z.output<typeof workflowSchema>) => ({
        id: metadata.id,
        name: metadata.name,
        type: metadata.type,
        position: metadata.position,
        updatedAt: metadata.updatedAt,
        teamId: metadata.team.id
      });
      try {
        const result = resolveLinearIssueDestinationContextV2({
          workspace: { id: org.id, name: org.name },
          viewerId: context.viewerId,
          team: { id, name: team.name, key: team.key },
          teamUpdatedAt: team.updatedAt,
          selectedTeam,
          triageEnabled: team.triageEnabled,
          triageState: team.triageIssueState ? state(team.triageIssueState) : null,
          defaultState: team.defaultIssueState ? state(team.defaultIssueState) : null,
          states: team.states.nodes.map(state),
          lastConfirmedAt: confirmedAt.toISOString()
        });
        resources += team.states.nodes.length + 1 + relations.filter(Boolean).length;
        return result;
      } catch {
        throw new LinearWorkProviderError("invalid_response");
      }
    },
    /** Private read for the future reviewed-issue capability. It supplies only
     * an unverified API-default candidate; it cannot enable or publish an issue. */
    async getIssueDestination(value: { teamId: string; scope: LinearSelectedScopeV1 }) {
      const id = parse(linearUuidSchema, value.teamId, "invalid_context");
      const scope = selected(value.scope);
      const selectedTeam = scope.teams.find(({ teamId }) => teamId === id);
      if (
        !selectedTeam ||
        (!selectedTeam.includeUnprojected && selectedTeam.projectIds?.length === 0)
      )
        throw new LinearWorkResourceOutOfScopeError();
      const { data, confirmedAt } = await request(
        "issueDestination",
        { id },
        z.object({ viewer: viewerSchema, team: destinationTeamSchema.nullable() }).strict()
      );
      const org = organization(data.viewer);
      const team = data.team;
      if (!team || team.archivedAt) throw new LinearWorkProviderError("resource_unavailable");
      if (
        team.id !== id ||
        team.organization.id !== context.workspaceId ||
        team.states.nodes.some((state) => state.team.id !== id) ||
        (team.triageIssueState && team.triageIssueState.team.id !== id)
      )
        throw new LinearWorkProviderError("identity_mismatch");
      if (
        team.states.pageInfo.hasNextPage ||
        team.states.nodes.some(({ archivedAt }) => archivedAt) ||
        team.triageIssueState?.archivedAt
      )
        throw new LinearWorkProviderError("invalid_response");
      const state = (metadata: z.output<typeof workflowSchema>) => ({
        id: metadata.id,
        name: metadata.name,
        type: metadata.type,
        position: metadata.position,
        updatedAt: metadata.updatedAt,
        teamId: metadata.team.id
      });
      try {
        const result = resolveLinearIssueDestinationContextV1({
          workspace: { id: org.id, name: org.name },
          viewerId: context.viewerId,
          team: { id, name: team.name, key: team.key },
          teamUpdatedAt: team.updatedAt,
          selectedTeam,
          triageEnabled: team.triageEnabled,
          triageState: team.triageIssueState ? state(team.triageIssueState) : null,
          states: team.states.nodes.map(state),
          lastConfirmedAt: confirmedAt.toISOString()
        });
        resources += team.states.nodes.length + 1 + (team.triageIssueState ? 1 : 0);
        return result;
      } catch {
        throw new LinearWorkProviderError("invalid_response");
      }
    },
    async listTeams(
      value: {
        teamIds?: readonly string[];
        search?: string;
        continuation?: LinearProviderContinuation;
      } = {}
    ) {
      const teamIds =
        value.teamIds === undefined
          ? undefined
          : parse(
              z
                .array(linearUuidSchema)
                .min(1)
                .max(100)
                .refine((ids) => new Set(ids).size === ids.length),
              value.teamIds,
              "invalid_context"
            ).sort();
      const search = parse(searchSchema, value.search, "invalid_context");
      const filter =
        teamIds || search
          ? {
              ...(teamIds ? { id: { in: teamIds } } : {}),
              ...(search ? { name: { containsIgnoreCase: search } } : {})
            }
          : undefined;
      const key = fingerprint("teams", { teamIds, search });
      const next = after(value.continuation, key);
      const { data, confirmedAt } = await request(
        "teams",
        { after: next.value, filter },
        z.object({ viewer: viewerSchema, teams: connection(teamSchema, 50) }).strict()
      );
      organization(data.viewer);
      return page(
        teams(data.teams.nodes, teamIds),
        data.teams.pageInfo,
        key,
        next.seen,
        confirmedAt
      );
    },
    async listProjectCatalog(value: {
      teamIds: readonly string[];
      projectIds?: readonly string[];
      search?: string;
      continuation?: LinearProviderContinuation;
    }) {
      const teamIds = parse(
        z
          .array(linearUuidSchema)
          .min(1)
          .max(100)
          .refine((ids) => new Set(ids).size === ids.length),
        value.teamIds,
        "invalid_context"
      ).sort();
      const projectIds =
        value.projectIds === undefined
          ? undefined
          : parse(
              z
                .array(linearUuidSchema)
                .min(1)
                .max(500)
                .refine((ids) => new Set(ids).size === ids.length),
              value.projectIds,
              "invalid_context"
            ).sort();
      const search = parse(searchSchema, value.search, "invalid_context");
      const base = { accessibleTeams: { some: { id: { in: teamIds } } } };
      const filter =
        projectIds || search
          ? {
              and: [
                base,
                ...(projectIds ? [{ id: { in: projectIds } }] : []),
                ...(search ? [{ name: { containsIgnoreCase: search } }] : [])
              ]
            }
          : base;
      const key = fingerprint("projectCatalog", { teamIds, projectIds, search });
      const next = after(value.continuation, key);
      const { data, confirmedAt } = await request(
        "projectCatalog",
        {
          after: next.value,
          teamIds,
          filter
        },
        z.object({ viewer: viewerSchema, projects: connection(catalogProjectSchema, 20) }).strict()
      );
      organization(data.viewer);
      const items = data.projects.nodes.map((project): LinearProviderProject => {
        if (project.teams.pageInfo.hasNextPage || project.teams.nodes.length === 0)
          throw new LinearWorkProviderError("invalid_response");
        if (projectIds && !projectIds.includes(project.id))
          throw new LinearWorkProviderError("scope_mismatch");
        return { id: project.id, name: project.name, teams: teams(project.teams.nodes, teamIds) };
      });
      if (new Set(items.map(({ id }) => id)).size !== items.length)
        throw new LinearWorkProviderError("invalid_response");
      return page(items, data.projects.pageInfo, key, next.seen, confirmedAt);
    },
    listIssues: (
      value: {
        scope: LinearSelectedScopeV1;
        continuation?: LinearProviderContinuation;
      } & ReadFilter
    ) => listWork("issue", value),
    listProjects: (
      value: {
        scope: LinearSelectedScopeV1;
        continuation?: LinearProviderContinuation;
      } & ReadFilter
    ) => listWork("project", value),
    async getResource(value: {
      kind: "issue" | "project";
      resourceId: string;
      scope: LinearSelectedScopeV1;
    }) {
      const kind = parse(z.enum(["issue", "project"]), value.kind, "invalid_context");
      const id = parse(linearUuidSchema, value.resourceId, "invalid_context");
      const scope = selected(value.scope);
      if (!scopedFilter(scope, kind)) throw new LinearWorkResourceOutOfScopeError();
      const teamIds = scope.teams.map(({ teamId }) => teamId);
      const schema =
        kind === "issue"
          ? z.object({ viewer: viewerSchema, issue: issueSchema.nullable() }).strict()
          : z.object({ viewer: viewerSchema, project: projectSchema.nullable() }).strict();
      const { data, confirmedAt } = await request(
        kind,
        { id, ...(kind === "project" ? { teamIds, viewerId: context.viewerId } : {}) },
        schema
      );
      const org = organization(data.viewer);
      const raw = "issue" in data ? data.issue : data.project;
      if (!raw) throw new LinearWorkProviderError("resource_unavailable");
      if (raw.id !== id) throw new LinearWorkProviderError("identity_mismatch");
      if (kind === "project" && !(raw as RawProject).teams.nodes.length) {
        // Only a named exact read has authority to classify this complete
        // filtered join. It supplies no projection and proves no deletion.
        validateResourceContext(raw, kind, org);
        throw new LinearWorkResourceOutOfScopeError();
      }
      const resource = projection(raw, kind, org, confirmedAt);
      if (
        !linearResourceInSelectedScopeV1(resource, scope) ||
        resource.teams.some(({ id }) => !teamIds.includes(id))
      )
        throw new LinearWorkResourceOutOfScopeError();
      resources += 1;
      return resource;
    }
  };
}
