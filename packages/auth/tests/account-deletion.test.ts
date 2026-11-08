import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AccountDeletionSessionError,
  AccountDeletionUnconfirmedError,
  AccountDeletionUnavailableError,
  prepareNeonAccountDeletion
} from "../src/account-deletion";
import { prepareCurrentAuthUserDeletion, resetNeonAuthForTests } from "../src/server";
import type { AuthSession } from "../src/types";

const now = new Date("2026-11-08T00:00:00Z").getTime();
const ownerId = "e1000000-0000-4000-8000-000000000001";
const authBase = "https://ep-fixture.neonauth.c-10.us-east-1.aws.neon.tech/neondb/auth";
const endpoint = {
  id: "ep-fixture",
  project_id: "project-fixture",
  branch_id: "br-preview-fixture",
  host: "ep-fixture.c-10.us-east-1.aws.neon.tech"
};
const auth = {
  auth_provider: "better_auth",
  branch_id: endpoint.branch_id,
  db_name: "neondb",
  base_url: authBase
};
const environment = {
  UREDAN_ACCOUNT_DELETION_NEON_PROJECT_ID: endpoint.project_id,
  UREDAN_ACCOUNT_DELETION_NEON_API_KEY: "private-project-scoped-key-1234567890",
  NEON_AUTH_BASE_URL: authBase,
  DATABASE_URL: `postgresql://user:secret@${endpoint.host.replace("ep-fixture.", "ep-fixture-pooler.")}/neondb`,
  DATABASE_URL_UNPOOLED: `postgresql://user:secret@${endpoint.host}/neondb`
};
function session(): AuthSession {
  return {
    user: {
      id: ownerId,
      email: "synthetic@example.test",
      name: null,
      image: null,
      emailVerified: true
    },
    session: {
      id: "fresh-session",
      createdAt: new Date(now - 60_000),
      expiresAt: new Date(now + 60_000)
    }
  };
}
function dependencies(overrides: { endpoint?: object; auth?: object; status?: number } = {}) {
  const fetchImplementation = vi.fn<typeof fetch>(async (url, init) => {
    if (init?.method === "DELETE") return new Response(null, { status: overrides.status ?? 204 });
    if (url.toString().endsWith("/endpoints/ep-fixture"))
      return Response.json({ endpoint: overrides.endpoint ?? endpoint });
    return Response.json(overrides.auth ?? auth);
  });
  return {
    environment,
    lookupSession: vi.fn(async () => session()),
    clock: () => now,
    fetchImplementation
  };
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resetNeonAuthForTests();
});

