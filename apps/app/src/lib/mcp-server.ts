import { createHmac, timingSafeEqual } from "node:crypto";

import {
  ApplicationError,
  EXTERNAL_DRAFT_PAYLOAD_MAX_BYTES,
  rateLimitedError,
  type ApplicationPrincipal,
  type CapabilityInputMap,
  type CapabilityId,
  type CapabilityOutputMap,
  type UredanApplicationService,
  type TaskApplication
} from "@uredan/application";
import {
  createMcpAuditEventRepository,
  createMcpOAuthGrantRepository,
  createProfileRepository
} from "@uredan/db";
import {
  createUredanMcpPostHandler,
  externalAuthIdSchema,
  McpAuthenticationError,
  protectedResourceMetadata,
  proxyAuthorizationServerMetadata,
  resolveMcpConfig,
  verifyMockMcpToken,
  verifyWorkosMcpToken,
  type EnabledMcpConfig,
  type McpConfig,
  type McpToolAuditSink,
  type McpToolCategory,
  type McpToolRateLimiter,
  type WorkosMcpConfig
} from "@uredan/mcp/server";

import {
  createAccountExportApplicationRuntime,
  enforceAccountExportLimit
} from "./account-export-server";
import { createApplicationServerRuntime } from "./application-server";
import { createAdvancedTaskApplicationPorts } from "./advanced-task-system-server";
import { createCalendarApplicationRuntime } from "./calendar-application-server";
import { resolveCalendarIntegrationRolloutState } from "./calendar-integration-config";
import { createExternalIssueApplicationRuntime } from "./external-issue-application-server";
import { createIssueReviewApplicationRuntime } from "./issue-review-application-server";
import { resolveLinearRolloutState } from "./linear-integration-config";

import { createExternalDraftApplicationRuntime } from "./external-draft-application-server";
import { resolveGmailRolloutState } from "./gmail-integration-config";
import { createWorkSourceApplicationRuntime } from "./work-source-application-server";
import { resolveWorkSourceRolloutState } from "./work-source-config";
import { enforceRateLimit, rateLimitPolicies, RateLimitExceededError } from "./rate-limit";
import { createBrowserTaskApplication } from "./task-application-server";
import { createTaskSystemContextForOwner } from "./task-system-server";
import { dateInTimeZone } from "./zoned-date";

const MAX_MCP_BODY_BYTES = EXTERNAL_DRAFT_PAYLOAD_MAX_BYTES;
const MCP_RESUME_TTL_SECONDS = 10 * 60;
const MCP_RESUME_COOKIE_NAME = "uredan_mcp_resume";
const MCP_RESUME_VERSION = 1;
const AUDIT_REASON_PATTERN = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const MCP_AUTH_PROVIDER_OPERATIONS = new Set([
  "request",
  "get-user",
  "get-user-response",
  "list-authorized-applications",
  "list-authorized-applications-response",
  "resolve-authorization-response"
]);
const TASK_MUTATION_CAPABILITIES = new Set<CapabilityId>([
  "tasks.create",
  "tasks.update",
  "tasks.set_completion",
  "tasks.move",
  "tasks.reorder",
  "tasks.delete"
]);

export const mcpResumeContract = {
  cookieName: MCP_RESUME_COOKIE_NAME,
  cookiePath: "/auth/mcp",
  settingsQuery: "resumeMcp=1",
  callbackQuery: "resume=1",
  ttlSeconds: MCP_RESUME_TTL_SECONDS
} as const;

export type McpAvailability =
  | { readonly status: "disabled"; readonly config: McpConfig }
  | { readonly status: "enabled"; readonly config: EnabledMcpConfig }
  | { readonly status: "unavailable" };

type McpResumePayload = {
  readonly v: typeof MCP_RESUME_VERSION;
  readonly externalAuthId: string;
  readonly expiresAt: number;
};

function noStoreHeaders(input?: HeadersInit): Headers {
  const headers = new Headers(input);
  headers.set("Cache-Control", "no-store");
  return headers;
}

