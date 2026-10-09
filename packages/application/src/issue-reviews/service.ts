import { isDeepStrictEqual } from "node:util";

import { z } from "zod";

import {
  ApplicationError,
  conflictError,
  invalidInputError,
  readOnlyError,
  taskNotFoundError,
  unavailableError
} from "../errors";
import {
  linearGrantedScopesSchema,
  linearSelectedScopeV1Schema,
  linearUuidSchema,
  linearWorkResourceV1Schema
} from "../integrations/linear/contract-v1";
import {
  linearIssueDestinationContextV1Schema,
  type LinearIssueDestinationContextV1
} from "../integrations/linear/issue-destination-v1";
import { assertApplicationPrincipal, type ApplicationPrincipal } from "../principal";
import { boundedWorkSourceDisplayText } from "../work-sources/provider-adapter";
import {
  issueReviewBindingV1Schema,
  issueReviewDigestV1,
  issueReviewPrepareV1InputSchema,
  issueReviewPrepareV1OutputSchema,
  type IssueReviewBindingV1,
  type IssueReviewPrepareV1Input,
  type IssueReviewPrepareV1Output
} from "./schemas";

const connectionSchema = z
  .object({
    id: linearUuidSchema,
    providerSubjectId: linearUuidSchema,
    workspaceId: linearUuidSchema,
    viewerId: linearUuidSchema,
    grantRevision: z.number().int().positive(),
    scopeVersion: z.number().int().positive(),
    policyDigest: z.string().regex(/^[a-f0-9]{64}$/),
    accountLabel: boundedWorkSourceDisplayText(100),
    grantedScopes: linearGrantedScopesSchema,
    selectedScope: linearSelectedScopeV1Schema
  })
  .strict();
export type IssueReviewConnectionV1 = z.output<typeof connectionSchema>;
export interface IssueReviewApplicationPorts {
  entitlements: { canWrite(ownerId: string, now: Date): Promise<boolean> };
  assertAvailable(ownerId: string): Promise<void>;
  tasks: {
    getTask(
      ownerId: string,
      taskId: string
    ): Promise<{
      id: string;
      version: number;
      state: "active" | "completed" | "trashed";
      hasLinearSource: boolean;
    } | null>;
  };
  connections: {
    getConnection(ownerId: string, connectionId: string): Promise<IssueReviewConnectionV1 | null>;
  };
  destinations: {
    read(
      ownerId: string,
      connection: IssueReviewConnectionV1,
      input: IssueReviewPrepareV1Input
    ): Promise<{
      destination: LinearIssueDestinationContextV1;
      project: z.output<typeof linearWorkResourceV1Schema> | null;
    }>;
  };
  handles: {
    seal(ownerId: string, binding: IssueReviewBindingV1): Promise<string>;
    open(ownerId: string, handle: string): Promise<IssueReviewBindingV1>;
  };
  appOrigin: string;
  clock?: () => Date;
}
const changed = () =>
  conflictError("The issue review changed. Review it again before creating an issue.");
const unavailable = () => unavailableError("Issue preparation is temporarily unavailable.");

