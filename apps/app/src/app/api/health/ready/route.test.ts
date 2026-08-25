import type * as AuthModule from "@uredan/auth/server";
import type * as DbModule from "@uredan/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const readinessMocks = vi.hoisted(() => ({
  checkAuthReadiness: vi.fn(),
  checkDatabaseHealth: vi.fn(),
  isMockAuthMode: vi.fn()
}));

vi.mock("@uredan/db", async (importOriginal) => {
  const original = await importOriginal<typeof DbModule>();
  return { ...original, checkDatabaseHealth: readinessMocks.checkDatabaseHealth };
});

vi.mock("@uredan/auth/server", async (importOriginal) => {
  const original = await importOriginal<typeof AuthModule>();
  return { ...original, checkAuthReadiness: readinessMocks.checkAuthReadiness };
});

vi.mock("@/lib/runtime", () => ({ isMockAuthMode: readinessMocks.isMockAuthMode }));

import { resetReadinessCacheForTests } from "@/lib/health-readiness";

import { GET } from "./route";

const routeUrl = "https://app.uredan.example/api/health/ready";

beforeEach(() => {
  vi.clearAllMocks();
  resetReadinessCacheForTests();
  readinessMocks.checkDatabaseHealth.mockResolvedValue(undefined);
  readinessMocks.checkAuthReadiness.mockResolvedValue("ok");
  readinessMocks.isMockAuthMode.mockReturnValue(false);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("readiness route", () => {
  it("reports every dependency as usable", async () => {
    const response = await GET(new Request(routeUrl));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      status: "ok",
      checks: { database: "ok", auth: "ok" }
    });
  });

  it("fails closed with a coarse status when the database is unusable", async () => {
    readinessMocks.checkDatabaseHealth.mockRejectedValue(
      new Error("postgresql://user:password@secret-host/uredan")
    );

    const response = await GET(new Request(routeUrl));
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body).toEqual({
      status: "unavailable",
      checks: { database: "unavailable", auth: "ok" }
    });
    expect(JSON.stringify(body)).not.toContain("postgresql");
    expect(JSON.stringify(body)).not.toContain("secret-host");
  });

  it("distinguishes an auth outage from a database outage", async () => {
    readinessMocks.checkAuthReadiness.mockResolvedValue("unavailable");

    const response = await GET(new Request(routeUrl));

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      status: "unavailable",
      checks: { database: "ok", auth: "unavailable" }
    });
  });

  it("skips the auth probe in mock mode without reporting a failure", async () => {
    readinessMocks.isMockAuthMode.mockReturnValue(true);

    const response = await GET(new Request(routeUrl));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      status: "ok",
      checks: { database: "ok", auth: "skipped" }
    });
    expect(readinessMocks.checkAuthReadiness).not.toHaveBeenCalled();
  });

  it("treats a configured but unreported provider as skipped", async () => {
    readinessMocks.checkAuthReadiness.mockResolvedValue("unconfigured");

    const response = await GET(new Request(routeUrl));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      status: "ok",
      checks: { database: "ok", auth: "skipped" }
    });
  });

  it("shares one result so an unauthenticated probe cannot fan out", async () => {
    await GET(new Request(routeUrl));
    await GET(new Request(routeUrl));

    expect(readinessMocks.checkDatabaseHealth).toHaveBeenCalledOnce();
    expect(readinessMocks.checkAuthReadiness).toHaveBeenCalledOnce();
  });

  it("records a content-free dependency record", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    readinessMocks.checkAuthReadiness.mockResolvedValue("unavailable");

    await GET(new Request(routeUrl, { headers: { "x-request-id": "iad1::ready-1" } }));

    expect(error).toHaveBeenCalledWith(
      "route_request",
      expect.objectContaining({
        route: "/api/health/ready",
        requestId: "iad1::ready-1",
        status: 503,
        outcome: "unavailable",
        errorCode: "dependency_unavailable",
        database: "ok",
        auth: "unavailable",
        healthy: false
      })
    );
  });
});