function jsonError(message: string, status: number): Response {
  return Response.json(
    { error: message },
    {
      status,
      headers: noStoreHeaders()
    }
  );
}

export function mcpNotFoundResponse(): Response {
  return jsonError("Not found.", 404);
}

export function mcpUnavailableResponse(): Response {
  return jsonError("AI access is temporarily unavailable.", 503);
}

export function mcpMethodNotAllowedResponse(allow = "POST"): Response {
  return Response.json(
    { error: "Method not allowed." },
    {
      status: 405,
      headers: noStoreHeaders({ Allow: allow })
    }
  );
}

export function resolveMcpAvailability(): McpAvailability {
  try {
    const config = resolveMcpConfig();
    return config.enabled ? { status: "enabled", config } : { status: "disabled", config };
  } catch {
    return { status: "unavailable" };
  }
}

export function handleMcpUnsupportedMethod(): Response {
  const availability = resolveMcpAvailability();
  if (availability.status === "disabled") return mcpNotFoundResponse();
  if (availability.status === "unavailable") return mcpUnavailableResponse();
  return mcpMethodNotAllowedResponse();
}

function workosAvailability():
  | { readonly status: "enabled"; readonly config: WorkosMcpConfig }
  | { readonly status: "disabled" }
  | { readonly status: "unavailable" } {
  const availability = resolveMcpAvailability();
  if (availability.status !== "enabled") return availability;
  if (availability.config.authMode !== "workos") return { status: "disabled" };
  return { status: "enabled", config: availability.config };
}

function hasExactRequestUrl(request: Request, config: McpConfig, pathname: string): boolean {
  try {
    const url = new URL(request.url);
    return (
      url.origin === config.appOrigin &&
      url.pathname === pathname &&
      url.username === "" &&
      url.password === "" &&
      url.search === "" &&
      url.hash === ""
    );
  } catch {
    return false;
  }
}

function hasAllowedOrigin(request: Request, config: McpConfig): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) return true;
  if (origin === "null") return false;
  try {
    const parsed = new URL(origin);
    return (
      parsed.origin === config.appOrigin &&
      origin === parsed.origin &&
      parsed.username === "" &&
      parsed.password === "" &&
      parsed.pathname === "/" &&
      parsed.search === "" &&
      parsed.hash === ""
    );
  } catch {
    return false;
  }
}

export function isCanonicalMcpRequest(
  request: Request,
  config: McpConfig,
  pathname: string
): boolean {
  return hasExactRequestUrl(request, config, pathname) && hasAllowedOrigin(request, config);
}

function opaqueClientDigest(clientId: string, secret: string): string {
  return createHmac("sha256", secret)
    .update("uredan-mcp-audit-v1")
    .update("\0client\0")
    .update(clientId)
    .digest("hex");
}

function safeAuditReason(reason: string | undefined): string {
  const normalized = reason?.toLowerCase();
  return normalized && AUDIT_REASON_PATTERN.test(normalized) ? normalized : "internal";
}

function createGrantStore() {
  const repository = createMcpOAuthGrantRepository();
  return {
    async authorize(input: {
      readonly clientId: string;
      readonly ownerId: string;
      readonly scopes: readonly string[];
      readonly sessionIdHash: string;
      readonly tokenSubjectHash: string;
    }) {
      const grant = await repository.registerOrTouch(input.ownerId, {
        clientId: input.clientId,
        scopes: input.scopes,
        sessionIdHash: input.sessionIdHash,
        tokenSubjectHash: input.tokenSubjectHash
      });
      return { grantId: grant.id, revoked: false };
    }
  };
}

function createAuditSink(config: EnabledMcpConfig): McpToolAuditSink {
  const repository = createMcpAuditEventRepository();
  return {
    async start(input) {
      await repository.start(input.ownerId, {
        requestId: input.requestId,
        clientIdHash: opaqueClientDigest(input.clientId, config.grantHashSecret),
        tool: input.tool,
        category: input.category
      });
    },
    async finish(input) {
      if (input.outcome === "succeeded") {
        await repository.finish(input.ownerId, input.requestId, {
          outcome: "succeeded"
        });
        return;
      }
      await repository.finish(input.ownerId, input.requestId, {
        outcome: input.outcome,
        reason: safeAuditReason(input.reason)
      });
    }
  };
}

