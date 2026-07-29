import type * as DbModule from "@uredan/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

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

describe("database health route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    healthMocks.checkDatabaseHealth.mockResolvedValue(undefined);
  });

  it("reports a healthy migrated database without exposing details", async () => {
    const response = await GET();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ status: "ok" });
    expect(healthMocks.checkDatabaseHealth).toHaveBeenCalledOnce();
  });

  it("fails closed without returning the database error", async () => {
    healthMocks.checkDatabaseHealth.mockRejectedValue(
      new Error("postgresql://secret-host/internal")
    );

    const response = await GET();

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ status: "unavailable" });
  });
});
