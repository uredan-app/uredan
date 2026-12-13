import { assertSameOrigin, routeError } from "@/lib/http";
import {
  getReadablePlannerContextForSession,
  PlannerAuthenticationError,
  serializeSyncEntitlement
} from "@/lib/planner-server";
import {
  PlannerSyncCursorError,
  PlannerSyncExecutionError,
  syncPlanner
} from "@/lib/planner-sync-server";
import {
  enabledSyncEntityKinds,
  servedSyncEntityKinds
} from "@/lib/planner-sync-server/entity-reads";
import {
  advertisedSyncMutationKinds,
  enabledSyncMutationKinds
} from "@/lib/planner-sync-server/mutation-gates";
import {
  formatSyncFeaturesHeader,
  parseSyncEntityKindsHeader,
  parseSyncEntitySnapshotHeader,
  PLANNER_SYNC_CLIENT_REVISION,
  PLANNER_SYNC_CLIENT_REVISION_HEADER,
  PLANNER_SYNC_CURSOR_ANCHOR_HEADER,
  PLANNER_SYNC_ENTITIES_HEADER,
  PLANNER_SYNC_ENTITY_CLIENT_REVISION,
  PLANNER_SYNC_ENTITY_SNAPSHOT_HEADER,
  PLANNER_SYNC_ERROR_CODES,
  PLANNER_SYNC_FEATURES_HEADER,
  PLANNER_SYNC_MAX_REQUEST_BYTES,
  PLANNER_SYNC_MINIMUM_CLIENT_REVISION,
  PLANNER_SYNC_SERVER_REVISION_HEADER,
  parsePlannerSyncCursorAnchor,
  parsePlannerSyncProtocolRevision,
  plannerSyncRequestEnvelopeSchema,
  isSyncEntityMutation,
  SYNC_MUTATION_GATES,
  syncMutationSchema,
  type PlannerSyncRequestEnvelope,
  type PlannerSyncEntityResponse,
  type PlannerSyncResponse
} from "@/lib/planner-sync-protocol";
import { syncEntityMutationSchema } from "@/lib/planner-sync-protocol/entity-schemas";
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

/** A registered kind, task or entity (ADR 0055), as logged; anything else is "unknown". */
function loggedMutationKind(kind: unknown): string {
  return typeof kind === "string" && Object.hasOwn(SYNC_MUTATION_GATES, kind) ? kind : "unknown";
}

function requestMetadata(input: PlannerSyncRequestEnvelope | null, clientRevision: number) {
  return input
    ? {
        clientRevision,
        mutationCount: input.mutations.length,
        mutationKinds: countValues(input.mutations.map(({ kind }) => loggedMutationKind(kind)))
      }
    : { clientRevision, mutationCount: null, mutationKinds: {} };
}

