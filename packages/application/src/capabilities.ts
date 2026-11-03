import { z } from "zod";

import { accountExportCapabilitySchemasById } from "./account-export/schemas";
import { externalIssueCapabilitySchemasById } from "./external-issues/schemas";

import { issueReviewCapabilitySchemasById } from "./issue-reviews/schemas";
import { issueReviewV2CapabilitySchemasById } from "./issue-reviews/schemas-v2";

import rawCapabilityManifest from "./capability-manifest.json";
import rawCapabilityRegistry from "./capability-registry.json";
import {
  calendarCapabilitySchemasById,
  type CalendarCapabilityId as CalendarManifestCapabilityId
} from "./calendar/schemas";
import {
  externalDraftCapabilitySchemasById,
  type ExternalDraftCapabilityId as ExternalDraftManifestCapabilityId
} from "./external-drafts/schemas";
import {
  gmailAppsScriptCaptureRequestSchemaV1,
  gmailAppsScriptCaptureResultSchemaV1
} from "./integrations/gmail/apps-script-capture-v1";
import { linearAdministrationCapabilitySchemasById } from "./integrations/linear/administration-v1";
import { slackAdministrationCapabilitySchemasById } from "./integrations/slack/administration-v1";
import { linearRetentionCapabilitySchemasById } from "./integrations/linear/retention-v1";
import { linearReconciliationCapabilitySchemasById } from "./integrations/linear/reconciliation-v1";
import { azureDevOpsWorkSyncCapabilitySchemasById } from "./integrations/azure-devops/work-sync-v1";
import { linearResourceAdministrationCapabilitySchemasById } from "./integrations/linear/resource-administration-v1";
import {
  workSourceCapabilitySchemasById,
  type WorkSourceCapabilityId as WorkSourceManifestCapabilityId
} from "./work-sources/schemas";
import {
  applicationScopeSchema,
  preferencesGetInputSchema,
  preferencesOutputSchema,
  preferencesUpdateInputSchema,
  weeklyReviewCompleteInputSchema,
  weeklyReviewCompleteOutputSchema,
  weeklyReviewStatusInputSchema,
  weeklyReviewStatusOutputSchema,
  taskCreateInputSchema,
  taskDeleteInputSchema,
  taskDeleteOutputSchema,
  taskGetInputSchema,
  taskGetOutputSchema,
  taskMoveInputSchema,
  taskMutationOutputSchema,
  taskReorderInputSchema,
  tasksListInputSchema,
  tasksListOutputSchema,
  taskSetCompletedInputSchema,
  taskUpdateInputSchema
} from "./schemas";
import {
  advancedCapabilitySchemasById,
  type AdvancedTaskReadCapabilityId
} from "./tasks/advanced/capability-schemas";
import {
  capabilitySchemasById as personalTaskCapabilitySchemasById,
  type CoreTaskReadCapabilityId
} from "./tasks/schemas";

export const capabilityIds = [
  "tasks.list",
  "tasks.get",
  "tasks.create",
  "tasks.update",
  "tasks.set_completion",
  "tasks.move",
  "tasks.reorder",
  "tasks.delete",
  "preferences.read",
  "preferences.update",
  "weeklyreview.status",
  "weeklyreview.complete"
] as const;

export type CapabilityId = (typeof capabilityIds)[number];

const schemaNames = [
  "tasksListInput",
  "tasksListOutput",
  "taskGetInput",
  "taskGetOutput",
  "taskCreateInput",
  "taskUpdateInput",
  "taskSetCompletedInput",
  "taskMoveInput",
  "taskReorderInput",
  "taskDeleteInput",
  "taskMutationOutput",
  "taskDeleteOutput",
  "preferencesGetInput",
  "preferencesUpdateInput",
  "preferencesOutput",
  "weeklyReviewStatusInput",
  "weeklyReviewStatusOutput",
  "weeklyReviewCompleteInput",
  "weeklyReviewCompleteOutput"
] as const;

