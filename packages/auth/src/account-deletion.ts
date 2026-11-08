import type { AuthSession, AuthUserDeletionProvider } from "./types";

const API_ORIGIN = "https://console.neon.tech/api/v2";
const ID_PATTERN = /^[a-z0-9-]{1,60}$/;
const OWNER_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export const ACCOUNT_DELETION_FRESH_AGE_MS = 24 * 60 * 60 * 1000;

export class AccountDeletionUnavailableError extends Error {
  constructor() {
    super("Account deletion is temporarily unavailable. Try again or contact Uredan support.");
    this.name = "AccountDeletionUnavailableError";
  }
}

export class AccountDeletionUnconfirmedError extends AccountDeletionUnavailableError {
  constructor() {
    super();
    this.message =
      "Account deletion could not be confirmed. Reconnect and check your account before trying again.";
    this.name = "AccountDeletionUnconfirmedError";
  }
}

export class AccountDeletionSessionError extends Error {
  constructor() {
    super("Sign out and sign in with Google again before deleting your account.");
    this.name = "AccountDeletionSessionError";
  }
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AccountDeletionUnavailableError();
  }
  return value as Record<string, unknown>;
}

function freshSession(session: AuthSession | null, now: number): AuthSession {
  const createdAt = session?.session.createdAt?.getTime();
  const expiresAt = session?.session.expiresAt?.getTime();
  if (
    !session ||
    !OWNER_PATTERN.test(session.user.id) ||
    !createdAt ||
    !expiresAt ||
    createdAt > now + 60_000 ||
    now - createdAt >= ACCOUNT_DELETION_FRESH_AGE_MS ||
    expiresAt <= now
  ) {
    throw new AccountDeletionSessionError();
  }
  return session;
}

