import { z } from "zod";

const uuid = z.uuid();
const deadlineMs = 20_000;
const maximumResponseBytes = 2_048;

// Client-only mirrors of the existing v2 application/MCP contract. Public
// schema comparison tests keep server-only packages outside the browser graph.
export const taskIntegrationSourceDetachV2ClientInputSchema = z
  .object({
    taskId: uuid,
    linkId: uuid,
    expectedLinkVersion: z.number().int().positive().max(2_147_483_647),
    idempotencyKey: uuid
  })
  .strict();
export const taskIntegrationSourceDetachV2ClientOutputSchema = z
  .object({ taskId: uuid, linkId: uuid, detached: z.literal(true) })
  .strict();

export type TaskIntegrationSourceDetachV2Intent = Readonly<
  z.output<typeof taskIntegrationSourceDetachV2ClientInputSchema>
>;
export type TaskIntegrationSourceDetachV2Result = z.output<
  typeof taskIntegrationSourceDetachV2ClientOutputSchema
>;

const rejectionMessages: Record<number, string> = {
  400: "The unlink request was not valid. Reload sources before trying again.",
  401: "Sign in again to unlink this task source.",
  403: "This task source cannot be changed while the planner is read-only.",
  404: "The task or source was not found.",
  409: "The source link changed. Reload sources before trying again.",
  429: "Task sources are busy. Try unlinking again later."
};

/** Describes this attempt only; a rejection cannot settle an earlier unknown attempt. */
export class TaskIntegrationSourceDetachError extends Error {
  constructor(
    readonly kind: "invalid_input" | "rejected" | "unknown",
    readonly status: number | null = null,
    readonly retryAfterSeconds?: number
  ) {
    super(
      kind === "invalid_input"
        ? "Choose a valid task source to unlink."
        : kind === "rejected" && status !== null
          ? (rejectionMessages[status] ?? "The unlink request was rejected.")
          : "The unlink result could not be confirmed. Retry the same unlink to check it."
    );
  }
}

/** Preserve this exact immutable intent for any explicitly requested receipt replay. */
export function createTaskIntegrationSourceDetachV2Intent(
  input: unknown
): TaskIntegrationSourceDetachV2Intent {
  const result = taskIntegrationSourceDetachV2ClientInputSchema.safeParse(input);
  if (!result.success) throw new TaskIntegrationSourceDetachError("invalid_input");
  return Object.freeze(result.data);
}

async function boundedJson(response: Response, expired: Promise<never>): Promise<unknown> {
  if (
    !response.body ||
    response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
  )
    throw new Error();
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let value = "";
  try {
    for (;;) {
      const chunk = await Promise.race([reader.read(), expired]);
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maximumResponseBytes) throw new Error();
      value += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(value + decoder.decode());
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** The v3 route accepts the same exact intent and also detaches Azure DevOps links. */
export function detachTaskIntegrationSourceV3(
  input: TaskIntegrationSourceDetachV2Intent,
  options: { fetcher?: typeof fetch } = {}
): Promise<TaskIntegrationSourceDetachV2Result> {
  return detachTaskIntegrationSource(input, options, "v3");
}

export function detachTaskIntegrationSourceV2(
  input: TaskIntegrationSourceDetachV2Intent,
  options: { fetcher?: typeof fetch } = {}
): Promise<TaskIntegrationSourceDetachV2Result> {
  return detachTaskIntegrationSource(input, options, "v2");
}

async function detachTaskIntegrationSource(
  input: TaskIntegrationSourceDetachV2Intent,
  options: { fetcher?: typeof fetch },
  version: "v2" | "v3"
): Promise<TaskIntegrationSourceDetachV2Result> {
  // Validate and copy before I/O even when callers did not use the builder.
  const intent = createTaskIntegrationSourceDetachV2Intent(input);
  const { taskId, ...body } = intent;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error());
    }, deadlineMs);
  });
  let status: number | null = null;
  let response: Response | undefined;
  try {
    response = await Promise.race([
      (options.fetcher ?? fetch)(
        `/api/task-system/tasks/${encodeURIComponent(taskId)}/external-source/${version}`,
        {
          method: "DELETE",
          credentials: "same-origin",
          redirect: "error",
          cache: "no-store",
          headers: { accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: controller.signal
        }
      ),
      expired
    ]);
    status = response.status;
    if (response.redirected) throw new Error();
    if (Object.hasOwn(rejectionMessages, status)) {
      const hint = response.headers.get("retry-after");
      const retry = hint && /^[0-9]{1,10}$/.test(hint) ? Number(hint) : Number.NaN;
      throw new TaskIntegrationSourceDetachError(
        "rejected",
        status,
        status === 429 && Number.isInteger(retry) && retry >= 1 && retry <= 900 ? retry : undefined
      );
    }
    // The existing route returns a final 200. An accepted/pending 202, empty
    // 204 or arbitrary successful status cannot acknowledge this mutation.
    if (status !== 200) throw new Error();
    const payload = taskIntegrationSourceDetachV2ClientOutputSchema.safeParse(
      await boundedJson(response, expired)
    );
    if (
      !payload.success ||
      payload.data.taskId.toLowerCase() !== intent.taskId.toLowerCase() ||
      payload.data.linkId.toLowerCase() !== intent.linkId.toLowerCase()
    )
      throw new Error();
    return payload.data;
  } catch (error) {
    if (error instanceof TaskIntegrationSourceDetachError) throw error;
    throw new TaskIntegrationSourceDetachError("unknown", status);
  } finally {
    clearTimeout(timer!);
    controller.abort();
    if (response?.body && !response.body.locked) void response.body.cancel().catch(() => undefined);
  }
}
