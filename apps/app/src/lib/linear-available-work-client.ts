import type { LinearAvailableWorkFilters, LinearAvailableWorkItem } from "@uredan/ui";
import { z } from "zod";

import type { AvailableWorkDestinationInput } from "@/hooks/use-available-work";

const uuid = z.uuid();
const text = (maximum: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(maximum)
    .refine((value) =>
      [...value].every((character) => {
        const n = character.codePointAt(0)!;
        return (
          n > 31 && (n < 127 || n > 159) && (n < 8_234 || n > 8_238) && (n < 8_294 || n > 8_297)
        );
      })
    );
const unique = <T>(values: readonly T[]) => new Set(values).size === values.length;
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  });
const sourceDate = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("exact"), value: date }).strict(),
  z
    .object({
      kind: z.literal("timeframe"),
      label: text(64),
      precision: z.enum(["month", "quarter", "half_year", "year"])
    })
    .strict()
]);
const team = z.object({ id: uuid, key: text(32), name: text(220) }).strict();
const project = z.object({ id: uuid, name: text(220) }).strict();
const workspace = z.object({ id: uuid, name: text(100) }).strict();
const state = z.enum([
  "triage",
  "backlog",
  "unstarted",
  "started",
  "planned",
  "paused",
  "completed",
  "canceled",
  "unknown"
]);
const sourceUrl = z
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
      /^\/[A-Za-z0-9][A-Za-z0-9-]{0,99}\/(?:issue\/[A-Za-z][A-Za-z0-9]*-[1-9][0-9]*(?:\/[A-Za-z0-9][A-Za-z0-9-]{0,249})?|project\/[A-Za-z0-9][A-Za-z0-9-]{0,249}(?:\/overview)?)$/.test(
        url.pathname
      )
    );
  });
const handle = z
  .string()
  .min(1)
  .max(2_048)
  .regex(/^[A-Za-z0-9._-]+$/);
const item = z
  .object({
    id: uuid,
    provider: z.literal("linear"),
    itemKind: z.enum(["issue", "project"]),
    title: text(500),
    identifier: text(100).nullable(),
    workspace,
    teams: z
      .array(team)
      .min(1)
      .max(100)
      .refine((teams) => unique(teams.map(({ id }) => id))),
    project: project.nullable(),
    parentIdentifier: text(100).nullable(),
    providerState: z.object({ name: text(128), type: state }).strict(),
    relationships: z
      .array(z.enum(["assigned", "author", "lead", "member"]))
      .max(4)
      .refine(unique),
    priority: z.number().int().min(0).max(4).nullable(),
    estimatePoints: z.number().finite().min(0).max(1_000_000).nullable(),
    dueDate: date.nullable(),
    startDate: sourceDate.nullable(),
    targetDate: sourceDate.nullable(),
    archivedAt: z.iso.datetime({ offset: true }).nullable(),
    accountLabels: z.array(text(100)).min(1).max(25),
    externalUrl: sourceUrl.nullable(),
    providerUpdatedAt: z.iso.datetime({ offset: true }),
    lastConfirmedAt: z.iso.datetime({ offset: true }),
    stale: z.boolean(),
    captureHandle: handle.nullable()
  })
  .strict()
  .superRefine((value, context) => {
    if (
      (value.stale && (value.captureHandle || value.externalUrl)) ||
      (!value.stale && (!value.captureHandle || !value.externalUrl))
    )
      context.addIssue({ code: "custom", message: "Source confirmation must agree." });
    if (value.externalUrl) {
      const parts = new URL(value.externalUrl).pathname.split("/");
      if (
        parts[2] !== value.itemKind ||
        (value.itemKind === "issue" && parts[3] !== value.identifier)
      )
        context.addIssue({
          code: "custom",
          message: "Source kind and display identifier must agree."
        });
    }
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
      context.addIssue({ code: "custom", message: "Project context must remain distinct." });
    if (
      value.itemKind === "issue" &&
      (!value.identifier ||
        value.teams.length !== 1 ||
        value.startDate ||
        value.targetDate ||
        value.relationships.some((role) => role === "lead" || role === "member") ||
        ["planned", "paused"].includes(value.providerState.type))
    )
      context.addIssue({ code: "custom", message: "Issue context must remain distinct." });
  });
