import { AccountDeletionUnavailableError, prepareNeonAccountDeletion } from "./account-deletion";
export {
  AccountDeletionSessionError,
  AccountDeletionUnavailableError,
  AccountDeletionUnconfirmedError
} from "./account-deletion";
import { readNeonAuthConfiguration, type NeonAuthConfiguration } from "./config";
import { createDevelopmentAuthProvider } from "./mock";
import {
  AuthenticationRequiredError,
  AuthConfigurationError,
  type AuthSession,
  type AuthSessionProvider,
  type AuthUserDeletionProvider
} from "./types";

const AUTH_ROUTE_PREFIX = "/api/auth/";
const NEON_AUTH_COOKIE_PREFIX = "__Secure-neon-auth";
const NEON_AUTH_SESSION_CHALLENGE_COOKIE_NAME = `${NEON_AUTH_COOKIE_PREFIX}.session_challange`;
const NEON_AUTH_SESSION_VERIFIER_PARAM_NAME = "neon_auth_session_verifier";
const FORWARDED_HEADERS = ["authorization", "content-type", "referer", "user-agent"] as const;

type RouteContext = {
  params?: Promise<{ path?: string[]; all?: string[] }> | { path?: string[]; all?: string[] };
};

type NeonAuthRouteHandler = (request: Request, context?: RouteContext) => Promise<Response>;

type AuthHandlerMap = Record<"GET" | "POST" | "PUT" | "DELETE" | "PATCH", NeonAuthRouteHandler>;

function extractNeonCookies(headers: Headers): string {
  const cookie = headers.get("cookie");
  if (!cookie) return "";

  return cookie
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(NEON_AUTH_COOKIE_PREFIX))
    .join("; ");
}

function hasCookie(headers: Headers, name: string): boolean {
  const cookie = headers.get("cookie");
  if (!cookie) return false;

  const prefix = `${name}=`;
  return cookie
    .split(";")
    .map((part) => part.trim())
    .some((part) => part.startsWith(prefix));
}

function requestOrigin(request: Request): string {
  return (
    request.headers.get("origin") ??
    request.headers.get("referer")?.split("/").slice(0, 3).join("/") ??
    new URL(request.url).origin
  );
}

