import type * as DbModule from "@uredan/db";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cronMocks = vi.hoisted(() => ({
  purgeExpiredPreviews: vi.fn()
}));

vi.mock("@uredan/db", async (importOriginal) => {
  const original = await importOriginal<typeof DbModule>();
  return {
    ...original,
    createTaskImportRepository: () => ({
      purgeExpiredPreviews: cronMocks.purgeExpiredPreviews
    })
  };
});

import { GET } from "./route";

const previousCronSecret = process.env.CRON_SECRET;
const cronSecret = "test-import-purge-cron-secret-0001";
const routeUrl = "https://app.uredan.example/api/cron/purge-import-previews";

describe("expired import preview cron route", () => {
  beforeEach(() => {
    process.env.CRON_SECRET = cronSecret;
    cronMocks.purgeExpiredPreviews.mockResolvedValue({ purged: 0, hasMore: false });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("rejects missing and incorrect authorization without touching staging", async () => {
    for (const authorization of [undefined, cronSecret, "Bearer wrong-import-purge-secret"]) {
      const headers = authorization ? { authorization } : undefined;
      const response = await GET(new Request(routeUrl, { headers }));

      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toBe("no-store");
      await expect(response.json()).resolves.toEqual({ error: "Unauthorized." });
    }

    expect(cronMocks.purgeExpiredPreviews).not.toHaveBeenCalled();
  });

  it("runs a bounded purge and returns content-free repeat summaries", async () => {
    cronMocks.purgeExpiredPreviews
      .mockResolvedValueOnce({ purged: 2, hasMore: true })
      .mockResolvedValueOnce({ purged: 0, hasMore: false });
    const request = () =>
      new Request(routeUrl, {
        headers: { authorization: `Bearer ${cronSecret}` }
      });

    const first = await GET(request());
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("no-store");
    await expect(first.json()).resolves.toEqual({ purged: 2, hasMore: true });

    const repeat = await GET(request());
    expect(repeat.status).toBe(200);
    await expect(repeat.json()).resolves.toEqual({ purged: 0, hasMore: false });
    expect(cronMocks.purgeExpiredPreviews).toHaveBeenNthCalledWith(1, { limit: 100 });
    expect(cronMocks.purgeExpiredPreviews).toHaveBeenNthCalledWith(2, { limit: 100 });
  });

  it("keeps cleanup failures content-free", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    cronMocks.purgeExpiredPreviews.mockRejectedValue(
      new Error("private staged title and source identifier")
    );

    const response = await GET(
      new Request(routeUrl, {
        headers: { authorization: `Bearer ${cronSecret}` }
      })
    );

    expect(response.status).toBe(500);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      error: "Something went wrong. Please try again."
    });
    expect(log).toHaveBeenCalledWith(
      "route_request",
      expect.objectContaining({
        route: "/api/cron/purge-import-previews",
        job: "purge-import-previews",
        status: 500,
        outcome: "failed",
        errorCode: "internal_error"
      })
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain("private staged title");
    log.mockRestore();
  });
});

afterAll(() => {
  if (previousCronSecret === undefined) {
    delete process.env.CRON_SECRET;
  } else {
    process.env.CRON_SECRET = previousCronSecret;
  }
});