const pageSchema = z
  .object({
    provider: z.literal("linear"),
    items: z
      .array(item)
      .max(100)
      .refine((items) => unique(items.map(({ id }) => id))),
    sourcesConfigured: z.boolean(),
    nextCursor: z.string().trim().min(1).max(2_048).nullable(),
    facets: z
      .object({
        workspaces: z.array(workspace).max(25),
        accounts: z
          .array(
            z
              .object({
                connectionId: uuid,
                workspaceId: uuid,
                label: text(100),
                state: z.enum(["healthy", "paused", "degraded"])
              })
              .strict()
          )
          .max(25),
        teams: z.array(team.extend({ workspaceId: uuid })).max(100),
        projects: z.array(project.extend({ workspaceId: uuid })).max(100),
        limited: z.object({ teams: z.boolean(), projects: z.boolean() }).strict()
      })
      .strict()
  })
  .strict();

const anchors = { beforeTaskId: uuid.optional(), afterTaskId: uuid.optional() };
const destinationSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("braindump"), ...anchors }).strict(),
    z.object({ kind: z.literal("planner_date"), plannedDate: date, ...anchors }).strict(),
    z
      .object({
        kind: z.literal("weekly_backlog"),
        backlogWeekStart: date.refine((value) => new Date(`${value}T00:00:00Z`).getUTCDay() === 1),
        ...anchors
      })
      .strict(),
    z.object({ kind: z.literal("today") }).strict(),
    z.object({ kind: z.literal("all_tasks") }).strict(),
    z.object({ kind: z.literal("important") }).strict(),
    z.object({ kind: z.literal("list"), listId: uuid }).strict()
  ])
  .refine(
    (value) =>
      !(
        "beforeTaskId" in value &&
        value.beforeTaskId &&
        "afterTaskId" in value &&
        value.afterTaskId
      )
  );
const captureRequestSchema = z
  .object({
    provider: z.literal("linear"),
    captureHandle: handle,
    destination: destinationSchema,
    idempotencyKey: uuid
  })
  .strict();
const captureResultSchema = z
  .object({
    provider: z.literal("linear"),
    itemId: uuid,
    taskId: uuid,
    linkId: uuid,
    result: z.enum(["created", "already_linked"]),
    requestedDestination: destinationSchema
  })
  .strict();

export type LinearAvailableWorkPage = z.output<typeof pageSchema>;
export type LinearCaptureRequest = Readonly<z.output<typeof captureRequestSchema>>;
export type LinearCaptureResult = z.output<typeof captureResultSchema>;

/** Safe transport failures, never provider bodies or signed authority. */
export class LinearWorkRequestError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterSeconds?: number
  ) {
    super("Linear work could not be loaded or captured.");
  }
}
export function parseLinearAvailableWorkPage(value: unknown): LinearAvailableWorkPage {
  const parsed = pageSchema.safeParse(value);
  if (!parsed.success) throw new LinearWorkRequestError(502);
  return parsed.data;
}

export function createLinearAvailableWorkSearchParams(
  filters: LinearAvailableWorkFilters & { query: string },
  options: { cursor?: string | null; pageSize?: number; referenceTime: Date }
): URLSearchParams {
  const pageSize = options.pageSize ?? 25;
  if (
    filters.query.trim().length > 200 ||
    filters.facetQuery.trim().length > 200 ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 100 ||
    !Number.isFinite(options.referenceTime.getTime()) ||
    (options.cursor !== undefined &&
      options.cursor !== null &&
      !z.string().trim().min(1).max(2_048).safeParse(options.cursor).success)
  )
    throw new LinearWorkRequestError(400);
  for (const key of ["workspaceId", "connectionId", "teamId", "projectId"] as const)
    if (filters[key] !== "all" && !uuid.safeParse(filters[key]).success)
      throw new LinearWorkRequestError(400);
  const search = new URLSearchParams({
    provider: "linear",
    pageSize: String(pageSize)
  });
  if (options.cursor) search.set("cursor", options.cursor);
  for (const key of ["query", "facetQuery"] as const) {
    const value = filters[key].trim();
    if (value) search.set(key, value);
  }
  for (const key of [
    "workspaceId",
    "connectionId",
    "teamId",
    "projectId",
    "itemKind",
    "relationship"
  ] as const)
    if (filters[key] !== "all") search.set(key, filters[key]);
  if (filters.state !== "active") search.set("state", filters.state);
  if (filters.subIssues !== "all") search.set("subIssues", filters.subIssues);
  if (filters.includeArchived) search.set("includeArchived", "true");
  if (filters.unprojectedOnly) search.set("unprojectedOnly", "true");
  const days = { any: 0, day: 1, week: 7, month: 30 }[filters.updated];
  if (days)
    search.set(
      "updatedAfter",
      new Date(options.referenceTime.getTime() - days * 86_400_000).toISOString()
    );
  return search;
}

