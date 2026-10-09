import { z } from "zod";

import {
  backlogWeekStartSchema,
  dateOnlySchema,
  opaqueCursorSchema,
  taskPrioritySchema
} from "../schemas";
import { TASK_NOTES_MAX_LENGTH, TASK_TITLE_MAX_LENGTH } from "../task-content-limits";
import { linearWorkResourceV1Schema } from "../integrations/linear/contract-v1";

const localIdSchema = z.uuid();
const boundedText = (maximum: number) => z.string().trim().min(1).max(maximum);

export const workSourceProviderSchema = z.literal("github");
export const externalWorkItemKindV1Schema = z.enum(["issue", "pull_request"]);
export const externalWorkItemKindSchema = z.enum(["issue", "pull_request", "discussion"]);
export const externalWorkItemLifecycleSchema = z.enum(["open", "draft", "closed", "merged"]);
export const externalWorkItemRelationshipSchema = z.enum([
  "none",
  "assigned",
  "review_requested",
  "author"
]);

function isSafeGithubItemUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.hostname.toLowerCase() !== "github.com" ||
      url.username ||
      url.password ||
      url.port ||
      url.search
    ) {
      return false;
    }
    const parts = url.pathname.split("/").filter(Boolean);
    return (
      parts.length === 4 &&
      /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,99})$/.test(parts[0]!) &&
      /^[A-Za-z0-9._-]{1,100}$/.test(parts[1]!) &&
      ["issues", "pull", "discussions"].includes(parts[2]!) &&
      /^[1-9]\d*$/.test(parts[3]!) &&
      url.pathname === `/${parts.join("/")}`
    );
  } catch {
    return false;
  }
}

export const githubExternalUrlSchema = z
  .url()
  .max(2_048)
  .refine(
    isSafeGithubItemUrl,
    "Expected a canonical GitHub Issue, Pull Request, or Discussion URL."
  )
  .overwrite((value) => {
    const url = new URL(value);
    url.hash = "";
    return url.toString();
  });

const externalWorkItemFields = {
  id: localIdSchema,
  provider: workSourceProviderSchema,
  title: boundedText(TASK_TITLE_MAX_LENGTH),
  lifecycleState: externalWorkItemLifecycleSchema,
  relationship: externalWorkItemRelationshipSchema,
  repository: z
    .object({
      owner: boundedText(100),
      name: boundedText(100),
      number: z.number().int().positive()
    })
    .strict(),
  accountLabels: z.array(boundedText(100)).max(25),
  externalUrl: githubExternalUrlSchema,
  providerUpdatedAt: z.iso.datetime({ offset: true }),
  lastConfirmedAt: z.iso.datetime({ offset: true }),
  stale: z.boolean()
} as const;

export const externalWorkItemV1Schema = z
  .object({
    ...externalWorkItemFields,
    itemKind: externalWorkItemKindV1Schema
  })
  .strict();

export const externalWorkItemSchema = z
  .object({
    ...externalWorkItemFields,
    itemKind: externalWorkItemKindSchema
  })
  .strict();

export const workSourceAvailableListInputSchema = z
  .object({
    query: z.string().trim().max(200).optional(),
    provider: workSourceProviderSchema.optional(),
    connectionId: localIdSchema.optional(),
    sourceContainer: z.string().trim().min(1).max(220).optional(),
    itemKind: externalWorkItemKindV1Schema.optional(),
    lifecycleState: externalWorkItemLifecycleSchema.optional(),
    relationship: externalWorkItemRelationshipSchema.optional(),
    pageSize: z.number().int().min(1).max(100).optional().default(50),
    cursor: opaqueCursorSchema.optional()
  })
  .strict();

export const workSourceAvailableListV2InputSchema = workSourceAvailableListInputSchema
  .omit({ cursor: true, itemKind: true })
  .extend({
    itemKind: externalWorkItemKindSchema.optional(),
    sourceOrganization: boundedText(100).optional(),
    updatedAfter: z.iso.datetime({ offset: true }).optional(),
    cursor: opaqueCursorSchema.optional()
  })
  .strict();

export const workSourceAvailableListOutputSchema = z
  .object({
    items: z.array(externalWorkItemV1Schema).max(100),
    nextCursor: opaqueCursorSchema.nullable(),
    sourcesConfigured: z.boolean()
  })
  .strict();

