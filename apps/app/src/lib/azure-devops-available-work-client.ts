import type { AzureDevOpsAvailableWorkFilters, AzureDevOpsAvailableWorkItem } from "@uredan/ui";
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
const sourceUrl = z
  .url()
  .max(2_048)
  .refine((value) => {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash &&
      (host === "dev.azure.com" ||
        /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.visualstudio\.com$/.test(host)) &&
      /\/(?:_workitems\/edit|_git\/[^/]+\/pullrequest)\/[1-9]\d*$/.test(url.pathname)
    );
  });
const labeled = z.object({ id: uuid, name: text(220) }).strict();
const item = z
  .object({
    id: uuid,
    provider: z.literal("azure_devops"),
    itemKind: z.enum(["work_item", "pull_request"]),
    title: text(500),
    number: z.number().int().positive().max(2_147_483_647),
    typeLabel: text(128),
    state: z
      .object({
        label: text(128),
        category: z.enum([
          "proposed",
          "in_progress",
          "resolved",
          "active",
          "completed",
          "removed",
          "abandoned"
        ])
      })
      .strict(),
    draft: z.boolean(),
    relationship: z.enum(["none", "assigned", "author", "review_requested"]),
    organization: labeled,
    project: labeled,
    repository: labeled.nullable(),
    accountLabels: z.array(text(100)).min(1).max(25),
    externalUrl: sourceUrl,
    providerUpdatedAt: z.iso.datetime({ offset: true }).nullable(),
    lastConfirmedAt: z.iso.datetime({ offset: true }),
    stale: z.boolean()
  })
  .strict()
  .superRefine((value, context) => {
    if (
      (value.itemKind === "work_item") !== (value.repository === null) ||
      !value.externalUrl.endsWith(`/${value.number}`)
    )
      context.addIssue({ code: "custom", message: "Source kind and context must agree." });
  });
const pageSchema = z
  .object({
    provider: z.literal("azure_devops"),
    items: z
      .array(item)
      .max(100)
      .refine((items) => unique(items.map(({ id }) => id))),
    sourcesConfigured: z.boolean(),
    nextCursor: z.string().trim().min(1).max(2_048).nullable(),
    facets: z
      .object({
        accounts: z
          .array(
            z
              .object({
                connectionId: uuid,
                label: text(100),
                state: z.enum(["healthy", "degraded"])
              })
              .strict()
          )
          .max(25),
        organizations: z.array(labeled).max(250),
        projects: z.array(labeled.extend({ organizationId: uuid }).strict()).max(500),
        repositories: z.array(labeled.extend({ projectId: uuid }).strict()).max(500),
        workItemTypes: z.array(text(128)).max(100),
        itemKinds: z.array(z.enum(["work_item", "pull_request"])).max(2)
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
    provider: z.literal("azure_devops"),
    itemId: uuid,
    destination: destinationSchema,
    idempotencyKey: uuid
  })
  .strict();
const captureResultSchema = z
  .object({
    provider: z.literal("azure_devops"),
    itemId: uuid,
    taskId: uuid,
    linkId: uuid,
    result: z.enum(["created", "already_linked"]),
    requestedDestination: destinationSchema
  })
  .strict();

export type AzureDevOpsAvailableWorkPage = z.output<typeof pageSchema>;
export type AzureDevOpsCaptureRequest = Readonly<z.output<typeof captureRequestSchema>>;
export type AzureDevOpsCaptureResult = z.output<typeof captureResultSchema>;
export type AzureDevOpsAvailableWorkClientFilters = AzureDevOpsAvailableWorkFilters & {
  query: string;
};

/** Safe transport failures, never provider bodies or source content. */
export class AzureDevOpsWorkRequestError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterSeconds?: number
  ) {
    super("Azure DevOps work could not be loaded or captured.");
  }
}

export function parseAzureDevOpsAvailableWorkPage(value: unknown): AzureDevOpsAvailableWorkPage {
  const parsed = pageSchema.safeParse(value);
  if (!parsed.success) throw new AzureDevOpsWorkRequestError(502);
  return parsed.data;
}

