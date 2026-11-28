import { z } from "zod";

import { PLANNER_SYNC_SCHEMA_VERSION, revisionSchema } from "./primitives";

/**
 * The fields every task-addressed mutation carries. Entity-addressed kinds
 * (ADR 0055) get a parallel base without `taskId`.
 */
export const mutationBase = {
  schemaVersion: z.literal(PLANNER_SYNC_SCHEMA_VERSION),
  mutationId: z.uuid(),
  clientId: z.uuid(),
  clientSequence: revisionSchema,
  taskId: z.uuid(),
  baseRevision: revisionSchema.nullable()
} as const;