/** Browser and MCP share this boundary. No provider mutation or persistence port exists. */
export function createIssueReviewApplication(ports: IssueReviewApplicationPorts) {
  const clock = ports.clock ?? (() => new Date());
  const origin = new URL(ports.appOrigin);
  if (
    origin.origin !== ports.appOrigin ||
    origin.username ||
    origin.password ||
    (origin.protocol !== "https:" &&
      !(origin.protocol === "http:" && origin.hostname === "localhost"))
  )
    throw new Error("Issue reviews require an exact application origin.");

  async function authority(principal: ApplicationPrincipal) {
    assertApplicationPrincipal(principal);
    // Provider presentation is not an accepted exemption for issue preparation.
    if (principal.transport === "provider")
      throw new ApplicationError(
        "PERMISSION_DENIED",
        "Issue preparation requires browser or MCP authority."
      );
    principal.requireScope("tasks:read");
    principal.requireScope("external-issue-reviews:read");
    if (!(await ports.entitlements.canWrite(principal.ownerId, clock()))) throw readOnlyError();
    await ports.assertAvailable(principal.ownerId);
  }
  function parseInput(value: unknown) {
    const parsed = issueReviewPrepareV1InputSchema.safeParse(value);
    if (!parsed.success) throw invalidInputError();
    return parsed.data;
  }
  async function snapshot(owner: string, input: IssueReviewPrepareV1Input) {
    const taskValue = await ports.tasks.getTask(owner, input.taskId);
    const task = taskValue
      ? z
          .object({
            id: linearUuidSchema,
            version: z.number().int().nonnegative(),
            state: z.enum(["active", "completed", "trashed"]),
            hasLinearSource: z.boolean()
          })
          .strict()
          .parse(taskValue)
      : null;
    if (!task || task.id !== input.taskId || task.state === "trashed") throw taskNotFoundError();
    if (task.version !== input.taskVersion || task.hasLinearSource) throw changed();
    const value = await ports.connections.getConnection(owner, input.connectionId);
    if (!value) throw new ApplicationError("NOT_FOUND", "The issue account was not found.");
    const connection = connectionSchema.parse(value);
    if (connection.id !== input.connectionId) throw changed();
    const team = connection.selectedScope.teams.find(({ teamId }) => teamId === input.teamId);
    if (
      !team ||
      (!input.projectId && !team.includeUnprojected) ||
      (input.projectId && team.projectIds !== null && !team.projectIds.includes(input.projectId))
    )
      throw changed();
    return { task, connection };
  }
  async function load(principal: ApplicationPrincipal, input: IssueReviewPrepareV1Input) {
    await authority(principal);
    const initial = structuredClone(await snapshot(principal.ownerId, input));
    const received = await ports.destinations.read(principal.ownerId, initial.connection, input);
    const destination = linearIssueDestinationContextV1Schema.parse(received.destination);
    if (
      destination.workspace.id !== initial.connection.workspaceId ||
      destination.viewerId !== initial.connection.viewerId ||
      destination.team.id !== input.teamId ||
      !isDeepStrictEqual(destination.selectedTeam, {
        ...initial.connection.selectedScope.teams.find(({ teamId }) => teamId === input.teamId)!,
        projectIds:
          initial.connection.selectedScope.teams
            .find(({ teamId }) => teamId === input.teamId)!
            .projectIds?.slice()
            .sort() ?? null
      })
    )
      throw changed();
    const confirmed = Date.parse(destination.lastConfirmedAt);
    if (confirmed > clock().getTime() + 60_000 || confirmed < clock().getTime() - 120_000)
      throw changed();
    const projectResource = received.project
      ? linearWorkResourceV1Schema.parse(received.project)
      : null;
    if (
      (input.projectId === null) !== (projectResource === null) ||
      (projectResource &&
        (projectResource.identity.resourceType !== "project" ||
          projectResource.identity.immutableResourceId !== input.projectId ||
          projectResource.identity.providerInstanceId !== initial.connection.workspaceId ||
          projectResource.archivedAt ||
          Date.parse(projectResource.lastConfirmedAt) > clock().getTime() + 60_000 ||
          Date.parse(projectResource.lastConfirmedAt) < clock().getTime() - 120_000 ||
          !projectResource.teams.some(({ id }) => id === input.teamId)))
    )
      throw changed();
    await authority(principal);
    if (!isDeepStrictEqual(initial, await snapshot(principal.ownerId, input))) throw changed();
    const project = projectResource
      ? { id: projectResource.identity.immutableResourceId, name: projectResource.title }
      : null;
    const taskBacklink = new URL("/planner", origin);
    taskBacklink.searchParams.set("task", input.taskId);
    const exportedDescription = `${input.fields.description}${input.fields.description ? "\n\n" : ""}[Open in Uredan](${taskBacklink.toString()})`;
    const contentDigest = issueReviewDigestV1("content", [input.fields.title, exportedDescription]);
    const catalogDigest = issueReviewDigestV1("catalog", [
      destination.catalogDigest,
      projectResource
        ? [
            projectResource.identity,
            projectResource.title,
            [...projectResource.teams].sort((a, b) => a.id.localeCompare(b.id)),
            new Date(projectResource.providerUpdatedAt).toISOString()
          ]
        : null
    ]);
    const connection = initial.connection;
    const stable = {
      reviewVersion: 1 as const,
      provider: "linear" as const,
      taskId: input.taskId,
      taskVersion: input.taskVersion,
      connectionId: connection.id,
      providerSubjectId: connection.providerSubjectId,
      workspaceId: connection.workspaceId,
      viewerId: connection.viewerId,
      grantRevision: connection.grantRevision,
      scopeVersion: connection.scopeVersion,
      policyDigest: connection.policyDigest,
      teamId: input.teamId,
      projectId: input.projectId,
      catalogDigest,
      contentDigest
    };
    const reviewDigest = issueReviewDigestV1("review", [
      principal.ownerId,
      stable,
      connection.accountLabel,
      connection.grantedScopes,
      destination.workspace,
      destination.team,
      project,
      destination.apiDefaultCandidate,
      "creates_visible_issue_may_notify"
    ]);
    return {
      stable: { ...stable, reviewDigest },
      output: {
        provider: "linear" as const,
        taskId: input.taskId,
        taskVersion: input.taskVersion,
        connectionId: connection.id,
        accountLabel: connection.accountLabel,
        destination,
        project,
        fields: input.fields,
        exportedDescription,
        taskBacklink: taskBacklink.toString(),
        creationPermission: connection.grantedScopes.includes("issues:create")
          ? ("granted" as const)
          : ("required" as const),
        effect: "creates_visible_issue_may_notify" as const,
        publicationAuthorized: false as const,
        contentDigest,
        reviewDigest
      }
    };
  }
  async function safe<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof ApplicationError) throw error;
      throw unavailable();
    }
  }
  return {
    async prepare(
      principal: ApplicationPrincipal,
      value: unknown
    ): Promise<IssueReviewPrepareV1Output> {
      return safe(async () => {
        assertApplicationPrincipal(principal);
        const input = parseInput(value);
        const { stable, output } = await load(principal, input);
        const issuedAt = clock();
        const expiresAt = new Date(issuedAt.getTime() + 600_000).toISOString();
        const binding = issueReviewBindingV1Schema.parse({
          ...stable,
          issuedAt: issuedAt.toISOString(),
          expiresAt
        });
        const reviewHandle = await ports.handles.seal(principal.ownerId, binding);
        return issueReviewPrepareV1OutputSchema.parse({ ...output, expiresAt, reviewHandle });
      });
    },
    /** Internal revalidation for the later publication coordinator; not a dispatch. */
    async validateReview(principal: ApplicationPrincipal, value: unknown, handle: string) {
      return safe(async () => {
        await authority(principal);
        const input = parseInput(value);
        let binding: IssueReviewBindingV1;
        try {
          binding = issueReviewBindingV1Schema.parse(
            await ports.handles.open(principal.ownerId, handle)
          );
        } catch {
          throw changed();
        }
        if (
          Date.parse(binding.issuedAt) > clock().getTime() + 60_000 ||
          Date.parse(binding.expiresAt) <= clock().getTime()
        )
          throw changed();
        const { stable, output } = await load(principal, input);
        const { issuedAt: _issued, expiresAt: _expires, ...expected } = binding;
        if (
          !isDeepStrictEqual(stable, expected) ||
          Date.parse(binding.expiresAt) <= clock().getTime()
        )
          throw changed();
        return {
          binding,
          review: issueReviewPrepareV1OutputSchema.parse({
            ...output,
            expiresAt: binding.expiresAt,
            reviewHandle: handle
          })
        };
      });
    }
  };
}
export type IssueReviewApplication = ReturnType<typeof createIssueReviewApplication>;