function policyForCategory(category: McpToolCategory) {
  switch (category) {
    case "read":
      return rateLimitPolicies.mcpRead;
    case "write":
      return rateLimitPolicies.mcpWrite;
    case "delete":
      return rateLimitPolicies.mcpDelete;
  }
}

function createToolRateLimiter(request: Request): McpToolRateLimiter {
  return {
    async consume(input) {
      try {
        await enforceRateLimit({
          request,
          policy: policyForCategory(input.category),
          ownerId: input.ownerId,
          subjectSuffix: input.clientId
        });
      } catch (error) {
        if (error instanceof RateLimitExceededError) {
          return { retryAfterSeconds: error.retryAfterSeconds };
        }
        throw error;
      }
    }
  };
}

function withCanonicalTaskMutationLimit(
  application: UredanApplicationService,
  request: Request
): UredanApplicationService {
  return new Proxy(application, {
    get(target, property, receiver) {
      if (property !== "execute") return Reflect.get(target, property, receiver);
      return async <Id extends CapabilityId>(
        capabilityId: Id,
        principal: ApplicationPrincipal,
        input: CapabilityInputMap[Id]
      ): Promise<CapabilityOutputMap[Id]> => {
        if (TASK_MUTATION_CAPABILITIES.has(capabilityId)) {
          try {
            await enforceRateLimit({
              request,
              policy: rateLimitPolicies.taskMutation,
              ownerId: principal.subject
            });
          } catch (error) {
            if (error instanceof RateLimitExceededError) {
              throw rateLimitedError(error.retryAfterSeconds);
            }
            throw error;
          }
        }
        return target.execute(capabilityId, principal, input);
      };
    }
  });
}

async function createMcpTaskApplication(
  principal: ApplicationPrincipal,
  requestHeaders: Headers
): Promise<TaskApplication> {
  const now = new Date();
  const runtime = createApplicationServerRuntime(requestHeaders, now);
  const access = await runtime.ports.accounts.getAccess(principal.subject, now);
  const profileRepository = createProfileRepository();
  const assertOwner = (ownerId: string) => {
    if (ownerId !== principal.subject) {
      throw new ApplicationError("NOT_FOUND", "The requested item was not found.");
    }
  };
  const context = createTaskSystemContextForOwner({
    ownerId: principal.subject,
    today: dateInTimeZone(now, access.timezone),
    now
  });
  return createBrowserTaskApplication(context, {
    ...createAdvancedTaskApplicationPorts(
      {
        ownerId: principal.subject,
        today: context.today,
        timezone: access.timezone,
        now: now.toISOString()
      },
      { workSessionActor: { source: "mcp", clientId: principal.clientId } }
    ),
    clock: () => now,
    profiles: {
      async ensure({ ownerId }) {
        assertOwner(ownerId);
        const profile = await profileRepository.get(ownerId);
        return {
          timezone: access.timezone,
          workingHoursStartMinutes: profile?.workingHoursStartMinutes ?? 540,
          workingHoursEndMinutes: profile?.workingHoursEndMinutes ?? 1020,
          planningIncrementMinutes: profile?.planningIncrementMinutes ?? 5,
          dailyCapacityMinutes: profile?.dailyCapacityMinutes ?? 360,
          automaticDurationEnabled: profile?.automaticDurationEnabled ?? true
        };
      },
      async updateWorkingHours({ ownerId, startMinutes, endMinutes }) {
        assertOwner(ownerId);
        return profileRepository.updatePreferences(ownerId, {
          workingHoursStartMinutes: startMinutes,
          workingHoursEndMinutes: endMinutes
        });
      },
      async updatePlanningIncrement({ ownerId, planningIncrementMinutes }) {
        assertOwner(ownerId);
        return profileRepository.updatePreferences(ownerId, { planningIncrementMinutes });
      },
      async updateAutomaticDuration({ ownerId, automaticDurationEnabled }) {
        assertOwner(ownerId);
        const profile = await profileRepository.updatePreferences(ownerId, {
          automaticDurationEnabled
        });
        return { automaticDurationEnabled: profile.automaticDurationEnabled ?? true };
      },
      async updateDailyCapacity({ ownerId, dailyCapacityMinutes }) {
        assertOwner(ownerId);
        return profileRepository.updatePreferences(ownerId, { dailyCapacityMinutes });
      },
      async getDailyPlanningSession({ ownerId, localDate }) {
        assertOwner(ownerId);
        const session = await profileRepository.getDailyPlanningSession(ownerId, localDate);
        return session
          ? {
              localDate: session.localDate,
              currentStep: session.currentStep,
              completedAt: session.completedAt?.toISOString() ?? null,
              version: session.version
            }
          : null;
      },
      async saveDailyPlanningSession({ ownerId, localDate, now: sessionNow, ...input }) {
        assertOwner(ownerId);
        const session = await profileRepository.saveDailyPlanningSession(ownerId, localDate, {
          ...input,
          now: sessionNow
        });
        return session
          ? {
              localDate: session.localDate,
              currentStep: session.currentStep,
              completedAt: session.completedAt?.toISOString() ?? null,
              version: session.version
            }
          : null;
      }
    },
    entitlements: {
      async evaluate({ ownerId }) {
        assertOwner(ownerId);
        return { canWrite: access.canWrite };
      }
    },
    rollover: {
      async run({ ownerId, localToday, now: rolloverNow }) {
        assertOwner(ownerId);
        if (access.canWrite) {
          await runtime.ports.accounts.rollover(ownerId, localToday, rolloverNow);
        }
      }
    }
  }).application;
}

