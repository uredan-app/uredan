import type * as DbModule from "@uredan/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const healthMocks = vi.hoisted(() => ({
  checkDatabaseHealth: vi.fn()
}));

vi.mock("@uredan/db", async (importOriginal) => {
  const original = await importOriginal<typeof DbModule>();
  return {
    ...original,
    checkDatabaseHealth: healthMocks.checkDatabaseHealth
  };
});

import { GET } from "./route";

const routeUrl = "https://app.uredan.example/api/health";

function request(headers: Record<string, string> = {}): Request {
  return new Request(routeUrl, { headers });
}

describe("database health route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    healthMocks.checkDatabaseHealth.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reports a healthy migrated database without exposing details", async () => {
    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ status: "ok" });
    expect(healthMocks.checkDatabaseHealth).toHaveBeenCalledOnce();
  });

  it("fails closed without returning the database error", async () => {
    healthMocks.checkDatabaseHealth.mockRejectedValue(
      new Error("postgresql://secret-host/internal")
    );

    const response = await GET(request());

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ status: "unavailable" });
  });

  it("correlates the release smoke check without recording the database error", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    healthMocks.checkDatabaseHealth.mockRejectedValue(
      new Error("postgresql://secret-host/internal")
    );

    const response = await GET(request({ "x-request-id": "iad1::health-1" }));

    expect(response.headers.get("x-request-id")).toBe("iad1::health-1");
    expect(error).toHaveBeenCalledWith(
      "route_request",
      expect.objectContaining({
        route: "/api/health",
        requestId: "iad1::health-1",
        status: 503,
        outcome: "unavailable",
        database: "unavailable",
        healthy: false
      })
    );
    expect(JSON.stringify(error.mock.calls)).not.toContain("secret-host");
  });
});
