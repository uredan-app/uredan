import { z } from "zod";

import { POSITION_KEY_PATTERN } from "../planner-position";

/**
 * Shared building blocks of the sync wire contract. Family modules and the
 * public `planner-sync-protocol` entrypoint compose these; nothing here is
 * specific to one mutation kind.
 */

export const PLANNER_SYNC_SCHEMA_VERSION = 1 as const;

/** Entity kind tokens match the receipt token pattern (ADR 0055). */
export const SYNC_ENTITY_KIND_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;

const POSTGRES_BIGINT_MAX = 9_223_372_036_854_775_807n;

export type SchemaMode = "strict" | "tolerant";

/**
 * Requests and server-authored responses stay strict. Browsers parse
 * responses tolerantly so an additive server field never blocks a deployed tab.
 */
export function objectSchema<Shape extends z.ZodRawShape>(mode: SchemaMode, shape: Shape) {
  return (mode === "strict" ? z.strictObject(shape) : z.object(shape)) as z.ZodObject<Shape>;
}

/**
 * Collects presentation fields that a tolerant parse replaced with a safe
 * fallback. Only `parsePlannerSyncResponse` sets it, around a synchronous
 * parse, so parses can never interleave on it.
 */
let degradationSink: string[] | null = null;

/** Installs (or, with null, removes) the sink for one synchronous tolerant parse. */
export function setDegradationSink(sink: string[] | null): void {
  degradationSink = sink;
}

/** Records a presentation field that fell back during the current tolerant parse. */
export function recordDegradation(label: string): void {
  degradationSink?.push(label);
}

/**
 * In tolerant mode, an unknown presentation value falls back instead of
 * rejecting the whole response. Structural fields never use this wrapper.
 */
export function degradable<Schema extends z.ZodType>(
  mode: SchemaMode,
  schema: Schema,
  fallback: z.output<Schema>,
  label: string
): Schema {
  if (mode === "strict") return schema;
  return schema.catch(() => {
    recordDegradation(label);
    return fallback;
  }) as unknown as Schema;
}

const REVISION_PATTERN = /^(0|[1-9]\d*)$/;
// Zod runs every check, so the BigInt bound must not throw on a failed pattern.
export const revisionSchema = z
  .string()
  .regex(REVISION_PATTERN)
  .max(19)
  .refine(
    (value) => !REVISION_PATTERN.test(value) || BigInt(value) <= POSTGRES_BIGINT_MAX,
    "Revision exceeds BIGINT."
  );
export const dateOnlySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year!, month! - 1, day));
    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month! - 1 &&
      date.getUTCDate() === day
    );
  }, "Expected a valid date in YYYY-MM-DD format.");
export const backlogWeekStartSchema = dateOnlySchema.refine(
  (value) => new Date(`${value}T00:00:00.000Z`).getUTCDay() === 1,
  "A weekly backlog must start on Monday."
);
export const instantSchema = z.iso.datetime({ offset: true });
export const nullableNotesSchema = z.string().max(10_000).nullable();
export const nullableMinutesSchema = z.number().int().min(1).max(1_440).nullable();
export const plannedStartMinutesSchema = z.number().int().min(0).max(1439);
export const taskPrioritySchema = z.enum(["none", "low", "medium", "high"]);
export const positionKeySchema = z.string().regex(POSITION_KEY_PATTERN);
export const dueTimeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);

export function hasExclusivePlacement(value: {
  plannedDate: string | null;
  backlogWeekStart: string | null;
}): boolean {
  return !(value.plannedDate && value.backlogWeekStart);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