const toolAnnotationsSchema = z
  .object({
    readOnlyHint: z.boolean(),
    destructiveHint: z.boolean(),
    idempotentHint: z.boolean(),
    openWorldHint: z.boolean()
  })
  .strict();

const mcpMappingSchema = z
  .object({
    tool: z.string().regex(/^[a-z][a-z0-9_]*$/),
    scope: applicationScopeSchema,
    schemaVersion: z.literal(1),
    annotations: toolAnnotationsSchema
  })
  .strict();

const exemptionSchema = z
  .object({
    category: z.enum([
      "presentation",
      "authentication",
      "billing",
      "account-administration",
      "internal-operation"
    ]),
    reason: z.string().trim().min(1).max(500)
  })
  .strict();

const capabilityRegistrySchema = z
  .object({
    registryVersion: z.literal(1),
    capabilities: z.array(
      z
        .object({
          id: z.enum(capabilityIds),
          useCase: z.string().regex(/^[a-z][A-Za-z0-9]*$/),
          inputSchema: z.enum(schemaNames),
          outputSchema: z.enum(schemaNames),
          browser: z
            .object({
              adapter: z.string().trim().min(1),
              schemaVersion: z.literal(1)
            })
            .strict(),
          mcp: mcpMappingSchema.nullable(),
          exemption: exemptionSchema.nullable()
        })
        .strict()
        .refine(({ mcp, exemption }) => (mcp === null) !== (exemption === null), {
          message: "A capability requires exactly one MCP mapping or an explicit exemption."
        })
    )
  })
  .strict();

export const capabilityRegistry = capabilityRegistrySchema.parse(rawCapabilityRegistry);

const registeredIds = new Set(capabilityRegistry.capabilities.map(({ id }) => id));
if (
  registeredIds.size !== capabilityIds.length ||
  capabilityIds.some((capabilityId) => !registeredIds.has(capabilityId))
) {
  throw new Error(
    "The application capability registry does not contain every stable capability ID."
  );
}

export const capabilitySchemaBindings = {
  "tasks.list": {
    inputName: "tasksListInput",
    outputName: "tasksListOutput",
    input: tasksListInputSchema,
    output: tasksListOutputSchema
  },
  "tasks.get": {
    inputName: "taskGetInput",
    outputName: "taskGetOutput",
    input: taskGetInputSchema,
    output: taskGetOutputSchema
  },
  "tasks.create": {
    inputName: "taskCreateInput",
    outputName: "taskMutationOutput",
    input: taskCreateInputSchema,
    output: taskMutationOutputSchema
  },
  "tasks.update": {
    inputName: "taskUpdateInput",
    outputName: "taskMutationOutput",
    input: taskUpdateInputSchema,
    output: taskMutationOutputSchema
  },
  "tasks.set_completion": {
    inputName: "taskSetCompletedInput",
    outputName: "taskMutationOutput",
    input: taskSetCompletedInputSchema,
    output: taskMutationOutputSchema
  },
  "tasks.move": {
    inputName: "taskMoveInput",
    outputName: "taskMutationOutput",
    input: taskMoveInputSchema,
    output: taskMutationOutputSchema
  },
  "tasks.reorder": {
    inputName: "taskReorderInput",
    outputName: "taskMutationOutput",
    input: taskReorderInputSchema,
    output: taskMutationOutputSchema
  },
  "tasks.delete": {
    inputName: "taskDeleteInput",
    outputName: "taskDeleteOutput",
    input: taskDeleteInputSchema,
    output: taskDeleteOutputSchema
  },
  "preferences.read": {
    inputName: "preferencesGetInput",
    outputName: "preferencesOutput",
    input: preferencesGetInputSchema,
    output: preferencesOutputSchema
  },
  "preferences.update": {
    inputName: "preferencesUpdateInput",
    outputName: "preferencesOutput",
    input: preferencesUpdateInputSchema,
    output: preferencesOutputSchema
  },
  "weeklyreview.status": {
    inputName: "weeklyReviewStatusInput",
    outputName: "weeklyReviewStatusOutput",
    input: weeklyReviewStatusInputSchema,
    output: weeklyReviewStatusOutputSchema
  },
  "weeklyreview.complete": {
    inputName: "weeklyReviewCompleteInput",
    outputName: "weeklyReviewCompleteOutput",
    input: weeklyReviewCompleteInputSchema,
    output: weeklyReviewCompleteOutputSchema
  }
} as const satisfies Record<
  CapabilityId,
  {
    inputName: (typeof schemaNames)[number];
    outputName: (typeof schemaNames)[number];
    input: z.ZodType;
    output: z.ZodType;
  }
