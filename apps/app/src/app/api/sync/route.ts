import { assertSameOrigin, routeError } from "@/lib/http";
import {
  getReadablePlannerContext,
  PlannerAuthenticationError,
  serializeSyncEntitlement
} from "@/lib/planner-server";
import {
  PlannerSyncCursorError,
  PlannerSyncExecutionError,
  syncPlanner
} from "@/lib/planner-sync-server";
import {
  PLANNER_SYNC_MAX_REQUEST_BYTES,
  plannerSyncRequestSchema,
  type PlannerSyncRequest,
  type PlannerSyncResponse
} from "@/lib/planner-sync-protocol";
import { validPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";

type SyncRoutePhase =
  | "authentication"
  | "context"
  | "origin"
  | "parse"
  | "rate-limit"
  | "response"
  | "scope"
  | "size"
  | "sync";

function countValues(values: readonly string[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return Object.fromEntries([...counts].sort(([left], [right]) => left.localeCompare(right)));
}

function requestId(request: Request): string | null {
  const value = request.headers.get("x-vercel-id");
  return value && /^[A-Za-z0-9_.:-]{1,128}$/.test(value) ? value : null;
}

function requestMetadata(input: PlannerSyncRequest | null) {
  return input
    ? {
        mutationCount: input.mutations.length,
        mutationKinds: countValues(input.mutations.map(({ kind }) => kind))
      }
    : { mutationCount: null, mutationKinds: {} };
}

function responseMetadata(response: PlannerSyncResponse) {
  return {
    resultStatuses: countValues(response.results.map(({ status }) => status)),
    resultReasons: countValues(
      response.results.flatMap((result) => ("reason" in result ? [result.reason] : []))
    ),
    changeCount: response.changes.length,
    hasMore: response.hasMore
  };
}

function safeErrorToken(value: unknown, pattern: RegExp): string | null {
  return typeof value === "string" && pattern.test(value) ? value : null;
}

function errorChain(error: unknown): object[] {
  const chain: object[] = [];
  const seen = new Set<object>();
  let current = error;
  while (
    typeof current === "object" &&
    current !== null &&
    !seen.has(current) &&
    chain.length < 5
  ) {
    chain.push(current);
    seen.add(current);
    current = "cause" in current ? current.cause : null;
  }
  return chain;
}

function failureMetadata(error: unknown) {
  const execution = error instanceof PlannerSyncExecutionError ? error : null;
  const chain = errorChain(execution?.cause ?? error);
  const errorType = chain
    .map((item) => safeErrorToken("name" in item ? item.name : null, /^[A-Za-z][A-Za-z0-9]{0,63}$/))
    .find((value) => value !== null);
  const errorCode = chain
    .map((item) => safeErrorToken("code" in item ? item.code : null, /^[A-Z0-9_]{1,16}$/i))
    .find((value) => value !== null);
  const constraint = chain
    .map((item) =>
      safeErrorToken("constraint" in item ? item.constraint : null, /^[a-z][a-z0-9_]{0,127}$/)
    )
    .find((value) => value !== null);
  return {
    syncPhase: execution?.phase ?? null,
    mutationIndex: execution?.mutationIndex ?? null,
    mutationKind: execution?.mutationKind ?? null,
    errorType: errorType ?? (error instanceof Error ? "Error" : "UnknownError"),
    errorCode: errorCode ?? null,
    constraint: constraint ?? null
  };
}

function validationMetadata(error: unknown) {
  if (!(error instanceof Error) || error.name !== "ZodError" || !("issues" in error)) {
    return { validationIssueCount: null, validationIssueCodes: {}, validationIssuePaths: [] };
  }
  const issues = Array.isArray(error.issues) ? error.issues : [];
  const codes = issues.flatMap((issue) =>
    typeof issue === "object" && issue !== null && "code" in issue
      ? [safeErrorToken(issue.code, /^[a-z][a-z0-9_]{0,39}$/) ?? "unknown"]
      : ["unknown"]
  );
  const paths = issues.slice(0, 8).flatMap((issue) => {
    if (
      typeof issue !== "object" ||
      issue === null ||
      !("path" in issue) ||
      !Array.isArray(issue.path)
    ) {
      return [];
    }
    const rawPath: unknown[] = issue.path;
    const path = rawPath
      .slice(0, 8)
      .map((segment: unknown) =>
        typeof segment === "number"
          ? String(segment)
          : safeErrorToken(segment, /^[A-Za-z][A-Za-z0-9_-]{0,39}$/)
      )
      .filter((segment: string | null): segment is string => segment !== null)
      .join(".");
    return path ? [path] : [];
  });
  return {
    validationIssueCount: issues.length,
    validationIssueCodes: countValues(codes),
    validationIssuePaths: paths
  };
}

function noStore(response: Response): Response {
  response.headers.set("Cache-Control", "no-store");
  return response;
}

function errorResponse(message: string, status: number): Response {
  return Response.json(
    { error: message },
    {
      status,
      headers: { "Cache-Control": "no-store" }
    }
  );
}

export async function POST(request: Request): Promise<Response> {
  const startedAt = Date.now();
  const correlationId = requestId(request);
  let phase: SyncRoutePhase = "origin";
  let input: PlannerSyncRequest | null = null;
  try {
    assertSameOrigin(request);
    if (isMockAuthMode()) {
      return errorResponse("Mock planner changes are saved in this browser.", 409);
    }

    phase = "authentication";
    const session = await getViewerSession(request.headers);
    if (!session) throw new PlannerAuthenticationError();

    phase = "size";
    const contentLength = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(contentLength) && contentLength > PLANNER_SYNC_MAX_REQUEST_BYTES) {
      return errorResponse("The synchronization request was too large.", 413);
    }
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > PLANNER_SYNC_MAX_REQUEST_BYTES) {
      return errorResponse("The synchronization request was too large.", 413);
    }
    phase = "parse";
    input = plannerSyncRequestSchema.parse(JSON.parse(rawBody));
    phase = "scope";
    if (!validPlannerSyncScopeToken(session.user.id, session.session.id, input.scopeToken)) {
      return errorResponse("The planner account changed. Reload before synchronizing.", 409);
    }
    if (input.mutations.length > 0) {
      phase = "rate-limit";
      await enforceRateLimit({
        request,
        policy: rateLimitPolicies.taskMutation,
        ownerId: session.user.id
      });
    }

    phase = "context";
    const context = await getReadablePlannerContext(request.headers);
    phase = "sync";
    const response = await syncPlanner(
      {
        ownerId: context.session.user.id,
        entitlement: serializeSyncEntitlement(context.entitlement),
        now: context.now,
        localToday: context.today
      },
      input
    );

    if (input.mutations.length > 0) {
      console.info("planner_sync_completed", {
        event: "planner_sync_completed",
        requestId: correlationId,
        durationMs: Date.now() - startedAt,
        ...requestMetadata(input),
        ...responseMetadata(response)
      });
    }

    phase = "response";
    return Response.json(response, {
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    const metadata = {
      requestId: correlationId,
      phase,
      durationMs: Date.now() - startedAt,
      ...requestMetadata(input)
    };
    if (error instanceof SyntaxError) {
      console.warn("planner_sync_validation_failed", {
        event: "planner_sync_validation_failed",
        ...metadata,
        ...validationMetadata(error)
      });
      return errorResponse("The request was not valid.", 400);
    }
    if (error instanceof PlannerSyncCursorError) {
      return errorResponse(error.message, 409);
    }
    const response = noStore(routeError(error, { logUnexpected: false }));
    if (response.status === 400) {
      console.warn("planner_sync_validation_failed", {
        event: "planner_sync_validation_failed",
        ...metadata,
        ...validationMetadata(error)
      });
    } else if (response.status >= 500) {
      console.error("planner_sync_failed", {
        event: "planner_sync_failed",
        ...metadata,
        status: response.status,
        ...failureMetadata(error)
      });
      if (
        error instanceof PlannerSyncExecutionError &&
        error.phase === "mutation" &&
        error.mutationIndex !== null &&
        input?.mutations[error.mutationIndex]
      ) {
        return Response.json(
          {
            error: "Planner sync could not complete.",
            failure: {
              phase: "mutation",
              mutationId: input.mutations[error.mutationIndex]!.mutationId
            }
          },
          { status: response.status, headers: { "Cache-Control": "no-store" } }
        );
      }
    } else if (response.status === 429) {
      console.warn("planner_sync_deferred", {
        event: "planner_sync_deferred",
        ...metadata,
        status: response.status
      });
    }
    return response;
  }
}