/** Only the canonical account coordinator receives this prepared capability. */
export async function prepareNeonAccountDeletion(options: {
  expectedSession?: Pick<AuthSession, "user" | "session">;
  lookupSession: () => Promise<AuthSession | null>;
  environment?: NodeJS.ProcessEnv;
  fetchImplementation?: typeof fetch;
  clock?: () => number;
}): Promise<AuthUserDeletionProvider> {
  const environment = options.environment ?? process.env;
  const clock = options.clock ?? Date.now;
  async function currentSession(): Promise<AuthSession> {
    let result: AuthSession | null;
    try {
      result = await options.lookupSession();
    } catch {
      throw new AccountDeletionUnavailableError();
    }
    return freshSession(result, clock());
  }
  const session = await currentSession();
  const expected = options.expectedSession;
  if (
    expected &&
    (session.user.id !== expected.user.id || session.session.id !== expected.session.id)
  ) {
    throw new AccountDeletionSessionError();
  }

  const projectId = environment.UREDAN_ACCOUNT_DELETION_NEON_PROJECT_ID?.trim();
  const apiKey = environment.UREDAN_ACCOUNT_DELETION_NEON_API_KEY?.trim();
  let authUrl: URL;
  let databaseUrl: URL;
  let unpooledUrl: URL | undefined;
  let databaseName: string;
  try {
    authUrl = new URL(environment.NEON_AUTH_BASE_URL ?? "");
    databaseUrl = new URL(environment.DATABASE_URL ?? "");
    unpooledUrl = environment.DATABASE_URL_UNPOOLED
      ? new URL(environment.DATABASE_URL_UNPOOLED)
      : undefined;
    databaseName = decodeURIComponent(databaseUrl.pathname.slice(1));
    if (unpooledUrl && decodeURIComponent(unpooledUrl.pathname.slice(1)) !== databaseName) {
      throw new AccountDeletionUnavailableError();
    }
  } catch {
    throw new AccountDeletionUnavailableError();
  }
  const endpointId = authUrl.hostname.split(".")[0]!;
  const databaseHost = databaseUrl.hostname.replace(/^([^.]*)-pooler\./, "$1.");
  const routingParameters = new Set([
    "database",
    "dbname",
    "host",
    "hostaddr",
    "password",
    "port",
    "service",
    "servicefile",
    "user",
    "options"
  ]);
  if (
    [databaseUrl, ...(unpooledUrl ? [unpooledUrl] : [])].some(
      (url) =>
        !/^postgres(?:ql)?:$/.test(url.protocol) ||
        (url.port && url.port !== "5432") ||
        url.hostname.replace(/^([^.]*)-pooler\./, "$1.") !== databaseHost ||
        [...url.searchParams.keys()].some((key) => routingParameters.has(key.toLowerCase()))
    )
  )
    throw new AccountDeletionUnavailableError();
  if (
    !projectId ||
    !ID_PATTERN.test(projectId) ||
    !apiKey ||
    apiKey.length < 32 ||
    /\s/.test(apiKey) ||
    authUrl.protocol !== "https:" ||
    authUrl.username ||
    authUrl.password ||
    authUrl.port ||
    authUrl.search ||
    authUrl.hash ||
    !/^ep-[a-z0-9-]+\.neonauth\.[a-z0-9.-]+\.neon\.tech$/.test(authUrl.hostname) ||
    !ID_PATTERN.test(endpointId) ||
    !/^postgres(?:ql)?:$/.test(databaseUrl.protocol) ||
    authUrl.pathname.replace(/\/$/, "") !== `/${encodeURIComponent(databaseName)}/auth`
  ) {
    throw new AccountDeletionUnavailableError();
  }
  const authBaseUrl = authUrl.toString().replace(/\/$/, "");
  const fetchImplementation = options.fetchImplementation ?? fetch;
  async function managementRequest(path: string, method: "GET" | "DELETE"): Promise<Response> {
    try {
      return await fetchImplementation(`${API_ORIGIN}${path}`, {
        method,
        headers: { authorization: `Bearer ${apiKey}`, accept: "application/json" },
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(10_000)
      });
    } catch {
      // Never retain the provider exception, body, owner, URL or credential.
      throw method === "DELETE"
        ? new AccountDeletionUnconfirmedError()
        : new AccountDeletionUnavailableError();
    }
  }
  async function managementRecord(path: string): Promise<Record<string, unknown>> {
    const response = await managementRequest(path, "GET");
    if (response.status !== 200) throw new AccountDeletionUnavailableError();
    try {
      return record(await response.json());
    } catch {
      throw new AccountDeletionUnavailableError();
    }
  }

  const endpoint = record(
    (await managementRecord(`/projects/${projectId}/endpoints/${endpointId}`)).endpoint
  );
  const branchId = endpoint.branch_id;
  if (
    endpoint.id !== endpointId ||
    endpoint.project_id !== projectId ||
    endpoint.host !== databaseHost ||
    typeof branchId !== "string" ||
    !ID_PATTERN.test(branchId) ||
    !branchId.startsWith("br-")
  ) {
    throw new AccountDeletionUnavailableError();
  }
  const branchPath = `/projects/${projectId}/branches/${branchId}/auth`;
  const auth = await managementRecord(branchPath);
  if (
    auth.auth_provider !== "better_auth" ||
    auth.branch_id !== branchId ||
    auth.db_name !== databaseName ||
    auth.base_url !== authBaseUrl
  ) {
    throw new AccountDeletionUnavailableError();
  }

  return {
    async deleteCurrentUser() {
      const current = await currentSession();
      if (current.user.id !== session.user.id || current.session.id !== session.session.id) {
        throw new AccountDeletionSessionError();
      }
      const response = await managementRequest(`${branchPath}/users/${session.user.id}`, "DELETE");
      if (response.status !== 204) {
        if ([400, 401, 403, 404, 409, 422, 423, 429].includes(response.status)) {
          throw new AccountDeletionUnavailableError();
        }
        throw new AccountDeletionUnconfirmedError();
      }
    }
  };
}