async function createMcpExternalDraftApplication(
  principal: ApplicationPrincipal,
  requestHeaders: Headers
) {
  const now = new Date();
  const runtime = createApplicationServerRuntime(requestHeaders, now);
  const access = await runtime.ports.accounts.getAccess(principal.subject, now);
  return createExternalDraftApplicationRuntime({
    ownerId: principal.subject,
    canWrite: access.canWrite
  }).application;
}

async function enforceCanonicalTaskMutationLimit(
  request: Request,
  principal: ApplicationPrincipal
): Promise<void> {
  try {
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.taskMutation,
      ownerId: principal.subject
    });
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      throw rateLimitedError(error.retryAfterSeconds);
    }
    throw error;
  }
}

async function enforceExternalDraftMutationLimit(
  request: Request,
  principal: ApplicationPrincipal
): Promise<void> {
  try {
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.externalDraftMutation,
      ownerId: principal.subject
    });
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      throw rateLimitedError(error.retryAfterSeconds);
    }
    throw error;
  }
}

export async function boundedMcpRequest(request: Request): Promise<Request | Response> {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    const parsed = Number(declaredLength);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      return jsonError("The request body length is invalid.", 400);
    }
    if (parsed > MAX_MCP_BODY_BYTES) {
      return jsonError("The request body is too large.", 413);
    }
  }

  const chunks: Uint8Array[] = [];
  let bodyLength = 0;
  const reader = request.body?.getReader();
  try {
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bodyLength += value.byteLength;
        if (bodyLength > MAX_MCP_BODY_BYTES) {
          await reader.cancel();
          return jsonError("The request body is too large.", 413);
        }
        chunks.push(value);
      }
    }
  } catch {
    try {
      await reader?.cancel();
    } catch {
      // The safe read failure below remains authoritative.
    }
    return jsonError("The request body could not be read.", 400);
  } finally {
    reader?.releaseLock();
  }

  const body = new Uint8Array(bodyLength);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new Request(request, { body });
}

