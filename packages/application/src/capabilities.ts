import { z } from "zod";

import rawCapabilityRegistry from "./capability-registry.json";
import {
  applicationScopeSchema,
  preferencesGetInputSchema,
  preferencesOutputSchema,
  preferencesUpdateInputSchema,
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
  "preferences.update"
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
  "preferencesOutput"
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
