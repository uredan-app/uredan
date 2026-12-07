import {
  completeStandaloneConnect,
  externalAuthIdSchema,
  isMcpOwnerInRollout,
  McpProviderError,
  type WorkosMcpConfig
} from "@uredan/mcp/server";

import {
  getWorkosMcpAvailability,
  mcpNotFoundResponse,
  mcpUnavailableResponse
} from "@/lib/mcp-http";
import {
  clearMcpResumeCookie,
  createMcpResumeState,
  enforceMcpAuthCompletionLimit,
  enforceMcpPreAuthLimit,
  mcpResumeContract,
  mcpResumeCookie,
  readCookie,
  readMcpResumeState
} from "@/lib/mcp-server";
import { getViewerSession } from "@/lib/runtime";

type McpCompletionFlow =
  { readonly kind: "start"; readonly externalAuthId: string } | { readonly kind: "resume" };

const standaloneConnectOperations = [
  "request",
  "complete",
  "complete-response",
  "unsafe-redirect"
] as const;
const standaloneConnectErrorCodes = [
  "external_auth_session_already_completed",
  "user_consent_options_not_supported",
  "email_change_not_allowed",
  "email_not_available",
  "invalid_email"
] as const;

function completionFlow(url: URL): McpCompletionFlow | null {
  const entries = [...url.searchParams.entries()];
  if (entries.length !== 1) return null;
  const [name, value] = entries[0]!;
  if (name === "resume" && value === "1") return { kind: "resume" };
  if (name !== "external_auth_id") return null;
  const externalAuthId = externalAuthIdSchema.safeParse(value);
  return externalAuthId.success ? { kind: "start", externalAuthId: externalAuthId.data } : null;
}

function canonicalCompletionRequest(request: Request, config: WorkosMcpConfig): URL | null {
  try {
    const url = new URL(request.url);
    if (
      url.origin !== config.appOrigin ||
      url.pathname !== "/auth/mcp" ||
      url.username ||
      url.password ||
      url.hash
    ) {
      return null;
    }
    const origin = request.headers.get("origin");
    if (origin !== null && origin !== config.appOrigin) return null;
    return url;
  } catch {
    return null;
  }
}

function responseHeaders(cookie?: string): Headers {
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer"
  });
  if (cookie) headers.append("Set-Cookie", cookie);
  return headers;
}

function redirectResponse(location: string, cookie?: string): Response {
  const headers = responseHeaders(cookie);
  headers.set("Location", location);
  return new Response(null, { status: 302, headers });
}

function invalidResumeResponse(config: WorkosMcpConfig): Response {
  return Response.json(
    { error: "The AI connection request expired or was not valid." },
    {
      status: 400,
      headers: responseHeaders(clearMcpResumeCookie(config))
    }
  );
}

function signInRedirect(config: WorkosMcpConfig, cookie?: string): Response {
  const returnTo = `/settings?${mcpResumeContract.settingsQuery}`;
  const signIn = new URL("/sign-in", config.appOrigin);
  signIn.searchParams.set("returnTo", returnTo);
  return redirectResponse(signIn.toString(), cookie);
}

function requestId(request: Request): string | null {
  const value = request.headers.get("x-vercel-id");
  return value && /^[A-Za-z0-9_.:-]{1,128}$/.test(value) ? value : null;
}

function providerOperation(error: McpProviderError): string {
  return (standaloneConnectOperations as readonly string[]).includes(error.operation)
    ? error.operation
    : "unknown";
}

function providerStatus(error: McpProviderError): number | null {
  const status = error.status;
  return status !== null && Number.isInteger(status) && status >= 100 && status <= 599
    ? status
    : null;
}

function providerCode(error: McpProviderError): string | null {
  return (standaloneConnectErrorCodes as readonly string[]).includes(error.code ?? "")
    ? error.code
    : null;
}

function providerRequestId(error: McpProviderError): string | null {
  const value = error.requestId;
  return value && /^[A-Za-z0-9_-]{1,200}$/.test(value) ? value : null;
}

export async function GET(request: Request): Promise<Response> {
  const startedAt = Date.now();
  const correlationId = requestId(request);
  const availability = getWorkosMcpAvailability();
  if (availability.status === "disabled") return mcpNotFoundResponse();
  if (availability.status === "unavailable") return mcpUnavailableResponse();
  const { config } = availability;
  const url = canonicalCompletionRequest(request, config);
  if (!url) return mcpNotFoundResponse();
  const flow = completionFlow(url);
  if (!flow) return invalidResumeResponse(config);

  const preAuthLimit = await enforceMcpPreAuthLimit(request);
  if (preAuthLimit) return preAuthLimit;

  let session: Awaited<ReturnType<typeof getViewerSession>>;
  try {
    session = await getViewerSession(request.headers);
  } catch {
    return mcpUnavailableResponse();
  }
  const completionLimit = await enforceMcpAuthCompletionLimit(request, session?.user.id);
  if (completionLimit) return completionLimit;

  const existingResumeState =
    flow.kind === "resume" ? readCookie(request, mcpResumeContract.cookieName) : undefined;
  const externalAuthId =
    flow.kind === "start"
      ? flow.externalAuthId
      : readMcpResumeState(existingResumeState, config.grantHashSecret);
  if (!externalAuthId) return invalidResumeResponse(config);

  if (!session) {
    const state =
      flow.kind === "start"
        ? createMcpResumeState(externalAuthId, config.grantHashSecret)
        : existingResumeState;
    if (!state) return invalidResumeResponse(config);
    return signInRedirect(config, mcpResumeCookie(state, config));
  }

  if (!isMcpOwnerInRollout(config, session.user.id)) {
    const response = mcpNotFoundResponse();
    response.headers.append("Set-Cookie", clearMcpResumeCookie(config));
    return response;
  }

  try {
    const redirect = await completeStandaloneConnect(config, {
      externalAuthId,
      ownerId: session.user.id,
      email: session.user.email
    });
    return redirectResponse(redirect, clearMcpResumeCookie(config));
  } catch (error) {
    const providerError = error instanceof McpProviderError ? error : null;
    console.error("mcp_auth_completion_failed", {
      event: "mcp_auth_completion_failed",
      requestId: correlationId,
      durationMs: Date.now() - startedAt,
      providerOperation: providerError ? providerOperation(providerError) : "unknown",
      providerStatus: providerError ? providerStatus(providerError) : null,
      providerCode: providerError ? providerCode(providerError) : null,
      providerRequestId: providerError ? providerRequestId(providerError) : null
    });
    return mcpUnavailableResponse();
  }
}
