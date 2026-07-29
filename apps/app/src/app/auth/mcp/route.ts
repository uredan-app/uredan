import {
  completeStandaloneConnect,
  externalAuthIdSchema,
  type WorkosMcpConfig
} from "@uredan/mcp/server";

import {
  clearMcpResumeCookie,
  createMcpResumeState,
  enforceMcpAuthCompletionLimit,
  enforceMcpPreAuthLimit,
  getWorkosMcpAvailability,
  mcpNotFoundResponse,
  mcpResumeContract,
  mcpResumeCookie,
  mcpUnavailableResponse,
  readCookie,
  readMcpResumeState
} from "@/lib/mcp-server";
import { getViewerSession } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type McpCompletionFlow =
  { readonly kind: "start"; readonly externalAuthId: string } | { readonly kind: "resume" };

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

export async function GET(request: Request): Promise<Response> {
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

  try {
    const redirect = await completeStandaloneConnect(config, {
      externalAuthId,
      ownerId: session.user.id,
      email: session.user.email,
      name: session.user.name
    });
    return redirectResponse(redirect, clearMcpResumeCookie(config));
  } catch {
    return mcpUnavailableResponse();
  }
}