export const workSourceAvailableFacetsSchema = z
  .object({
    organizations: z.array(boundedText(100)).max(250),
    repositories: z
      .array(
        z
          .object({
            owner: boundedText(100),
            name: boundedText(100),
            sourceContainer: boundedText(220)
          })
          .strict()
      )
      .max(1_000)
  })
  .strict();

export const workSourceAvailableListV2OutputSchema = workSourceAvailableListOutputSchema
  .omit({ items: true })
  .extend({
    items: z.array(externalWorkItemSchema).max(100),
    facets: workSourceAvailableFacetsSchema
  })
  .strict();

const linearFields = linearWorkResourceV1Schema.shape;
// Frozen internal UUID transforms remain internal. Public schemas support JSON Schema.
const linearWorkspaceV3Schema = linearFields.workspace.extend({ id: localIdSchema });
const linearTeamV3Schema = linearFields.teams.element.extend({ id: localIdSchema });
const linearProjectV3Schema = linearFields.project.unwrap().extend({ id: localIdSchema });
export const linearAvailableWorkItemV3Schema = z
  .object({
    id: localIdSchema,
    provider: z.literal("linear"),
    itemKind: z.enum(["issue", "project"]),
    title: linearFields.title,
    identifier: linearFields.identifier,
    workspace: linearWorkspaceV3Schema,
    teams: z
      .array(linearTeamV3Schema)
      .min(1)
      .max(100)
      .refine((teams) => new Set(teams.map(({ id }) => id)).size === teams.length),
    project: linearProjectV3Schema.nullable(),
    parentIdentifier: linearFields.parentIdentifier,
    providerState: linearFields.providerState.omit({ id: true }),
    relationships: linearFields.relationships,
    priority: linearFields.priority,
    estimatePoints: linearFields.estimate,
    dueDate: linearFields.dueDate,
    startDate: linearFields.startDate,
    targetDate: linearFields.targetDate,
    archivedAt: linearFields.archivedAt,
    accountLabels: z.array(boundedText(100)).min(1).max(25),
    externalUrl: linearFields.externalUrl.nullable(),
    providerUpdatedAt: linearFields.providerUpdatedAt,
    lastConfirmedAt: linearFields.lastConfirmedAt,
    stale: z.boolean(),
    captureHandle: z
      .string()
      .min(1)
      .max(2_048)
      .regex(/^[A-Za-z0-9._-]+$/)
      .nullable()
  })
  .strict()
  .superRefine((value, context) => {
    if (
      (value.stale && (value.captureHandle || value.externalUrl)) ||
      (!value.stale && (!value.captureHandle || !value.externalUrl))
    )
      context.addIssue({ code: "custom", message: "Capture requires a fresh source." });
    if (value.externalUrl && new URL(value.externalUrl).pathname.split("/")[2] !== value.itemKind)
      context.addIssue({ code: "custom", message: "Source kind and link must agree." });
    if (
      value.itemKind === "project" &&
      (value.identifier ||
        value.project ||
        value.parentIdentifier ||
        value.estimatePoints !== null ||
        value.dueDate ||
        value.relationships.includes("assigned") ||
        ["triage", "unstarted"].includes(value.providerState.type))
    )
      context.addIssue({ code: "custom", message: "A project is one planning item." });
    if (
      value.itemKind === "issue" &&
      (!value.identifier ||
        value.teams.length !== 1 ||
        value.startDate ||
        value.targetDate ||
        value.relationships.some(
          (relationship) => relationship === "lead" || relationship === "member"
        ) ||
        ["planned", "paused"].includes(value.providerState.type))
    )
      context.addIssue({ code: "custom", message: "Issue context must remain distinct." });
    if (
      value.itemKind === "issue" &&
      value.externalUrl &&
      new URL(value.externalUrl).pathname.split("/")[3] !== value.identifier
    )
      context.addIssue({ code: "custom", message: "Issue identifier and link must agree." });
  });