/** The returned wire request is the exact intent retained for receipt replay. */
export function createLinearCaptureRequest(
  item: LinearAvailableWorkItem,
  destination: AvailableWorkDestinationInput,
  idempotencyKey: string
): LinearCaptureRequest {
  if (item.stale || !item.captureHandle || item.providerState.type === "unknown")
    throw new LinearWorkRequestError(409);
  const request = captureRequestSchema.safeParse({
    provider: "linear",
    captureHandle: item.captureHandle,
    destination,
    idempotencyKey
  });
  if (!request.success) throw new LinearWorkRequestError(400);
  const wire = captureRequestSchema.parse(JSON.parse(JSON.stringify(request.data)));
  return Object.freeze({ ...wire, destination: Object.freeze(wire.destination) });
}

function sameDestination(
  a: LinearCaptureResult["requestedDestination"],
  b: LinearCaptureRequest["destination"]
) {
  // Both values passed the same schema; optional undefined fields are omitted on the wire.
  return JSON.stringify(a) === JSON.stringify(b);
}

async function json(response: Response, maximum: number, signal: AbortSignal): Promise<unknown> {
  if (
    !response.body ||
    response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
  )
    throw new LinearWorkRequestError(502);
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let onAbort: () => void = () => undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(new LinearWorkRequestError(0));
  });
  signal.addEventListener("abort", onAbort, { once: true });
  if (signal.aborted) onAbort();
  let bytes = 0,
    value = "";
  try {
    for (;;) {
      const chunk = await Promise.race([reader.read(), aborted]);
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maximum) throw new Error();
      value += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(value + decoder.decode());
  } catch (error) {
    if (error instanceof LinearWorkRequestError) throw error;
    throw new LinearWorkRequestError(502);
  } finally {
    signal.removeEventListener("abort", onAbort);
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function request(path: string, maximum: number, timeoutMs: number, init: RequestInit = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (init.signal?.aborted) abort();
  else init.signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, timeoutMs);
  try {
    const response = await fetch(path, {
      ...init,
      signal: controller.signal,
      cache: "no-store",
      headers: {
        Accept: "application/json",
        ...(init.body ? { "Content-Type": "application/json" } : {})
      }
    });
    if (!response.ok) {
      const retry = Number(response.headers.get("retry-after"));
      throw new LinearWorkRequestError(
        response.status,
        response.status === 429 && Number.isInteger(retry) && retry >= 1 && retry <= 900
          ? retry
          : undefined
      );
    }
    return await json(response, maximum, controller.signal);
  } catch (error) {
    if (error instanceof LinearWorkRequestError) throw error;
    throw new LinearWorkRequestError(0);
  } finally {
    clearTimeout(timer);
    controller.abort();
    init.signal?.removeEventListener("abort", abort);
  }
}

export const linearAvailableWorkClient = {
  async list(
    filters: LinearAvailableWorkFilters & { query: string },
    options: {
      cursor?: string | null;
      pageSize?: number;
      referenceTime: Date;
      signal?: AbortSignal;
    }
  ) {
    const search = createLinearAvailableWorkSearchParams(filters, options);
    return parseLinearAvailableWorkPage(
      await request(`/api/work-sources/available/v3?${search}`, 8 * 1_024 * 1_024, 15_000, {
        signal: options.signal
      })
    );
  },
  async capture(
    input: LinearCaptureRequest,
    expectedItemId: string,
    signal?: AbortSignal
  ): Promise<LinearCaptureResult> {
    const checked = captureRequestSchema.safeParse(input);
    if (!checked.success || !uuid.safeParse(expectedItemId).success)
      throw new LinearWorkRequestError(400);
    const value = await request("/api/work-sources/items/v2/task", 128 * 1_024, 120_000, {
      method: "POST",
      signal,
      body: JSON.stringify(checked.data)
    });
    const parsed = captureResultSchema.safeParse(value);
    if (
      !parsed.success ||
      parsed.data.itemId !== expectedItemId ||
      !sameDestination(parsed.data.requestedDestination, checked.data.destination)
    )
      throw new LinearWorkRequestError(502);
    return parsed.data;
  }
};