function bearerVerifier(config: EnabledMcpConfig) {
  const grantStore = createGrantStore();
  return async (request: Request, bearerToken?: string) => {
    if (!bearerToken) return undefined;
    const startedAt = Date.now();
    try {
      const verified =
        config.authMode === "mock"
          ? await verifyMockMcpToken(bearerToken, config, grantStore)
          : await verifyWorkosMcpToken(bearerToken, config, { grantStore });
      return verified.authInfo;
    } catch (error) {
      if (config.authMode === "workos" && error instanceof McpAuthenticationError) {
        const requestId = request.headers.get("x-vercel-id");
        console.error("mcp_auth_verification_failed", {
          event: "mcp_auth_verification_failed",
          requestId: requestId && /^[A-Za-z0-9_.:-]{1,128}$/.test(requestId) ? requestId : null,
          durationMs: Date.now() - startedAt,
          reason: error.reason,
          providerOperation:
            error.providerOperation && MCP_AUTH_PROVIDER_OPERATIONS.has(error.providerOperation)
              ? error.providerOperation
              : null,
          providerStatus:
            error.providerStatus !== null &&
            Number.isInteger(error.providerStatus) &&
            error.providerStatus >= 100 &&
            error.providerStatus <= 599
              ? error.providerStatus
              : null
        });
      }
      return undefined;
    }
  };
}

function responseWithNoStore(response: Response): Response {
  const body = [204, 205, 304].includes(response.status) ? null : response.body;
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: noStoreHeaders(response.headers)
  });
}