function responseMetadata(
  response: PlannerSyncResponse | PlannerSyncEntityResponse,
  input: PlannerSyncRequestEnvelope
) {
  return {
    // Mutations a newer client sent that this server left for a later server.
    deferredMutationCount: Math.max(0, input.mutations.length - response.results.length),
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
  return validationIssueMetadata(Array.isArray(error.issues) ? error.issues : []);
}

function validationIssueMetadata(issues: unknown[]) {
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

/**
 * Diagnostics for items settled as `rejected/invalid`; never their values. An item a closed gate
 * holds is not settled, malformed or not, so it is counted as held instead.
 */
function invalidMutationMetadata(
  input: PlannerSyncRequestEnvelope,
  gateHeldIndexes: ReadonlySet<number>
) {
  const invalid = input.mutations.flatMap((item, index) => {
    if (gateHeldIndexes.has(index)) return [];
    // Validated as the server validates it: an entity-addressed mutation (ADR 0055) only
    // against the registered entity kinds.
    const parsed = isSyncEntityMutation(item)
      ? syncEntityMutationSchema.safeParse(item)
      : syncMutationSchema.safeParse(item);
    return parsed.success ? [] : [{ index, issues: parsed.error.issues }];
  });
  if (invalid.length === 0) return null;
  return {
    invalidMutationIndexes: invalid.map(({ index }) => index),
    ...validationIssueMetadata(
      invalid.flatMap(({ index, issues }) =>
        issues.map((issue) => ({ ...issue, path: ["mutations", index, ...issue.path] }))
      )
    )
  };
}

function protocolHeaders(response: Response): Response {
  response.headers.set("Cache-Control", "no-store");
  response.headers.set(PLANNER_SYNC_SERVER_REVISION_HEADER, String(PLANNER_SYNC_CLIENT_REVISION));
  return response;
}

function noStore(response: Response): Response {
  return protocolHeaders(response);
}

function errorResponse(message: string, status: number, code?: string): Response {
  return protocolHeaders(
    Response.json(code ? { error: message, code } : { error: message }, { status })
  );
}

/**
 * Every response to a revision-3 client, errors included, advertises the
 * kinds this server accepts now (ADR 0055, "Feature advertisement"). A
 * revision-3 client reads a response without it as a rollback, so only a
 * server that serves no entity kinds leaves it out. Earlier clients never
 * receive it.
 */
export async function POST(request: Request): Promise<Response> {
  const response = await handlePlannerSync(request);
  const clientRevision = parsePlannerSyncProtocolRevision(
    request.headers.get(PLANNER_SYNC_CLIENT_REVISION_HEADER)
  );
  if (clientRevision >= PLANNER_SYNC_ENTITY_CLIENT_REVISION) {
    response.headers.set(
      PLANNER_SYNC_FEATURES_HEADER,
      formatSyncFeaturesHeader({
        entityKinds: enabledSyncEntityKinds(),
        mutationKinds: advertisedSyncMutationKinds()
      })
    );
  }
  return response;
}

async function handlePlannerSync(request: Request): Promise<Response> {
  const startedAt = Date.now();
  const correlationId = requestId(request);
  let phase: SyncRoutePhase = "origin";
  let input: PlannerSyncRequestEnvelope | null = null;
  const clientRevision = parsePlannerSyncProtocolRevision(
    request.headers.get(PLANNER_SYNC_CLIENT_REVISION_HEADER)
  );
  try {
    assertSameOrigin(request);
    if (isMockAuthMode()) {
      return errorResponse("Mock planner changes are saved in this browser.", 409);
    }

    phase = "authentication";
    const session = await getViewerSession(request.headers);
    if (!session) throw new PlannerAuthenticationError();
    if (clientRevision < PLANNER_SYNC_MINIMUM_CLIENT_REVISION) {
      // The durable browser outbox survives the reload that this asks for.
      return errorResponse(
        "This version of Uredan needs to reload before synchronizing.",
        409,
        PLANNER_SYNC_ERROR_CODES.clientUpdateRequired
      );
    }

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
    input = plannerSyncRequestEnvelopeSchema.parse(JSON.parse(rawBody));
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
    // A mutation-free request counts against the pull limit only when the pull
    // does real work. An up-to-date poll stays free: every open tab sends one
    // after each local write, and it reads only the head and the anchor.
    const ownerId = session.user.id;
    const admitCostlyPull =
      input.mutations.length > 0
        ? undefined
        : () => enforceRateLimit({ request, policy: rateLimitPolicies.taskSyncPull, ownerId });

    phase = "context";
    const context = await getReadablePlannerContextForSession(request.headers, session);
    // Revision 3 negotiates entity kinds in headers (ADR 0055, Release B).
    const enabledEntityKinds = enabledSyncEntityKinds();
    const entityKinds = servedSyncEntityKinds(
      clientRevision,
      parseSyncEntityKindsHeader(request.headers.get(PLANNER_SYNC_ENTITIES_HEADER)),
      enabledEntityKinds
    );
    phase = "sync";
    const {
      response,
      cursorAnchor,
      gateHeldMutationIndexes = []
    } = await syncPlanner(
      {
        ownerId,
        entitlement: serializeSyncEntitlement(context.entitlement),
        now: context.now,
        localToday: context.today,
        cursorAnchor: parsePlannerSyncCursorAnchor(
          request.headers.get(PLANNER_SYNC_CURSOR_ANCHOR_HEADER)
        ),
        clientRevision,
        admitCostlyPull,
        // Earlier clients get no entity context, so their sync is unchanged.
        // They only send revision-2 kinds, which no switch can close.
        ...(clientRevision >= PLANNER_SYNC_ENTITY_CLIENT_REVISION
          ? {
              enabledMutationKinds: enabledSyncMutationKinds(),
              enabledEntityKinds,
              entityKinds,
              entitySnapshots: parseSyncEntitySnapshotHeader(
                request.headers.get(PLANNER_SYNC_ENTITY_SNAPSHOT_HEADER)
              ).filter(({ entityKind }) => entityKinds.includes(entityKind))
            }
          : {})
      },
      input
    );

    if (input.mutations.length > 0) {
      const invalid = invalidMutationMetadata(input, new Set(gateHeldMutationIndexes));
      if (invalid) {
        console.warn("planner_sync_mutation_invalid", {
          event: "planner_sync_mutation_invalid",
          requestId: correlationId,
          phase: "mutation",
          ...requestMetadata(input, clientRevision),
          ...invalid
        });
      }
      console.info("planner_sync_completed", {
        event: "planner_sync_completed",
        requestId: correlationId,
        durationMs: Date.now() - startedAt,
        ...requestMetadata(input, clientRevision),
        ...responseMetadata(response, input),
        // Held by a closed gate (ADR 0055, "Rollback"): neither settled nor invalid.
        gateHeldMutationCount: gateHeldMutationIndexes.length
      });
    }

    phase = "response";
    const success = protocolHeaders(Response.json(response));
    if (cursorAnchor) success.headers.set(PLANNER_SYNC_CURSOR_ANCHOR_HEADER, cursorAnchor);
    return success;
  } catch (error) {
    const metadata = {
      requestId: correlationId,
      phase,
      durationMs: Date.now() - startedAt,
      ...requestMetadata(input, clientRevision)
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
      // Revision-2 browsers keep their outbox and pull a fresh snapshot.
      console.info("planner_sync_cursor_reset", {
        event: "planner_sync_cursor_reset",
        ...metadata
      });
      return errorResponse(error.message, 409, PLANNER_SYNC_ERROR_CODES.cursorReset);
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
        return protocolHeaders(
          Response.json(
            {
              error: "Planner sync could not complete.",
              failure: {
                phase: "mutation",
                mutationId: input.mutations[error.mutationIndex]!.mutationId
              }
            },
            { status: response.status }
          )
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
