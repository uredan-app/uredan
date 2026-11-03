import { z } from "zod";

const uuid = z.uuid();
const text = (maximum: number) => z.string().trim().min(1).max(maximum);
const linearText = (maximum: number) =>
  text(maximum).refine((value) =>
    [...value].every((character) => {
      const point = character.codePointAt(0)!;
      return (
        point > 31 &&
        point !== 127 &&
        (point < 0x202a || point > 0x202e) &&
        (point < 0x2066 || point > 0x2069)
      );
    })
  );
function safeLinearHref(value: string): boolean {
  try {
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
  } catch {
    return false;
  }
}
const linearHref = z.url().max(2048).refine(safeLinearHref);
const base = {
  linkId: uuid,
  connectionState: z.enum(["connected", "disconnected"]),
  sourceState: z.enum(["available", "unavailable"]),
  capturedAt: z.iso.datetime({ offset: true }),
  lastConfirmedAt: z.iso.datetime({ offset: true })
};
const gmail = z
  .object({
    ...base,
    kind: z.literal("gmail"),
    externalHref: z.url().max(2048).nullable(),
    accountLabel: text(100).nullable(),
    draftThreadAvailable: z.boolean(),
    linkVersion: z.number().int().positive()
  })
  .strict();
const linear = z
  .object({
    ...base,
    kind: z.literal("linear"),
    resourceKind: z.enum(["issue", "project"]),
    title: linearText(500),
    identifier: linearText(100).nullable(),
    workspaceName: linearText(100).nullable(),
    accountLabels: z.array(linearText(100)).max(25),
    externalHref: linearHref.nullable(),
    relationshipMode: z.enum(["created_from", "attached"]),
    linkVersion: z.number().int().positive().max(2147483647)
  })
  .strict()
  .superRefine((source, context) => {
    if (
      (source.externalHref &&
        (!safeLinearHref(source.externalHref) ||
          new URL(source.externalHref).pathname.split("/")[2] !== source.resourceKind)) ||
      (source.resourceKind === "project" && source.identifier !== null) ||
      (source.sourceState === "available" &&
        (!source.externalHref || source.connectionState !== "connected")) ||
      (source.sourceState === "unavailable" && source.externalHref !== null)
    )
      context.addIssue({ code: "custom", message: "Source availability and identity must agree." });
  });

// Presentation mirrors the existing versioned server/MCP output. Tests compare
// it with the public application schema; server-only packages stay out of clients.
export const taskIntegrationSourcesV2ClientSchema = z
  .object({
    taskId: uuid,
    sources: z.array(z.discriminatedUnion("kind", [gmail, linear])).max(100)
  })
  .strict();
export type TaskIntegrationSourcesV2 = z.output<typeof taskIntegrationSourcesV2ClientSchema>;
export type LinearTaskIntegrationSource = Extract<
  TaskIntegrationSourcesV2["sources"][number],
  { kind: "linear" }
>;

export async function loadTaskIntegrationSourcesV2(
  taskId: string,
  options: { signal?: AbortSignal; fetcher?: typeof fetch } = {}
): Promise<TaskIntegrationSourcesV2> {
  if (!uuid.safeParse(taskId).success) throw new Error("Choose a valid task to view sources.");
  try {
    const response = await (options.fetcher ?? fetch)(
      `/api/task-system/tasks/${encodeURIComponent(taskId)}/external-source/v2`,
      {
        method: "GET",
        cache: "no-store",
        headers: { accept: "application/json" },
        signal: options.signal
      }
    );
    if (!response.ok) throw new Error();
    const payload = taskIntegrationSourcesV2ClientSchema.safeParse(await response.json());
    if (!payload.success || payload.data.taskId !== taskId) throw new Error();
    return payload.data;
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new Error("Task sources could not be loaded. Try again.");
  }
}

function safeAzureDevOpsHref(value: string, number: number, kind: string): boolean {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const suffix =
      kind === "work_item"
        ? /\/_workitems\/edit\/([1-9]\d*)$/
        : /\/_git\/[^/]+\/pullrequest\/([1-9]\d*)$/;
    return (
      url.protocol === "https:" &&
      (host === "dev.azure.com" ||
        /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.visualstudio\.com$/.test(host)) &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash &&
      suffix.exec(url.pathname)?.[1] === String(number)
    );
  } catch {
    return false;
  }
}
const azureDevOps = z
  .object({
    ...base,
    kind: z.literal("azure_devops"),
    itemKind: z.enum(["work_item", "pull_request"]),
    number: z.number().int().positive().max(2147483647),
    title: linearText(500),
    typeLabel: linearText(128),
    stateLabel: linearText(128),
    organizationName: linearText(220),
    projectName: linearText(220),
    repositoryName: linearText(220).nullable(),
    accountLabels: z.array(linearText(100)).max(25),
    externalHref: z.url().max(2048).nullable(),
    relationshipMode: z.enum(["created_from", "attached"]),
    linkVersion: z.number().int().positive().max(2147483647)
  })
  .strict()
  .superRefine((source, context) => {
    if (
      (source.itemKind === "work_item") !== (source.repositoryName === null) ||
      (source.externalHref &&
        !safeAzureDevOpsHref(source.externalHref, source.number, source.itemKind)) ||
      (source.sourceState === "available" &&
        (!source.externalHref || source.connectionState !== "connected")) ||
      (source.sourceState === "unavailable" && source.externalHref !== null)
    )
      context.addIssue({ code: "custom", message: "Source availability and identity must agree." });
  });

export const taskIntegrationSourcesV3ClientSchema = z
  .object({
    taskId: uuid,
    sources: z.array(z.discriminatedUnion("kind", [gmail, linear, azureDevOps])).max(100)
  })
  .strict();
export type TaskIntegrationSourcesV3 = z.output<typeof taskIntegrationSourcesV3ClientSchema>;
export type AzureDevOpsTaskIntegrationSource = Extract<
  TaskIntegrationSourcesV3["sources"][number],
  { kind: "azure_devops" }
>;

export async function loadTaskIntegrationSourcesV3(
  taskId: string,
  options: { signal?: AbortSignal; fetcher?: typeof fetch } = {}
): Promise<TaskIntegrationSourcesV3> {
  if (!uuid.safeParse(taskId).success) throw new Error("Choose a valid task to view sources.");
  try {
    const response = await (options.fetcher ?? fetch)(
      `/api/task-system/tasks/${encodeURIComponent(taskId)}/external-source/v3`,
      {
        method: "GET",
        cache: "no-store",
        headers: { accept: "application/json" },
        signal: options.signal
      }
    );
    if (!response.ok) throw new Error();
    const payload = taskIntegrationSourcesV3ClientSchema.safeParse(await response.json());
    if (!payload.success || payload.data.taskId !== taskId) throw new Error();
    return payload.data;
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new Error("Task sources could not be loaded. Try again.");
  }
}