export function createAzureDevOpsAvailableWorkSearchParams(
  filters: AzureDevOpsAvailableWorkClientFilters,
  options: { cursor?: string | null; pageSize?: number; referenceTime: Date }
): URLSearchParams {
  const pageSize = options.pageSize ?? 25;
  if (
    filters.query.trim().length > 200 ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 100 ||
    !Number.isFinite(options.referenceTime.getTime()) ||
    (options.cursor !== undefined &&
      options.cursor !== null &&
      !z.string().trim().min(1).max(2_048).safeParse(options.cursor).success)
  )
    throw new AzureDevOpsWorkRequestError(400);
  for (const key of ["connectionId", "organizationId", "projectId", "repositoryId"] as const)
    if (filters[key] !== "all" && !uuid.safeParse(filters[key]).success)
      throw new AzureDevOpsWorkRequestError(400);
  const search = new URLSearchParams({ provider: "azure_devops", pageSize: String(pageSize) });
  if (options.cursor) search.set("cursor", options.cursor);
  const query = filters.query.trim();
  if (query) search.set("query", query);
  for (const key of [
    "connectionId",
    "organizationId",
    "projectId",
    "repositoryId",
    "itemKind",
    "workItemType",
    "relationship"
  ] as const)
    if (filters[key] !== "all") search.set(key, filters[key]);
  if (filters.state !== "active") search.set("state", filters.state);
  const days = { any: 0, day: 1, week: 7, month: 30 }[filters.updated];
  if (days)
    search.set(
      "updatedAfter",
      new Date(options.referenceTime.getTime() - days * 86_400_000).toISOString()
    );
  return search;
}

/** The returned wire request is the exact intent retained for receipt replay. */
export function createAzureDevOpsCaptureRequest(
  item: AzureDevOpsAvailableWorkItem,
  destination: AvailableWorkDestinationInput,
  idempotencyKey: string
): AzureDevOpsCaptureRequest {
  if (item.stale) throw new AzureDevOpsWorkRequestError(409);
  const request = captureRequestSchema.safeParse({
    provider: "azure_devops",
    itemId: item.id,
    destination,
    idempotencyKey
  });
  if (!request.success) throw new AzureDevOpsWorkRequestError(400);
  const wire = captureRequestSchema.parse(JSON.parse(JSON.stringify(request.data)));
  return Object.freeze({ ...wire, destination: Object.freeze(wire.destination) });
}

async function json(response: Response, maximum: number, signal: AbortSignal): Promise<unknown> {
  if (
    !response.body ||
    response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
  )
    throw new AzureDevOpsWorkRequestError(502);
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let onAbort: () => void = () => undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(new AzureDevOpsWorkRequestError(0));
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
    if (error instanceof AzureDevOpsWorkRequestError) throw error;
    throw new AzureDevOpsWorkRequestError(502);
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
      throw new AzureDevOpsWorkRequestError(
        response.status,
        response.status === 429 && Number.isInteger(retry) && retry >= 1 && retry <= 900
          ? retry
          : undefined
      );
    }
    return await json(response, maximum, controller.signal);
  } catch (error) {
    if (error instanceof AzureDevOpsWorkRequestError) throw error;
    throw new AzureDevOpsWorkRequestError(0);
  } finally {
    clearTimeout(timer);
    controller.abort();
    init.signal?.removeEventListener("abort", abort);
  }
}

export const azureDevOpsAvailableWorkClient = {
  async list(
    filters: AzureDevOpsAvailableWorkClientFilters,
    options: {
      cursor?: string | null;
      pageSize?: number;
      referenceTime: Date;
      signal?: AbortSignal;
    }
  ) {
    const search = createAzureDevOpsAvailableWorkSearchParams(filters, options);
    return parseAzureDevOpsAvailableWorkPage(
      await request(`/api/work-sources/available/v4?${search}`, 8 * 1_024 * 1_024, 15_000, {
        signal: options.signal
      })
    );
  },
  async capture(
    input: AzureDevOpsCaptureRequest,
    signal?: AbortSignal
  ): Promise<AzureDevOpsCaptureResult> {
    const checked = captureRequestSchema.safeParse(input);
    if (!checked.success) throw new AzureDevOpsWorkRequestError(400);
    const value = await request("/api/work-sources/items/v3/task", 128 * 1_024, 60_000, {
      method: "POST",
      signal,
      body: JSON.stringify(checked.data)
    });
    const parsed = captureResultSchema.safeParse(value);
    if (
      !parsed.success ||
      parsed.data.itemId !== checked.data.itemId ||
      JSON.stringify(parsed.data.requestedDestination) !== JSON.stringify(checked.data.destination)
    )
      throw new AzureDevOpsWorkRequestError(502);
    return parsed.data;
  }
};