>;

for (const entry of capabilityRegistry.capabilities) {
  const binding = capabilitySchemaBindings[entry.id];
  if (entry.inputSchema !== binding.inputName || entry.outputSchema !== binding.outputName) {
    throw new Error(`Capability ${entry.id} does not match its canonical schema binding.`);
  }
}

export const mcpCapabilityRegistrations = capabilityRegistry.capabilities.flatMap((entry) => {
  if (entry.mcp === null) return [];
  const schemas = capabilitySchemaBindings[entry.id];
  return [
    {
      capabilityId: entry.id,
      useCase: entry.useCase,
      name: entry.mcp.tool,
      scope: entry.mcp.scope,
      schemaVersion: entry.mcp.schemaVersion,
      annotations: entry.mcp.annotations,
      inputSchema: schemas.input,
      outputSchema: schemas.output
    }
  ];
});

export type CapabilityRegistry = typeof capabilityRegistry;
export type CapabilityRegistryEntry = CapabilityRegistry["capabilities"][number];
export type McpCapabilityRegistration = (typeof mcpCapabilityRegistrations)[number];

const taskCapabilitySchemasById = {
  ...personalTaskCapabilitySchemasById,
  ...advancedCapabilitySchemasById
};

const manifestCapabilitySchemasById = {
  ...accountExportCapabilitySchemasById,
  ...externalIssueCapabilitySchemasById,
  ...issueReviewCapabilitySchemasById,
  ...issueReviewV2CapabilitySchemasById,
  ...linearRetentionCapabilitySchemasById,
  ...linearReconciliationCapabilitySchemasById,
  ...azureDevOpsWorkSyncCapabilitySchemasById,
  ...linearAdministrationCapabilitySchemasById,
  ...slackAdministrationCapabilitySchemasById,
  ...linearResourceAdministrationCapabilitySchemasById,
  ...taskCapabilitySchemasById,
  ...calendarCapabilitySchemasById,
  ...workSourceCapabilitySchemasById,
  ...externalDraftCapabilitySchemasById,
  "gmail.current_message.capture_v1": {
    input: gmailAppsScriptCaptureRequestSchemaV1,
    output: gmailAppsScriptCaptureResultSchemaV1
  }
};

export type TaskCapabilityId = keyof typeof taskCapabilitySchemasById;
export type TaskReadCapabilityId = CoreTaskReadCapabilityId | AdvancedTaskReadCapabilityId;
export type { CalendarManifestCapabilityId };
export type { ExternalDraftManifestCapabilityId };
export type { WorkSourceManifestCapabilityId };

const taskExemptionCategorySchema = z.enum([
  "presentation",
  "sign-in",
  "billing",
  "account-administration",
  "internal-operations"
]);

const taskBrowserMappingSchema = z
  .object({
    kind: z.enum(["route", "component"]),
    entrypoint: z.string().min(1),
    operation: z.string().min(1)
  })
  .strict();

const taskMcpMappingSchema = z
  .object({
    tool: z.string().regex(/^[a-z][a-z0-9_]*$/),
    scope: applicationScopeSchema,
    additionalScopes: z.array(applicationScopeSchema).max(4).optional().default([])
  })
  .strict()
  .superRefine(({ scope, additionalScopes }, context) => {
    if (additionalScopes.includes(scope)) {
      context.addIssue({
        code: "custom",
        message: "An MCP scope cannot also be listed as an additional scope.",
        path: ["additionalScopes"]
      });
    }
    if (new Set(additionalScopes).size !== additionalScopes.length) {
      context.addIssue({
        code: "custom",
        message: "Additional MCP scopes must be unique.",
        path: ["additionalScopes"]
      });
    }
  });