describe("bound Neon management account deletion", () => {
  it("binds the current deployment to its actual branch before deleting only the current owner", async () => {
    const options = dependencies();
    const prepared = await prepareNeonAccountDeletion(options);
    expect(options.fetchImplementation.mock.calls.map(([url]) => url)).toEqual([
      `https://console.neon.tech/api/v2/projects/project-fixture/endpoints/ep-fixture`,
      `https://console.neon.tech/api/v2/projects/project-fixture/branches/br-preview-fixture/auth`
    ]);
    await prepared.deleteCurrentUser();
    expect(options.lookupSession).toHaveBeenCalledTimes(2);
    expect(options.fetchImplementation.mock.calls[2]?.[0]).toBe(
      `https://console.neon.tech/api/v2/projects/project-fixture/branches/br-preview-fixture/auth/users/${ownerId}`
    );
    for (const [, init] of options.fetchImplementation.mock.calls) {
      expect(init).toMatchObject({
        redirect: "manual",
        cache: "no-store",
        signal: expect.any(AbortSignal)
      });
      expect(new Headers(init?.headers).get("authorization")).toBe(
        `Bearer ${environment.UREDAN_ACCOUNT_DELETION_NEON_API_KEY}`
      );
      expect(new Headers(init?.headers).get("cookie")).toBeNull();
    }
  });

  it.each([
    { DATABASE_URL: "postgresql://u:p@wrong.neon.tech/neondb" },
    { DATABASE_URL: "postgresql://u:p@ep-fixture.c-10.us-east-1.aws.neon.tech/%xx" },
    {
      DATABASE_URL:
        "postgresql://u:p@ep-fixture.c-10.us-east-1.aws.neon.tech/neondb?host=wrong.neon.tech"
    },
    { DATABASE_URL_UNPOOLED: environment.DATABASE_URL_UNPOOLED + "?options=endpoint%3Dep-other" },
    { UREDAN_ACCOUNT_DELETION_NEON_API_KEY: "" },
    { UREDAN_ACCOUNT_DELETION_NEON_PROJECT_ID: "" },
    { NEON_AUTH_BASE_URL: "https://attacker.test/neondb/auth" },
    { NEON_AUTH_BASE_URL: authBase + "?target=elsewhere" },
    { DATABASE_URL_UNPOOLED: "postgresql://u:p@wrong.neon.tech/neondb" },
    { DATABASE_URL_UNPOOLED: "postgresql://u:p@ep-fixture.c-10.us-east-1.aws.neon.tech/other" }
  ])("rejects missing configuration or database/Auth mismatch %j", async (changes) => {
    const options = dependencies();
    await expect(
      prepareNeonAccountDeletion({ ...options, environment: { ...environment, ...changes } })
    ).rejects.toThrow(AccountDeletionUnavailableError);
    expect(
      options.fetchImplementation.mock.calls.every(([, init]) => init?.method !== "DELETE")
    ).toBe(true);
  });

  it.each([
    { project_id: "production-project" },
    { id: "ep-other" },
    { branch_id: "../wrong" },
    { host: "wrong.neon.tech" }
  ])("rejects unbound endpoint metadata %j", async (changes) => {
    const options = dependencies({ endpoint: { ...endpoint, ...changes } });
    await expect(prepareNeonAccountDeletion(options)).rejects.toThrow(
      AccountDeletionUnavailableError
    );
    expect(options.fetchImplementation).toHaveBeenCalledOnce();
  });

  it.each([
    { base_url: authBase.replace("ep-fixture", "ep-other") },
    { branch_id: "br-other" },
    { db_name: "other" },
    { auth_provider: "stack" }
  ])("rejects foreign branch/Auth metadata %j", async (changes) => {
    await expect(
      prepareNeonAccountDeletion(dependencies({ auth: { ...auth, ...changes } }))
    ).rejects.toThrow(AccountDeletionUnavailableError);
  });

  it.each([null, undefined, new Date(now - 24 * 60 * 60 * 1000), new Date(now + 120_000)])(
    "requires provider-verified session freshness %s",
    async (createdAt) => {
      const options = dependencies();
      options.lookupSession.mockResolvedValue({
        ...session(),
        session: { ...session().session, createdAt }
      });
      await expect(prepareNeonAccountDeletion(options)).rejects.toThrow(
        AccountDeletionSessionError
      );
      expect(options.fetchImplementation).not.toHaveBeenCalled();
    }
  );

  it("rejects an expired session and a different already-validated owner/session", async () => {
    const options = dependencies();
    options.lookupSession.mockResolvedValueOnce({
      ...session(),
      session: { ...session().session, expiresAt: new Date(now) }
    });
    await expect(prepareNeonAccountDeletion(options)).rejects.toThrow(AccountDeletionSessionError);
    await expect(
      prepareNeonAccountDeletion({
        ...options,
        expectedSession: { ...session(), session: { ...session().session, id: "other" } }
      })
    ).rejects.toThrow(AccountDeletionSessionError);
  });

  it("revalidates identity immediately before mutation without deleting a replacement session", async () => {
    const options = dependencies();
    const prepared = await prepareNeonAccountDeletion(options);
    options.lookupSession.mockResolvedValue({
      ...session(),
      session: { ...session().session, id: "replacement" }
    });
    await expect(prepared.deleteCurrentUser()).rejects.toThrow(AccountDeletionSessionError);
    expect(options.fetchImplementation).toHaveBeenCalledTimes(2);
  });

  it.each([200, 302, 400, 401, 403, 404, 500, 503])(
    "requires the documented completed status; rejects %s without retry",
    async (status) => {
      const options = dependencies({ status });
      const prepared = await prepareNeonAccountDeletion(options);
      await expect(prepared.deleteCurrentUser()).rejects.toThrow(AccountDeletionUnavailableError);
      expect(options.fetchImplementation).toHaveBeenCalledTimes(3);
    }
  );

  it("does not expose or blindly retry an uncertain mutation", async () => {
    const options = dependencies();
    const prepared = await prepareNeonAccountDeletion(options);
    options.fetchImplementation.mockRejectedValueOnce(new Error("private provider response token"));
    await expect(prepared.deleteCurrentUser()).rejects.toThrow(AccountDeletionUnconfirmedError);
    expect(options.fetchImplementation).toHaveBeenCalledTimes(3);
  });

  it.each([
    new Response(null, { status: 302, headers: { location: "https://untrusted.test/private" } }),
    Response.json({ endpoint: [] }),
    Response.json({ endpoint: { ...endpoint, project_id: "foreign-project" } }),
    new Response("private provider response is not JSON", { status: 200 })
  ])("rejects untrusted or malformed control-plane readback before mutation", async (response) => {
    const options = dependencies();
    options.fetchImplementation.mockResolvedValueOnce(response);
    await expect(prepareNeonAccountDeletion(options)).rejects.toThrow(
      AccountDeletionUnavailableError
    );
    expect(options.fetchImplementation).toHaveBeenCalledOnce();
    expect(options.fetchImplementation.mock.calls[0]?.[1]?.redirect).toBe("manual");
  });

  it("maps provider-session transport failure to a bounded preflight error", async () => {
    const options = dependencies();
    options.lookupSession.mockRejectedValueOnce(
      new Error("private provider token and session details")
    );
    await expect(prepareNeonAccountDeletion(options)).rejects.toThrow(
      "Account deletion is temporarily unavailable"
    );
    expect(options.fetchImplementation).not.toHaveBeenCalled();
  });

  it("fetches uncached fresh provider sessions with only the current Neon cookie", async () => {
    for (const [key, value] of Object.entries(environment)) vi.stubEnv(key, value);
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "x".repeat(32));
    const options = dependencies();
    const upstream = vi.fn<typeof fetch>(async (url, init) => {
      if (url.toString().includes("get-session")) {
        expect(url.toString()).toBe(authBase + "/get-session?disableCookieCache=true");
        expect(new Headers(init?.headers).get("cookie")).toBe(
          "__Secure-neon-auth.session_token=fixture"
        );
        return Response.json(session());
      }
      return options.fetchImplementation(url, init);
    });
    vi.stubGlobal("fetch", upstream);
    vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      const prepared = await prepareCurrentAuthUserDeletion({
        requestHeaders: new Headers({
          cookie: "other=private; __Secure-neon-auth.session_token=fixture"
        }),
        expectedSession: session()
      });
      await prepared.deleteCurrentUser();
      expect(
        upstream.mock.calls.filter(([url]) => url.toString().includes("get-session"))
      ).toHaveLength(2);
    } finally {
      vi.restoreAllMocks();
    }
  });
});
