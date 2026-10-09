import {
  boundedWorkSourceDisplayText,
  externalIssueAcknowledgementV1Schema,
  issueReviewFieldsV1Schema,
  linearGrantedScopesSchema,
  linearSourceUrlSchema,
  linearUuidSchema,
  TASK_NOTES_MAX_LENGTH,
  type ExternalIssueAcknowledgementV1
} from "@uredan/application";
import { z } from "zod";

import { linearWorkRetryAt } from "./linear-work-provider";

const ENDPOINT = "https://api.linear.app/graphql";
const RESPONSE_BYTES = 16 * 1_024;
const REQUEST_TIMEOUT_MS = 10_000;
const SESSION_TIMEOUT_MS = 120_000;
const MAX_REQUESTS = 2;
const ISSUE = `id identifier url creator { id }
  team { id organization { id urlKey } } project { id }
  state { id name type }`;

/** Investigation candidate only. Neither operation is installed in a runtime
 * protocol. Schema presence is not targeted-scope or recovery certification. */
export const linearIssueCandidateOperations = Object.freeze({
  create: `mutation UredanLinearIssueCreateCandidate($input: IssueCreateInput!) {
    issueCreate(input: $input) { success issue { ${ISSUE} } }
  }`,
  exact: `query UredanLinearIssueExactCandidate($id: String!) {
    viewer { id organization { id urlKey } } issue(id: $id) { ${ISSUE} }
  }`
});

const organization = z
  .object({
    id: linearUuidSchema,
    urlKey: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/)
  })
  .strict();
const contextSchema = z
  .object({
    workspaceId: linearUuidSchema,
    workspaceUrlKey: organization.shape.urlKey,
    viewerId: linearUuidSchema
  })
  .strict();
const exactSchema = z
  .object({
    issueId: linearUuidSchema.refine((value) => value[14] === "4"),
    teamId: linearUuidSchema,
    projectId: linearUuidSchema.nullable()
  })
  .strict();
const createSchema = exactSchema
  .extend({
    // Do not silently rewrite reviewed content at the last transport boundary.
    title: z.string().refine((value) => {
      const parsed = issueReviewFieldsV1Schema.shape.title.safeParse(value);
      return parsed.success && parsed.data === value;
    }),
    description: z.string().max(TASK_NOTES_MAX_LENGTH + 2_100)
  })
  .strict();
const stateSchema = z
  .object({
    id: linearUuidSchema,
    name: boundedWorkSourceDisplayText(128),
    type: z.enum(["triage", "backlog", "unstarted", "started", "completed", "canceled"])
  })
  .strict();
const issueSchema = z
  .object({
    id: linearUuidSchema,
    identifier: externalIssueAcknowledgementV1Schema.shape.issueIdentifier,
    url: linearSourceUrlSchema,
    creator: z.object({ id: linearUuidSchema }).strict().nullable(),
    team: z.object({ id: linearUuidSchema, organization }).strict(),
    project: z.object({ id: linearUuidSchema }).strict().nullable(),
    state: stateSchema
  })
  .strict();
const createResponse = z
  .object({ issueCreate: z.object({ success: z.literal(true), issue: issueSchema }).strict() })
  .strict();
const exactResponse = z
  .object({
    viewer: z.object({ id: linearUuidSchema, organization }).strict(),
    issue: issueSchema.nullable()
  })
  .strict();
const envelope = z
  .object({
    data: z.unknown().optional(),
    errors: z.array(z.unknown()).max(100).optional(),
    extensions: z.unknown().optional()
  })
  .strict();

export type LinearIssueCandidateErrorCode =
  | "invalid_input"
  | "permission_required"
  | "authority_changed"
  | "already_attempted"
  | "busy"
  | "budget_exceeded"
  | "rate_limited"
  | "unknown_result";