const taskExemptionSchema = z
  .object({
    category: taskExemptionCategorySchema,
    adr: z.string().regex(/^docs\/adr\/\d{4}[-a-z0-9]*\.md(?:#[-a-z0-9]+)?$/),
    reason: z.string().min(1)
  })
  .strict();

export const capabilityDefinitionSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/),
    description: z.string().min(1),
    application: z.string().regex(/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/),
    authentication: z.enum(["required", "none"]),
    data: z.enum(["user", "public", "none"]),
    mode: z.enum(["read", "write", "delete"]),
    inputSchema: z.string().regex(/^[a-z][a-z0-9_.]*\.v\d+$/),
    outputSchema: z.string().regex(/^[a-z][a-z0-9_.]*\.v\d+$/),
    browser: taskBrowserMappingSchema.nullable(),
    mcp: taskMcpMappingSchema.nullable(),
    exemption: taskExemptionSchema.nullable()
  })
  .strict();

export const capabilityManifestSchema = z
  .object({
    version: z.literal(1),
    capabilities: z.array(capabilityDefinitionSchema).min(1)
  })
  .strict();

const taskManifest = capabilityManifestSchema.parse(rawCapabilityManifest);
const taskSchemaCapabilityIds = Object.keys(taskCapabilitySchemasById) as TaskCapabilityId[];
const calendarSchemaCapabilityIds = Object.keys(
  calendarCapabilitySchemasById
) as CalendarManifestCapabilityId[];
const workSourceSchemaCapabilityIds = Object.keys(
  workSourceCapabilitySchemasById
) as WorkSourceManifestCapabilityId[];
const externalDraftSchemaCapabilityIds = Object.keys(
  externalDraftCapabilitySchemasById
) as ExternalDraftManifestCapabilityId[];
const manifestSchemaCapabilityIds = Object.keys(manifestCapabilitySchemasById);
const taskManifestCapabilityIds = taskManifest.capabilities.map(({ id }) => id);

if (
  manifestSchemaCapabilityIds.length !== taskManifestCapabilityIds.length ||
  manifestSchemaCapabilityIds.some((id) => !taskManifestCapabilityIds.includes(id))
) {
  throw new Error("The capability manifest and application schemas must declare the same IDs.");
}

export type CapabilityDefinition = z.output<typeof capabilityDefinitionSchema>;
export type TaskCapabilityRegistryEntry<Id extends TaskCapabilityId = TaskCapabilityId> =
  CapabilityDefinition & {
    id: Id;
    schemas: (typeof taskCapabilitySchemasById)[Id];
  };

export const taskCapabilityRegistry = Object.fromEntries(
  taskSchemaCapabilityIds.map((id) => {
    const definition = taskManifest.capabilities.find((candidate) => candidate.id === id);
    if (!definition) throw new Error(`Capability ${id} is missing from the manifest.`);
    return [
      id,
      {
        ...definition,
        id,
        schemas: taskCapabilitySchemasById[id]
      }
    ];
  })
) as { [Id in TaskCapabilityId]: TaskCapabilityRegistryEntry<Id> };

export type CalendarCapabilityRegistryEntry<
  Id extends CalendarManifestCapabilityId = CalendarManifestCapabilityId
> = CapabilityDefinition & {
  id: Id;
  schemas: (typeof calendarCapabilitySchemasById)[Id];
};

export const calendarCapabilityRegistry = Object.fromEntries(
  calendarSchemaCapabilityIds.map((id) => {
    const definition = taskManifest.capabilities.find((candidate) => candidate.id === id);
    if (!definition) throw new Error(`Capability ${id} is missing from the manifest.`);
    return [
      id,
      {
        ...definition,
        id,
        schemas: calendarCapabilitySchemasById[id]
      }
    ];
  })
) as {
  [Id in CalendarManifestCapabilityId]: CalendarCapabilityRegistryEntry<Id>;
};