export async function handleMcpPost(request: Request): Promise<Response> {
  const availability = resolveMcpAvailability();
  if (availability.status === "disabled") return mcpNotFoundResponse();
  if (availability.status === "unavailable") return mcpUnavailableResponse();
  const { config } = availability;

  if (!isCanonicalMcpRequest(request, config, "/mcp")) {
    return jsonError("The MCP resource is not available at this origin.", 403);
  }
  if (request.method !== "POST") return mcpMethodNotAllowedResponse();
  const mediaType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (mediaType !== "application/json") {
    return jsonError("MCP requests must use application/json.", 415);
  }

  try {
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.mcpVerification
    });
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      return Response.json(
        { error: error.message },
        {
          status: 429,
          headers: noStoreHeaders({ "Retry-After": String(error.retryAfterSeconds) })
        }
      );
    }
    return mcpUnavailableResponse();
  }

  const bounded = await boundedMcpRequest(request);
  if (bounded instanceof Response) return bounded;

  try {
    const runtime = createApplicationServerRuntime(request.headers);
    const calendarRollout = resolveCalendarIntegrationRolloutState();
    const gmailRollout = resolveGmailRolloutState();
    const workSourceRollout = resolveWorkSourceRolloutState();
    const linearRollout = resolveLinearRolloutState();
    const verifyBearer = bearerVerifier(config);
    const handler = createUredanMcpPostHandler({
      accountExportApplicationFor: async (principal: ApplicationPrincipal) =>
        createAccountExportApplicationRuntime(principal, request.headers),
      accountExportLimiter: (principal: ApplicationPrincipal) =>
        enforceAccountExportLimit(request, principal.ownerId),
      application: withCanonicalTaskMutationLimit(runtime.application, request),
      audit: createAuditSink(config),
      ...(calendarRollout.enabled
        ? {
            calendarApplicationFor: async () => createCalendarApplicationRuntime().application
          }
        : {}),
      ...(gmailRollout.draftAvailable
        ? {
            externalDraftApplicationFor: (principal: ApplicationPrincipal) =>
              createMcpExternalDraftApplication(principal, request.headers),
            externalDraftMutationLimiter: (principal: ApplicationPrincipal) =>
              enforceExternalDraftMutationLimit(request, principal)
          }
        : {}),
      ...(linearRollout.issueCreateAvailable
        ? {
            issueReviewApplicationFor: async (principal: ApplicationPrincipal) => {
              const access = await runtime.ports.accounts.getAccess(principal.ownerId, new Date());
              return createIssueReviewApplicationRuntime(
                { ownerId: principal.ownerId, canWrite: access.canWrite },
                {
                  entitlements: {
                    async canWrite(ownerId, now) {
                      return (
                        ownerId === principal.ownerId &&
                        (await runtime.ports.accounts.getAccess(ownerId, now)).canWrite
                      );
                    }
                  }
                }
              ).application;
            },
            issueReviewApplicationV2For: async (principal: ApplicationPrincipal) => {
              const access = await runtime.ports.accounts.getAccess(principal.ownerId, new Date());
              return createIssueReviewApplicationRuntime(
                { ownerId: principal.ownerId, canWrite: access.canWrite },
                {
                  entitlements: {
                    async canWrite(ownerId, now) {
                      return (
                        ownerId === principal.ownerId &&
                        (await runtime.ports.accounts.getAccess(ownerId, now)).canWrite
                      );
                    }
                  }
                }
              ).applicationV2;
            }
          }
        : {}),
      externalIssueApplicationFor: async (principal: ApplicationPrincipal) =>
        createExternalIssueApplicationRuntime({
          ownerId: principal.ownerId,
          async assertPrincipalCurrent(currentPrincipal) {
            const token = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
            const current = await verifyBearer(request, token);
            if (
              !current ||
              current.clientId !== currentPrincipal.clientId ||
              current.extra?.ownerId !== currentPrincipal.ownerId ||
              !currentPrincipal.scopes.every((scope) => current.scopes.includes(scope))
            )
              throw new ApplicationError("PERMISSION_DENIED", "The client authorization changed.");
          },
          entitlements: {
            async canWrite(ownerId, now) {
              return (
                ownerId === principal.ownerId &&
                (await runtime.ports.accounts.getAccess(ownerId, now)).canWrite
              );
            }
          }
        }).application,
      externalIssueApplicationV2For: async (principal: ApplicationPrincipal) =>
        createExternalIssueApplicationRuntime({
          ownerId: principal.ownerId,
          async assertPrincipalCurrent(currentPrincipal) {
            const token = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
            const current = await verifyBearer(request, token);
            if (
              !current ||
              current.clientId !== currentPrincipal.clientId ||
              current.extra?.ownerId !== currentPrincipal.ownerId ||
              !currentPrincipal.scopes.every((scope) => current.scopes.includes(scope))
            )
              throw new ApplicationError("PERMISSION_DENIED", "The client authorization changed.");
          },
          entitlements: {
            async canWrite(ownerId, now) {
              return (
                ownerId === principal.ownerId &&
                (await runtime.ports.accounts.getAccess(ownerId, now)).canWrite
              );
            }
          }
        }).applicationV2,
      externalIssueMutationLimiter: (principal) =>
        enforceCanonicalTaskMutationLimit(request, principal),
      workSourceApplicationFor: async () => createWorkSourceApplicationRuntime().application,
      workSourceCapabilities: workSourceRollout.enabled
        ? undefined
        : ["tasks.integration_sources.list_v2", "tasks.integration_sources.detach_v2"],
      config,
      rateLimiter: createToolRateLimiter(request),
      taskApplicationFor: (principal) => createMcpTaskApplication(principal, request.headers),
      taskMutationLimiter: (principal) => enforceCanonicalTaskMutationLimit(request, principal),
      verifyToken: verifyBearer
    });
    return responseWithNoStore(await handler(bounded));
  } catch {
    return mcpUnavailableResponse();
  }
}

function metadataHeaders(): Headers {
  return noStoreHeaders({
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Accept, Content-Type",
    Vary: "Origin"
  });
}

export async function handleProtectedResourceMetadata(
  request: Request,
  pathname: "/.well-known/oauth-protected-resource" | "/.well-known/oauth-protected-resource/mcp"
): Promise<Response> {
  const availability = workosAvailability();
  if (availability.status === "disabled") return mcpNotFoundResponse();
  if (availability.status === "unavailable") return mcpUnavailableResponse();
  if (!hasExactRequestUrl(request, availability.config, pathname)) {
    return mcpNotFoundResponse();
  }
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: metadataHeaders() });
  }
  if (request.method !== "GET") return mcpMethodNotAllowedResponse("GET, OPTIONS");
  return Response.json(protectedResourceMetadata(availability.config), {
    headers: metadataHeaders()
  });
}