function requestHeadersOrigin(requestHeaders: Headers): string | undefined {
  const explicitOrigin = requestHeaders.get("origin");
  if (explicitOrigin) return explicitOrigin;

  const referer = requestHeaders.get("referer");
  if (referer) {
    try {
      return new URL(referer).origin;
    } catch {
      // Continue to the forwarded-host fallback.
    }
  }

  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host");
  if (host) {
    const protocol =
      requestHeaders.get("x-forwarded-proto") ??
      (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");
    return `${protocol}://${host}`;
  }

  const applicationUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (!applicationUrl) return undefined;

  try {
    return new URL(applicationUrl).origin;
  } catch {
    return undefined;
  }
}

function upstreamHeaders(request: Request): Headers {
  const headers = new Headers();

  for (const name of FORWARDED_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  headers.set("origin", requestOrigin(request));
  headers.set("cookie", extractNeonCookies(request.headers));
  headers.set("x-neon-auth-middleware", "true");
  return headers;
}

function setCookieHeaders(headers: Headers): string[] {
  const withGetSetCookie = headers as Headers & {
    getSetCookie?: () => string[];
  };

  if (withGetSetCookie.getSetCookie) {
    return withGetSetCookie.getSetCookie();
  }

  const value = headers.get("set-cookie");
  return value ? [value] : [];
}

function rewriteCookieForApplication(cookie: string): string {
  const withoutUpstreamDomain = cookie.replace(/;\s*domain=[^;]+/gi, "");
  const withoutPartitioning = withoutUpstreamDomain.replace(/;\s*partitioned\b/gi, "");
  const withApplicationPath = /;\s*path=/i.test(withoutPartitioning)
    ? withoutPartitioning.replace(/;\s*path=[^;]+/gi, "; Path=/")
    : `${withoutPartitioning}; Path=/`;
  const withSameSite = withApplicationPath.replace(/;\s*samesite=[^;]+/gi, "; SameSite=Lax");

  return /;\s*samesite=/i.test(withSameSite) ? withSameSite : `${withSameSite}; SameSite=Lax`;
}

function proxyResponse(upstream: Response): Response {
  const headers = new Headers();

  for (const name of ["content-type", "set-auth-jwt", "set-auth-token", "x-neon-ret-request-id"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }

  for (const cookie of setCookieHeaders(upstream.headers)) {
    headers.append("set-cookie", rewriteCookieForApplication(cookie));
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers
  });
}

async function resolvePath(request: Request, context?: RouteContext): Promise<string> {
  const params = context?.params ? await context.params : undefined;
  const segments = params?.path ?? params?.all;

  if (segments?.length) {
    return segments.map(encodeURIComponent).join("/");
  }

  const pathname = new URL(request.url).pathname;
  const prefixIndex = pathname.indexOf(AUTH_ROUTE_PREFIX);
  return prefixIndex >= 0 ? pathname.slice(prefixIndex + AUTH_ROUTE_PREFIX.length) : "";
}

async function proxyAuthRequest(request: Request, context?: RouteContext): Promise<Response> {
  const configuration = readNeonAuthConfiguration();
  if (!configuration) {
    return Response.json({ error: "Neon Auth is not configured." }, { status: 503 });
  }

  const path = await resolvePath(request, context);
  if (!path || path.includes("..")) {
    return Response.json({ error: "Invalid auth path." }, { status: 400 });
  }

  // Identity deletion must pass through Uredan's account coordinator, which
  // validates the session-bound intent and prepares durable product cleanup.
  // Decode aliases conservatively so an encoded provider path cannot bypass it.
  let normalizedPath = path;
  try {
    for (let depth = 0; normalizedPath.includes("%") && depth < 8; depth += 1) {
      normalizedPath = decodeURIComponent(normalizedPath);
    }
    if (
      normalizedPath.includes("%") ||
      normalizedPath.includes("\\") ||
      normalizedPath.split("/").some((segment) => segment === "." || segment === "..")
    ) {
      throw new Error("Invalid auth path.");
    }
  } catch {
    return Response.json({ error: "Invalid auth path." }, { status: 400 });
  }
  const segments = normalizedPath.toLowerCase().split("/").filter(Boolean);
  if (segments[0] === "delete-user" || (segments[0] === "admin" && segments[1] === "remove-user")) {
    return Response.json(
      { error: "Delete your account from Settings -> Account." },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  const originalUrl = new URL(request.url);
  const upstreamUrl = new URL(`${configuration.baseUrl.replace(/\/$/, "")}/${path}`);
  upstreamUrl.search = originalUrl.search;

  const upstream = await fetch(upstreamUrl, {
    method: request.method,
    headers: upstreamHeaders(request),
    body: request.method === "GET" || request.method === "HEAD" ? undefined : await request.text(),
    redirect: "manual"
  });

  return proxyResponse(upstream);
}

async function exchangeOAuthSession(request: Request): Promise<Response | undefined> {
  const applicationUrl = new URL(request.url);
  const verifier = applicationUrl.searchParams.get(NEON_AUTH_SESSION_VERIFIER_PARAM_NAME);
  if (!verifier) return undefined;

  if (!hasCookie(request.headers, NEON_AUTH_SESSION_CHALLENGE_COOKIE_NAME)) {
    console.warn("[auth] OAuth callback exchange skipped", { reason: "missing_challenge" });
    return undefined;
  }

  const upstream = await proxyAuthRequest(request, {
    params: { path: ["get-session"] }
  });
  if (!upstream.ok) {
    console.warn("[auth] OAuth callback exchange failed", { status: upstream.status });
    return undefined;
  }

  applicationUrl.searchParams.delete(NEON_AUTH_SESSION_VERIFIER_PARAM_NAME);
  const headers = new Headers({ location: applicationUrl.toString() });
  for (const cookie of setCookieHeaders(upstream.headers)) {
    headers.append("set-cookie", cookie);
  }

  return new Response(null, {
    status: 302,
    headers
  });
}

function signInReturnTo(request: Request): string {
  const applicationUrl = new URL(request.url);
  applicationUrl.searchParams.delete(NEON_AUTH_SESSION_VERIFIER_PARAM_NAME);
  return `${applicationUrl.pathname}${applicationUrl.search}`;
}

function toDate(value: unknown): Date | null {
  if (value instanceof Date) return value;
  if (typeof value !== "string" && typeof value !== "number") return null;

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function normalizeSession(value: unknown): AuthSession | null {
  if (typeof value !== "object" || value === null) return null;

  const response = value as {
    data?: unknown;
    user?: unknown;
    session?: unknown;
  };
  const payload =
    typeof response.data === "object" && response.data !== null
      ? (response.data as { user?: unknown; session?: unknown })
      : response;
  const user = payload.user as
    | {
        id?: unknown;
        email?: unknown;
        name?: unknown;
        image?: unknown;
        emailVerified?: unknown;
      }
    | undefined;
  const session = payload.session as
    { id?: unknown; expiresAt?: unknown; createdAt?: unknown } | undefined;

  if (
    typeof user?.id !== "string" ||
    typeof user.email !== "string" ||
    typeof session?.id !== "string"
  ) {
    return null;
  }

  return {
    user: {
      id: user.id,
      email: user.email,
      name: typeof user.name === "string" ? user.name : null,
      image: typeof user.image === "string" ? user.image : null,
      emailVerified: Boolean(user.emailVerified)
    },
    session: {
      id: session.id,
      expiresAt: toDate(session.expiresAt),
      ...(session.createdAt !== undefined ? { createdAt: toDate(session.createdAt) } : {})
    }
  };
}

async function fetchAuthEndpoint(
  path: string,
  requestHeaders: Headers,
  init?: RequestInit
): Promise<Response> {
  const configuration = readNeonAuthConfiguration();
  if (!configuration) {
    throw new AuthConfigurationError("Neon Auth is not configured.");
  }

  const headers = new Headers(init?.headers);
  headers.set("cookie", extractNeonCookies(requestHeaders));
  const origin = requestHeadersOrigin(requestHeaders);
  if (origin) headers.set("origin", origin);
  headers.set("x-neon-auth-middleware", "true");

  return fetch(`${configuration.baseUrl.replace(/\/$/, "")}/${path}`, {
    ...init,
    headers
  });
}

function createAuthHandlerMap(): AuthHandlerMap {
  const handler = (request: Request, context?: RouteContext) => proxyAuthRequest(request, context);

  return {
    GET: handler,
    POST: handler,
    PUT: handler,
    DELETE: handler,
    PATCH: handler
  };
}

export interface NeonAuthServer {
  handler(): AuthHandlerMap;
  getSession(requestHeaders?: Headers): Promise<AuthSession | null>;
  deleteUser(requestHeaders?: Headers): Promise<void>;
  middleware(options?: { loginUrl?: string }): (request: Request) => Promise<Response | undefined>;
}

let neonAuth: NeonAuthServer | undefined;

/**
 * A lazy, UI-free Neon Auth boundary. It intentionally avoids the official
 * package because that package currently installs a Radix-based UI bundle.
 */
export function getNeonAuth(): NeonAuthServer {
  if (neonAuth) return neonAuth;

  neonAuth = {
    handler: createAuthHandlerMap,

    async getSession(requestHeaders = new Headers()) {
      const response = await fetchAuthEndpoint("get-session", requestHeaders, {
        method: "GET"
      });
      if (response.status === 401) return null;
      if (!response.ok) {
        throw new Error(`Neon Auth session lookup failed (${response.status}).`);
      }

      return normalizeSession(await response.json());
    },

    async deleteUser(requestHeaders = new Headers()) {
      const deletion = await prepareCurrentAuthUserDeletion({ requestHeaders });
      await deletion.deleteCurrentUser();
    },

    middleware(options = {}) {
      return async (request: Request) => {
        const oauthResponse = await exchangeOAuthSession(request);
        if (oauthResponse) return oauthResponse;

        const session = await this.getSession(request.headers);
        if (session) return undefined;

        const loginUrl = new URL(options.loginUrl ?? "/sign-in", request.url);
        loginUrl.searchParams.set("returnTo", signInReturnTo(request));
        return Response.redirect(loginUrl);
      };
    }
  };

  return neonAuth;
}

export interface GetAuthSessionOptions {
  provider?: AuthSessionProvider;
  requestHeaders?: Headers;
  allowDevelopmentFallback?: boolean;
}

export async function getAuthSession(
  options: GetAuthSessionOptions = {}
): Promise<AuthSession | null> {
  if (options.provider) return options.provider.getSession();

  if (readNeonAuthConfiguration()) {
    return getNeonAuth().getSession(options.requestHeaders);
  }

  if (options.allowDevelopmentFallback !== false) {
    const developmentProvider = createDevelopmentAuthProvider();
    if (developmentProvider) return developmentProvider.getSession();
  }

  if (process.env.NODE_ENV === "production") {
    throw new AuthConfigurationError("Neon Auth must be configured in production.");
  }

  return null;
}

export async function requireAuthSession(
  options: GetAuthSessionOptions = {}
): Promise<AuthSession> {
  const session = await getAuthSession(options);
  if (!session) throw new AuthenticationRequiredError();
  return session;
}

export async function prepareCurrentAuthUserDeletion(
  options: { requestHeaders?: Headers; expectedSession?: AuthSession } = {}
): Promise<AuthUserDeletionProvider> {
  const requestHeaders = new Headers(options.requestHeaders);
  return prepareNeonAccountDeletion({
    expectedSession: options.expectedSession,
    async lookupSession() {
      const response = await fetchAuthEndpoint(
        "get-session?disableCookieCache=true",
        requestHeaders,
        {
          method: "GET",
          redirect: "manual",
          cache: "no-store",
          signal: AbortSignal.timeout(10_000)
        }
      );
      if (response.status === 401) return null;
      if (response.status !== 200) {
        throw new AccountDeletionUnavailableError();
      }
      return normalizeSession(await response.json());
    }
  });
}

export async function deleteCurrentAuthUser(
  options: {
    provider?: AuthUserDeletionProvider;
    requestHeaders?: Headers;
  } = {}
): Promise<void> {
  if (options.provider) {
    await options.provider.deleteCurrentUser();
    return;
  }

  await getNeonAuth().deleteUser(options.requestHeaders);
}

export type AuthReadiness = "ok" | "unavailable" | "unconfigured";

export interface CheckAuthReadinessOptions {
  timeoutMs?: number;
  fetchImplementation?: typeof fetch;
}

const AUTH_READINESS_TIMEOUT_MS = 2_000;

/**
 * A bounded, credential-free reachability probe for the managed Auth provider.
 *
 * It sends no cookies, carries no customer data, and returns only a coarse
 * status so a health response cannot disclose the provider host, its
 * configuration, or an upstream error. Any response the provider produces
 * proves the dependency is reachable; only a transport failure, a timeout, or
 * an upstream server error is treated as unavailable.
 */
export async function checkAuthReadiness(
  options: CheckAuthReadinessOptions = {}
): Promise<AuthReadiness> {
  let configuration: NeonAuthConfiguration | null;
  try {
    configuration = readNeonAuthConfiguration();
  } catch {
    return "unavailable";
  }
  if (!configuration) return "unconfigured";

  const request = options.fetchImplementation ?? fetch;
  try {
    const response = await request(`${configuration.baseUrl.replace(/\/$/, "")}/get-session`, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(options.timeoutMs ?? AUTH_READINESS_TIMEOUT_MS)
    });
    return response.status >= 500 ? "unavailable" : "ok";
  } catch {
    return "unavailable";
  }
}

export function resetNeonAuthForTests(): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("resetNeonAuthForTests can only be called in a test process.");
  }
  neonAuth = undefined;
}
