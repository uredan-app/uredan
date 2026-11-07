import { afterEach, describe, expect, it, vi } from "vitest";

const dependencies = vi.hoisted(() => ({
  getDb: vi.fn(() => {
    throw new Error("Liveness must not open a database connection.");
  }),
  getAuthSession: vi.fn(() => {
    throw new Error("Liveness must not query authentication.");
  })
}));

vi.mock("@uredan/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/db")>()),
  getDb: dependencies.getDb
}));
vi.mock("@uredan/auth/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/auth/server")>()),
  getAuthSession: dependencies.getAuthSession
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

import { GET } from "./route";

const routeUrl = "https://app.uredan.example/api/health/live";

describe("liveness route", () => {
  it("answers without reading any dependency", async () => {
    const response = await GET(new Request(routeUrl));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-request-id")).toMatch(/.+/);
    await expect(response.json()).resolves.toEqual({ status: "ok" });

    expect(dependencies.getDb).not.toHaveBeenCalled();
    expect(dependencies.getAuthSession).not.toHaveBeenCalled();
  });

  it("stays quiet on success so a frequent probe cannot flood the log", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);

    await GET(new Request(routeUrl));

    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();

    vi.restoreAllMocks();
  });

  it("propagates the caller's correlation ID", async () => {
    const response = await GET(
      new Request(routeUrl, { headers: { "x-request-id": "iad1::live-1" } })
    );

    expect(response.headers.get("x-request-id")).toBe("iad1::live-1");
  });
});