export async function handleAuthorizationServerMetadata(request: Request): Promise<Response> {
  const availability = workosAvailability();
  if (availability.status === "disabled") return mcpNotFoundResponse();
  if (availability.status === "unavailable") return mcpUnavailableResponse();
  if (
    !hasExactRequestUrl(request, availability.config, "/.well-known/oauth-authorization-server")
  ) {
    return mcpNotFoundResponse();
  }
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: metadataHeaders() });
  }
  if (request.method !== "GET") return mcpMethodNotAllowedResponse("GET, OPTIONS");
  try {
    return Response.json(await proxyAuthorizationServerMetadata(availability.config), {
      headers: metadataHeaders()
    });
  } catch {
    return mcpUnavailableResponse();
  }
}

function resumeSignature(encoded: string, secret: string): Buffer {
  return createHmac("sha256", secret)
    .update("uredan-mcp-resume-v1")
    .update("\0")
    .update(encoded)
    .digest();
}

export function createMcpResumeState(
  externalAuthId: string,
  secret: string,
  now = new Date()
): string {
  const payload: McpResumePayload = {
    v: MCP_RESUME_VERSION,
    externalAuthId: externalAuthIdSchema.parse(externalAuthId),
    expiresAt: Math.floor(now.getTime() / 1000) + MCP_RESUME_TTL_SECONDS
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${encoded}.${resumeSignature(encoded, secret).toString("base64url")}`;
}

export function readMcpResumeState(
  value: string | undefined,
  secret: string,
  now = new Date()
): string | null {
  if (!value || value.length > 1_024) return null;
  const [encoded, suppliedSignature, extra] = value.split(".");
  if (!encoded || !suppliedSignature || extra) return null;
  let supplied: Buffer;
  try {
    supplied = Buffer.from(suppliedSignature, "base64url");
  } catch {
    return null;
  }
  const expected = resumeSignature(encoded, secret);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;

  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    if (
      Object.keys(payload).length !== 3 ||
      payload.v !== MCP_RESUME_VERSION ||
      typeof payload.expiresAt !== "number" ||
      !Number.isSafeInteger(payload.expiresAt) ||
      payload.expiresAt <= Math.floor(now.getTime() / 1000)
    ) {
      return null;
    }
    const externalAuthId = externalAuthIdSchema.safeParse(payload.externalAuthId);
    return externalAuthId.success ? externalAuthId.data : null;
  } catch {
    return null;
  }
}

export function readCookie(request: Request, name: string): string | undefined {
  const encoded = request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
  if (!encoded) return undefined;
  try {
    return decodeURIComponent(encoded);
  } catch {
    return undefined;
  }
}

export function mcpResumeCookie(
  value: string,
  config: WorkosMcpConfig,
  maxAge = MCP_RESUME_TTL_SECONDS
): string {
  const secure = new URL(config.appOrigin).protocol === "https:" ? "; Secure" : "";
  return `${MCP_RESUME_COOKIE_NAME}=${encodeURIComponent(
    value
  )}; Path=/auth/mcp; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
}

export function clearMcpResumeCookie(config: WorkosMcpConfig): string {
  return mcpResumeCookie("", config, 0);
}

export function getWorkosMcpAvailability() {
  return workosAvailability();
}

export async function enforceMcpAuthCompletionLimit(
  request: Request,
  ownerId?: string
): Promise<Response | null> {
  try {
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.mcpAuthCompletion,
      ownerId
    });
    return null;
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      return Response.json(
        { error: error.message },
        {
          status: 429,
          headers: noStoreHeaders({ "Retry-After": String(error.retryAfterSeconds) })
        }
      );
    }
    return mcpUnavailableResponse();
  }
}

export async function enforceMcpPreAuthLimit(request: Request): Promise<Response | null> {
  try {
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.mcpUnauthenticated
    });
    return null;
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      return Response.json(
        { error: error.message },
        {
          status: 429,
          headers: noStoreHeaders({ "Retry-After": String(error.retryAfterSeconds) })
        }
      );
    }
    return mcpUnavailableResponse();
  }
}