export type WorkSourceCapabilityRegistryEntry<
  Id extends WorkSourceManifestCapabilityId = WorkSourceManifestCapabilityId
> = CapabilityDefinition & {
  id: Id;
  schemas: (typeof workSourceCapabilitySchemasById)[Id];
};

export const workSourceCapabilityRegistry = Object.fromEntries(
  workSourceSchemaCapabilityIds.map((id) => {
    const definition = taskManifest.capabilities.find((candidate) => candidate.id === id);
    if (!definition) throw new Error(`Capability ${id} is missing from the manifest.`);
    return [
      id,
      {
        ...definition,
        id,
        schemas: workSourceCapabilitySchemasById[id]
      }
    ];
  })
) as {
  [Id in WorkSourceManifestCapabilityId]: WorkSourceCapabilityRegistryEntry<Id>;
};

export type ExternalDraftCapabilityRegistryEntry<
  Id extends ExternalDraftManifestCapabilityId = ExternalDraftManifestCapabilityId
> = CapabilityDefinition & {
  id: Id;
  schemas: (typeof externalDraftCapabilitySchemasById)[Id];
};

export const externalDraftCapabilityRegistry = Object.fromEntries(
  externalDraftSchemaCapabilityIds.map((id) => {
    const definition = taskManifest.capabilities.find((candidate) => candidate.id === id);
    if (!definition) throw new Error(`Capability ${id} is missing from the manifest.`);
    return [
      id,
      {
        ...definition,
        id,
        schemas: externalDraftCapabilitySchemasById[id]
      }
    ];
  })
) as {
  [Id in ExternalDraftManifestCapabilityId]: ExternalDraftCapabilityRegistryEntry<Id>;
};

export const taskCapabilityIds = Object.freeze(taskSchemaCapabilityIds);
export const calendarCapabilityIds = Object.freeze(calendarSchemaCapabilityIds);
export const workSourceCapabilityIds = Object.freeze(workSourceSchemaCapabilityIds);
export const externalDraftCapabilityIds = Object.freeze(externalDraftSchemaCapabilityIds);

export function getTaskCapability<Id extends TaskCapabilityId>(
  id: Id
): TaskCapabilityRegistryEntry<Id> {
  return taskCapabilityRegistry[id];
}

export const getCapability = getTaskCapability;

export const accountExportCapabilityRegistry = {
  "account.export_v1": {
    ...taskManifest.capabilities.find(({ id }) => id === "account.export_v1")!,
    schemas: accountExportCapabilitySchemasById["account.export_v1"]
  }
} as const;

export const issueReviewCapabilityRegistry = {
  "external_issue_reviews.prepare_v1": {
    ...taskManifest.capabilities.find(({ id }) => id === "external_issue_reviews.prepare_v1")!,
    schemas: issueReviewCapabilitySchemasById["external_issue_reviews.prepare_v1"]
  },
  "external_issue_reviews.prepare_v2": {
    ...taskManifest.capabilities.find(({ id }) => id === "external_issue_reviews.prepare_v2")!,
    schemas: issueReviewV2CapabilitySchemasById["external_issue_reviews.prepare_v2"]
  }
} as const;

export const externalIssueCapabilityIds = Object.keys(
  externalIssueCapabilitySchemasById
) as (keyof typeof externalIssueCapabilitySchemasById)[];
export const externalIssueCapabilityRegistry = Object.fromEntries(
  externalIssueCapabilityIds.map((id) => [
    id,
    {
      ...taskManifest.capabilities.find((capability) => capability.id === id)!,
      schemas: externalIssueCapabilitySchemasById[id]
    }
  ])
) as Record<
  keyof typeof externalIssueCapabilitySchemasById,
  CapabilityDefinition & {
    schemas: (typeof externalIssueCapabilitySchemasById)[keyof typeof externalIssueCapabilitySchemasById];
  }
>;
