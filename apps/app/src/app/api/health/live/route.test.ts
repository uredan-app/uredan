import { describe, expect, it, vi } from "vitest";

import { GET } from "./route";

const routeUrl = "https://app.uredan.example/api/health/live";

describe("liveness route", () => {
  it("answers without reading any dependency", async () => {
    const database = vi.spyOn(process, "env", "get");
    const response = await GET(new Request(routeUrl));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-request-id")).toMatch(/.+/);
    await expect(response.json()).resolves.toEqual({ status: "ok" });

    database.mockRestore();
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