export const linearAvailableListV3InputSchema = z
  .object({
    provider: z.literal("linear"),
    query: z.string().trim().max(200).optional(),
    facetQuery: z.string().trim().max(200).optional(),
    connectionId: localIdSchema.optional(),
    workspaceId: localIdSchema.optional(),
    teamId: localIdSchema.optional(),
    projectId: localIdSchema.optional(),
    unprojectedOnly: z.boolean().optional().default(false),
    itemKind: z.enum(["issue", "project"]).optional(),
    state: z
      .enum([
        "active",
        "all",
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
      .optional()
      .default("active"),
    includeArchived: z.boolean().optional().default(false),
    relationship: z.enum(["none", "assigned", "author", "lead", "member"]).optional(),
    subIssues: z.enum(["all", "parents", "sub_issues"]).optional().default("all"),
    updatedAfter: z.iso.datetime({ offset: true }).optional(),
    pageSize: z.number().int().min(1).max(100).optional().default(50),
    cursor: opaqueCursorSchema.optional()
  })
  .strict()
  .superRefine((value, context) => {
    if (value.projectId && value.unprojectedOnly)
      context.addIssue({
        code: "custom",
        message: "Project and unprojected filters are exclusive."
      });
    if (
      value.itemKind === "project" &&
      (value.projectId ||
        value.unprojectedOnly ||
        value.subIssues !== "all" ||
        value.relationship === "assigned" ||
        ["triage", "unstarted"].includes(value.state))
    )
      context.addIssue({ code: "custom", message: "Issue refinements cannot filter projects." });
    if (
      value.itemKind === "issue" &&
      (["lead", "member"].includes(value.relationship ?? "") ||
        ["planned", "paused"].includes(value.state))
    )
      context.addIssue({ code: "custom", message: "Project refinements cannot filter issues." });
  });
const githubAvailableListV3InputSchema = workSourceAvailableListV2InputSchema.extend({
  provider: z.literal("github")
});
export const workSourceAvailableListV3InputSchema = z.discriminatedUnion("provider", [
  githubAvailableListV3InputSchema,
  linearAvailableListV3InputSchema
]);
export const linearAvailableFacetsV3Schema = z
  .object({
    workspaces: z.array(linearWorkspaceV3Schema).max(25),
    accounts: z
      .array(
        z
          .object({
            connectionId: localIdSchema,
            workspaceId: localIdSchema,
            label: boundedText(100),
            state: z.enum(["healthy", "paused", "degraded"])
          })
          .strict()
      )
      .max(25),
    teams: z.array(linearTeamV3Schema.extend({ workspaceId: localIdSchema })).max(100),
    projects: z.array(linearProjectV3Schema.extend({ workspaceId: localIdSchema })).max(100),
    limited: z.object({ teams: z.boolean(), projects: z.boolean() }).strict()
  })
  .strict();
export const workSourceAvailableListV3OutputSchema = z.discriminatedUnion("provider", [
  workSourceAvailableListV2OutputSchema.extend({ provider: z.literal("github") }),
  z
    .object({
      provider: z.literal("linear"),
      items: z.array(linearAvailableWorkItemV3Schema).max(100),
      nextCursor: opaqueCursorSchema.nullable(),
      sourcesConfigured: z.boolean(),
      facets: linearAvailableFacetsV3Schema
    })
    .strict()
]);

const destinationAnchors = {
  beforeTaskId: localIdSchema.optional(),
  afterTaskId: localIdSchema.optional()
} as const;

function exclusiveAnchors(
  value: { beforeTaskId?: string; afterTaskId?: string },
  context: z.RefinementCtx
) {
  if (value.beforeTaskId && value.afterTaskId) {
    context.addIssue({
      code: "custom",
      message: "A destination can use a before or after anchor, not both.",
      path: ["afterTaskId"]
    });
  }
}

const braindumpDestinationSchema = z
  .object({ kind: z.literal("braindump"), ...destinationAnchors })
  .strict()
  .superRefine(exclusiveAnchors);
const plannerDateDestinationSchema = z
  .object({ kind: z.literal("planner_date"), plannedDate: dateOnlySchema, ...destinationAnchors })
  .strict()
  .superRefine(exclusiveAnchors);
const weeklyBacklogDestinationSchema = z
  .object({
    kind: z.literal("weekly_backlog"),
    backlogWeekStart: backlogWeekStartSchema,
    ...destinationAnchors
  })
  .strict()
  .superRefine(exclusiveAnchors);
const todayDestinationSchema = z.object({ kind: z.literal("today") }).strict();
const allTasksDestinationSchema = z.object({ kind: z.literal("all_tasks") }).strict();
const importantDestinationSchema = z.object({ kind: z.literal("important") }).strict();
const listDestinationSchema = z.object({ kind: z.literal("list"), listId: localIdSchema }).strict();
const quickAddDestinationSchema = z.object({ kind: z.literal("quick_add") }).strict();
export const workItemTaskDestinationSchema = z.discriminatedUnion("kind", [
  braindumpDestinationSchema,
  plannerDateDestinationSchema,
  weeklyBacklogDestinationSchema,
  todayDestinationSchema,
  allTasksDestinationSchema,
  importantDestinationSchema,
  listDestinationSchema,
  quickAddDestinationSchema
]);

const explicitTaskDraftSchema = z
  .object({
    title: z.string().trim().min(1).max(TASK_TITLE_MAX_LENGTH).optional(),
    notes: z.string().max(TASK_NOTES_MAX_LENGTH).nullable().optional(),
    plannedMinutes: z.number().int().min(1).max(1_440).nullable().optional(),
    plannedDate: dateOnlySchema.nullable().optional(),
    backlogWeekStart: backlogWeekStartSchema.nullable().optional(),
    priority: taskPrioritySchema.optional(),
    listId: localIdSchema.nullable().optional(),
    dueDate: dateOnlySchema.nullable().optional(),
    dueTime: z
      .string()
      .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
      .nullable()
      .optional(),
    labelIds: z.array(localIdSchema).max(100).optional()
  })
  .strict()
  .refine(
    ({ plannedDate, backlogWeekStart }) => !(plannedDate && backlogWeekStart),
    "A task draft cannot use both a planned date and Weekly Backlog."
  )
  .refine(({ dueDate, dueTime }) => dueDate || !dueTime, "A due time requires a due date.");

export const workItemCreateTaskInputSchema = z
  .object({
    itemId: localIdSchema,
    destination: workItemTaskDestinationSchema,
    taskDraft: explicitTaskDraftSchema.optional(),
    idempotencyKey: localIdSchema
  })
  .strict()
  .refine(
    ({ destination, taskDraft }) => destination.kind !== "quick_add" || Boolean(taskDraft?.title),
    "Quick Add requires an explicit task draft."
  );

export const workItemCreateTaskOutputSchema = z
  .object({
    itemId: localIdSchema,
    taskId: localIdSchema,
    linkId: localIdSchema,
    result: z.enum(["created", "already_linked"]),
    destination: workItemTaskDestinationSchema
  })
  .strict();

const githubWorkItemCreateTaskV2InputSchema = workItemCreateTaskInputSchema.safeExtend({
  provider: z.literal("github")
});
const linearWorkItemCreateTaskV2InputSchema = z
  .object({
    provider: z.literal("linear"),
    captureHandle: z.string().min(1).max(2_048),
    destination: workItemTaskDestinationSchema,
    taskDraft: explicitTaskDraftSchema.optional(),
    idempotencyKey: localIdSchema
  })
  .strict()
  .refine(
    ({ destination, taskDraft }) => destination.kind !== "quick_add" || Boolean(taskDraft?.title),
    "Quick Add requires an explicit task draft."
  );
export const workItemCreateTaskV2InputSchema = z
  .discriminatedUnion("provider", [
    githubWorkItemCreateTaskV2InputSchema,
    linearWorkItemCreateTaskV2InputSchema
  ])
  .superRefine(({ destination, taskDraft }, context) => {
    if (
      destination.kind !== "quick_add" &&
      taskDraft &&
      [
        "plannedDate",
        "backlogWeekStart",
        "priority",
        "listId",
        "dueDate",
        "dueTime",
        "labelIds"
      ].some((key) => key in taskDraft)
    )
      context.addIssue({
        code: "custom",
        message: "Destination properties require an explicit Quick Add draft.",
        path: ["taskDraft"]
      });
    if (taskDraft?.labelIds && new Set(taskDraft.labelIds).size !== taskDraft.labelIds.length)
      context.addIssue({
        code: "custom",
        message: "Label IDs must be unique.",
        path: ["taskDraft", "labelIds"]
      });
  });
export const workItemCreateTaskV2OutputSchema = z
  .object({
    provider: z.enum(["github", "linear"]),
    itemId: localIdSchema,
    taskId: localIdSchema,
    linkId: localIdSchema,
    result: z.enum(["created", "already_linked"]),
    requestedDestination: workItemTaskDestinationSchema
  })
  .strict();

export const taskExternalSourceUnlinkInputSchema = z
  .object({
    taskId: localIdSchema,
    expectedLinkVersion: z.number().int().positive(),
    idempotencyKey: localIdSchema
  })
  .strict();

export const taskExternalSourceUnlinkOutputSchema = z
  .object({
    taskId: localIdSchema,
    itemId: localIdSchema,
    unlinked: z.literal(true)
  })
  .strict();

export const gmailTaskIntegrationSourceSchema = z
  .object({
    kind: z.literal("gmail"),
    linkId: localIdSchema,
    externalHref: z.url().max(2_048).nullable(),
    accountLabel: boundedText(100).nullable(),
    connectionState: z.enum(["connected", "disconnected"]),
    sourceState: z.enum(["available", "unavailable"]),
    draftThreadAvailable: z.boolean(),
    capturedAt: z.iso.datetime({ offset: true }),
    lastConfirmedAt: z.iso.datetime({ offset: true }),
    linkVersion: z.number().int().positive()
  })
  .strict();

export const taskIntegrationSourceSchema = z.discriminatedUnion("kind", [
  gmailTaskIntegrationSourceSchema
]);

export const taskIntegrationSourcesListInputSchema = z.object({ taskId: localIdSchema }).strict();

export const taskIntegrationSourcesListOutputSchema = z
  .object({
    taskId: localIdSchema,
    sources: z.array(taskIntegrationSourceSchema).max(100)
  })
  .strict();

export const linearTaskIntegrationSourceSchema = z
  .object({
    kind: z.literal("linear"),
    linkId: localIdSchema,
    resourceKind: z.enum(["issue", "project"]),
    title: linearWorkResourceV1Schema.shape.title,
    identifier: linearWorkResourceV1Schema.shape.identifier,
    workspaceName: linearWorkResourceV1Schema.shape.workspace.shape.name.nullable(),
    externalHref: linearWorkResourceV1Schema.shape.externalUrl.nullable(),
    accountLabels: z.array(linearWorkResourceV1Schema.shape.workspace.shape.name).max(25),
    connectionState: z.enum(["connected", "disconnected"]),
    sourceState: z.enum(["available", "unavailable"]),
    relationshipMode: z.enum(["created_from", "attached"]),
    capturedAt: z.iso.datetime({ offset: true }),
    lastConfirmedAt: z.iso.datetime({ offset: true }),
    linkVersion: z.number().int().positive().max(2_147_483_647)
  })
  .strict()
  .superRefine((source, context) => {
    if (
      (source.externalHref &&
        new URL(source.externalHref).pathname.split("/")[2] !== source.resourceKind) ||
      (source.resourceKind === "project" && source.identifier !== null) ||
      (source.sourceState === "available" &&
        (!source.externalHref || source.connectionState !== "connected")) ||
      (source.sourceState === "unavailable" && source.externalHref !== null)
    )
      context.addIssue({ code: "custom", message: "Source availability and identity must agree." });
  });

export const taskIntegrationSourceV2Schema = z.discriminatedUnion("kind", [
  gmailTaskIntegrationSourceSchema,
  linearTaskIntegrationSourceSchema
]);
export const taskIntegrationSourcesListV2OutputSchema = z
  .object({ taskId: localIdSchema, sources: z.array(taskIntegrationSourceV2Schema).max(100) })
  .strict();

export const taskIntegrationSourceDetachInputSchema = z
  .object({
    taskId: localIdSchema,
    linkId: localIdSchema,
    expectedLinkVersion: z.number().int().positive(),
    idempotencyKey: localIdSchema
  })
  .strict();

export const taskIntegrationSourceDetachOutputSchema = z
  .object({
    taskId: localIdSchema,
    linkId: localIdSchema,
    detached: z.literal(true)
  })
  .strict();

export const taskIntegrationSourceDetachV2InputSchema = taskIntegrationSourceDetachInputSchema
  .extend({ expectedLinkVersion: z.number().int().positive().max(2_147_483_647) })
  .strict();

export const workSourceCapabilitySchemasById = {
  "work_sources.available.list_v3": {
    input: workSourceAvailableListV3InputSchema,
    output: workSourceAvailableListV3OutputSchema
  },
  "work_sources.available.list": {
    input: workSourceAvailableListInputSchema,
    output: workSourceAvailableListOutputSchema
  },
  "work_sources.available.list_v2": {
    input: workSourceAvailableListV2InputSchema,
    output: workSourceAvailableListV2OutputSchema
  },
  "work_sources.items.create_task_v2": {
    input: workItemCreateTaskV2InputSchema,
    output: workItemCreateTaskV2OutputSchema
  },
  "work_sources.items.create_task": {
    input: workItemCreateTaskInputSchema,
    output: workItemCreateTaskOutputSchema
  },
  "tasks.external_source.unlink": {
    input: taskExternalSourceUnlinkInputSchema,
    output: taskExternalSourceUnlinkOutputSchema
  },
  "tasks.integration_sources.list_v1": {
    input: taskIntegrationSourcesListInputSchema,
    output: taskIntegrationSourcesListOutputSchema
  },
  "tasks.integration_sources.detach_v1": {
    input: taskIntegrationSourceDetachInputSchema,
    output: taskIntegrationSourceDetachOutputSchema
  },
  "tasks.integration_sources.list_v2": {
    input: taskIntegrationSourcesListInputSchema,
    output: taskIntegrationSourcesListV2OutputSchema
  },
  "tasks.integration_sources.detach_v2": {
    input: taskIntegrationSourceDetachV2InputSchema,
    output: taskIntegrationSourceDetachOutputSchema
  }
} as const;

export type ExternalWorkItem = z.output<typeof externalWorkItemSchema>;
export type LinearAvailableWorkItemV3 = z.output<typeof linearAvailableWorkItemV3Schema>;
export type LinearAvailableListV3Input = z.output<typeof linearAvailableListV3InputSchema>;
export type WorkSourceAvailableListV3Input = z.output<typeof workSourceAvailableListV3InputSchema>;
export type WorkSourceAvailableListV3Output = z.output<
  typeof workSourceAvailableListV3OutputSchema
>;
export type WorkSourceAvailableListInput = z.output<typeof workSourceAvailableListInputSchema>;
export type WorkSourceAvailableListOutput = z.output<typeof workSourceAvailableListOutputSchema>;
export type WorkSourceAvailableListV2Input = z.output<typeof workSourceAvailableListV2InputSchema>;
export type WorkSourceAvailableListV2Output = z.output<
  typeof workSourceAvailableListV2OutputSchema
>;
export type WorkItemTaskDestination = z.output<typeof workItemTaskDestinationSchema>;
export type WorkItemCreateTaskInput = z.output<typeof workItemCreateTaskInputSchema>;
export type WorkItemCreateTaskOutput = z.output<typeof workItemCreateTaskOutputSchema>;
export type TaskExternalSourceUnlinkInput = z.output<typeof taskExternalSourceUnlinkInputSchema>;
export type TaskExternalSourceUnlinkOutput = z.output<typeof taskExternalSourceUnlinkOutputSchema>;
export type GmailTaskIntegrationSource = z.output<typeof gmailTaskIntegrationSourceSchema>;
export type TaskIntegrationSource = z.output<typeof taskIntegrationSourceSchema>;
export type LinearTaskIntegrationSource = z.output<typeof linearTaskIntegrationSourceSchema>;
export type TaskIntegrationSourceV2 = z.output<typeof taskIntegrationSourceV2Schema>;
export type TaskIntegrationSourcesListV2Output = z.output<
  typeof taskIntegrationSourcesListV2OutputSchema
>;
export type TaskIntegrationSourcesListInput = z.output<
  typeof taskIntegrationSourcesListInputSchema
>;
export type TaskIntegrationSourcesListOutput = z.output<
  typeof taskIntegrationSourcesListOutputSchema
>;
export type TaskIntegrationSourceDetachInput = z.output<
  typeof taskIntegrationSourceDetachInputSchema
>;
export type TaskIntegrationSourceDetachOutput = z.output<
  typeof taskIntegrationSourceDetachOutputSchema
>;
export type WorkSourceCapabilityId = keyof typeof workSourceCapabilitySchemasById;

export type WorkItemCreateTaskV2Input = z.output<typeof workItemCreateTaskV2InputSchema>;
export type WorkItemCreateTaskV2Output = z.output<typeof workItemCreateTaskV2OutputSchema>;