export class LinearIssueCandidateError extends Error {
  constructor(
    readonly code: LinearIssueCandidateErrorCode,
    readonly retryAt: Date | null = null
  ) {
    super("The Linear issue result could not be confirmed.");
    this.name = "LinearIssueCandidateError";
  }
}
type ProviderFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
export type LinearIssueCandidateResult = {
  acknowledgement: ExternalIssueAcknowledgementV1;
  state: z.output<typeof stateSchema>;
  confirmedAt: Date;
};
function parse<S extends z.ZodType>(
  schema: S,
  value: unknown,
  code: LinearIssueCandidateErrorCode
) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new LinearIssueCandidateError(code);
  return parsed.data;
}
async function json(response: Response, signal: AbortSignal): Promise<unknown> {
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > RESPONSE_BYTES)) {
    void response.body?.cancel().catch(() => undefined);
    throw new LinearIssueCandidateError("budget_exceeded");
  }
  if (!response.body) throw new LinearIssueCandidateError("unknown_result");
  const reader = response.body.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", cancel, { once: true });
  let text = "";
  let bytes = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for (;;) {
      if (signal.aborted) throw new LinearIssueCandidateError("unknown_result");
      const chunk = await reader.read();
      if (signal.aborted) throw new LinearIssueCandidateError("unknown_result");
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > RESPONSE_BYTES) throw new LinearIssueCandidateError("budget_exceeded");
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

/** Private fixed transport for protocol investigation, never publication
 * authority. A future certified protocol must supply current trusted grant,
 * principal/review/entitlement/connection checks and the durable dispatch fence.
 * This instance has one create invocation, two total requests and no retries.
 * Every post-dispatch error remains unknown to the publication coordinator. */
export function createLinearIssueProviderCandidate(input: {
  accessToken: string;
  grantedScopes: readonly string[];
  context: { workspaceId: string; workspaceUrlKey: string; viewerId: string };
  beforeRequest: () => Promise<void>;
  fetch?: ProviderFetch;
  now?: () => Date;
}) {
  const context = parse(contextSchema, input.context, "invalid_input");
  const scopes = parse(linearGrantedScopesSchema, input.grantedScopes, "invalid_input");
  const accessToken = parse(
    z
      .string()
      .min(1)
      .max(4_096)
      .regex(/^[\x21-\x7e]+$/),
    input.accessToken,
    "invalid_input"
  );
  const beforeRequest = input.beforeRequest;
  const providerFetch = input.fetch ?? fetch;
  const now = input.now ?? (() => new Date());
  const started = now().getTime();
  let requests = 0;
  let busy = false;
  let consumedCreate = false;
  let retryAt: Date | null = null;
  async function request<S extends z.ZodType>(
    operation: keyof typeof linearIssueCandidateOperations,
    variables: object,
    schema: S
  ) {
    if (busy) throw new LinearIssueCandidateError("busy");
    busy = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      try {
        await beforeRequest();
      } catch {
        throw new LinearIssueCandidateError("authority_changed");
      }
      const remaining = SESSION_TIMEOUT_MS - (now().getTime() - started);
      if (requests >= MAX_REQUESTS || remaining <= 0)
        throw new LinearIssueCandidateError("budget_exceeded");
      if (retryAt && retryAt > now()) throw new LinearIssueCandidateError("rate_limited", retryAt);
      requests++;
      const controller = new AbortController();
      timer = setTimeout(() => controller.abort(), Math.min(REQUEST_TIMEOUT_MS, remaining));
      const response = await fetchOnce({
        method: "POST",
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
        headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ query: linearIssueCandidateOperations[operation], variables })
      });
      const confirmedAt = now();
      if (controller.signal.aborted) throw new LinearIssueCandidateError("unknown_result");
      retryAt = linearWorkRetryAt(response.headers, confirmedAt);
      if (!response.ok) void response.body?.cancel().catch(() => undefined);
      if (response.status === 401 || response.status === 403)
        throw new LinearIssueCandidateError("permission_required");
      if (response.status === 429) {
        const hint = response.headers.get("retry-after");
        retryAt ??= new Date(
          confirmedAt.getTime() +
            (hint && /^\d{1,9}$/.test(hint) ? Math.max(1, Math.min(900, Number(hint))) : 60) * 1_000
        );
        throw new LinearIssueCandidateError("rate_limited", retryAt);
      }
      if (!response.ok) throw new LinearIssueCandidateError("unknown_result");
      const value = parse(envelope, await json(response, controller.signal), "unknown_result");
      if (value.errors?.length) {
        if (
          value.errors.some(
            (error) =>
              z
                .object({ extensions: z.object({ code: z.literal("RATELIMITED") }) })
                .safeParse(error).success
          )
        ) {
          retryAt ??= new Date(confirmedAt.getTime() + 60_000);
          throw new LinearIssueCandidateError("rate_limited", retryAt);
        }
        throw new LinearIssueCandidateError("unknown_result");
      }
      return { data: parse(schema, value.data, "unknown_result"), confirmedAt };
    } catch (error) {
      if (error instanceof LinearIssueCandidateError) throw error;
      // Provider/network exceptions may include reviewed content or credentials.
      throw new LinearIssueCandidateError("unknown_result");
    } finally {
      clearTimeout(timer);
      busy = false;
    }
  }
  async function fetchOnce(init: RequestInit & { signal: AbortSignal }) {
    if (init.signal.aborted) throw new LinearIssueCandidateError("unknown_result");
    let abort: () => void = () => undefined;
    const timeout = new Promise<never>((_, reject) => {
      abort = () => reject(new LinearIssueCandidateError("unknown_result"));
      init.signal.addEventListener("abort", abort, { once: true });
    });
    try {
      // Even an injected transport that ignores abort cannot extend this wait.
      // A late result is unknown; it never grants another mutation attempt.
      const attempted = providerFetch(ENDPOINT, init).then((response) => {
        if (init.signal.aborted) {
          void response.body?.cancel().catch(() => undefined);
          throw new LinearIssueCandidateError("unknown_result");
        }
        return response;
      });
      return await Promise.race([attempted, timeout]);
    } finally {
      init.signal.removeEventListener("abort", abort);
    }
  }
  function correlate(
    issue: z.output<typeof issueSchema>,
    expected: z.output<typeof exactSchema>,
    confirmedAt: Date
  ): LinearIssueCandidateResult {
    if (
      issue.id !== expected.issueId ||
      issue.team.id !== expected.teamId ||
      (issue.project?.id ?? null) !== expected.projectId ||
      issue.creator?.id !== context.viewerId ||
      issue.team.organization.id !== context.workspaceId ||
      issue.team.organization.urlKey !== context.workspaceUrlKey ||
      new URL(issue.url).pathname.split("/")[1] !== context.workspaceUrlKey
    )
      throw new LinearIssueCandidateError("unknown_result");
    return {
      acknowledgement: parse(
        externalIssueAcknowledgementV1Schema,
        {
          issueId: issue.id,
          workspaceId: context.workspaceId,
          teamId: issue.team.id,
          projectId: issue.project?.id ?? null,
          issueIdentifier: issue.identifier,
          issueUrl: issue.url
        },
        "unknown_result"
      ),
      state: issue.state,
      confirmedAt
    };
  }
  return {
    async createIssue(value: z.input<typeof createSchema>) {
      if (consumedCreate) throw new LinearIssueCandidateError("already_attempted");
      consumedCreate = true;
      const fields = parse(createSchema, value, "invalid_input");
      if (!scopes.includes("issues:create"))
        throw new LinearIssueCandidateError("permission_required");
      const result = await request(
        "create",
        {
          input: {
            id: fields.issueId,
            title: fields.title,
            description: fields.description,
            teamId: fields.teamId,
            ...(fields.projectId ? { projectId: fields.projectId } : {})
          }
        },
        createResponse
      );
      return correlate(result.data.issueCreate.issue, fields, result.confirmedAt);
    },
    async readExactIssue(value: z.input<typeof exactSchema>) {
      const expected = parse(exactSchema, value, "invalid_input");
      const result = await request("exact", { id: expected.issueId }, exactResponse);
      const viewer = result.data.viewer;
      if (
        viewer.id !== context.viewerId ||
        viewer.organization.id !== context.workspaceId ||
        viewer.organization.urlKey !== context.workspaceUrlKey
      )
        throw new LinearIssueCandidateError("unknown_result");
      return result.data.issue ? correlate(result.data.issue, expected, result.confirmedAt) : null;
    },
    getRetryAt() {
      return retryAt ? new Date(retryAt) : null;
    }
  };
}
