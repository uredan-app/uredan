import type * as DbModule from "@uredan/db";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cronMocks = vi.hoisted(() => ({
  deleteExpiredOAuthTransactions: vi.fn()
}));

vi.mock("@uredan/db", async (importOriginal) => {
  const original = await importOriginal<typeof DbModule>();
  return {
    ...original,
    createGmailIntegrationConnectionRepository: () => ({
      deleteExpiredOAuthTransactions: cronMocks.deleteExpiredOAuthTransactions
    })
  };
});

import { GET } from "./route";

const previousCronSecret = process.env.CRON_SECRET;
const cronSecret = "test-gmail-oauth-purge-secret-0001";
const routeUrl = "https://app.uredan.example/api/cron/purge-gmail-oauth-transactions";

describe("expired Gmail OAuth transaction cron route", () => {
  beforeEach(() => {
    process.env.CRON_SECRET = cronSecret;
    cronMocks.deleteExpiredOAuthTransactions.mockResolvedValue(0);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("rejects missing and incorrect authorization without touching OAuth state", async () => {
    for (const authorization of [undefined, cronSecret, "Bearer wrong-gmail-oauth-secret"]) {
      const headers = authorization ? { authorization } : undefined;
      const response = await GET(new Request(routeUrl, { headers }));

      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toBe("no-store");
      await expect(response.json()).resolves.toEqual({ error: "Unauthorized." });
    }

    expect(cronMocks.deleteExpiredOAuthTransactions).not.toHaveBeenCalled();
  });

  it("deletes one bounded provider-scoped batch and returns a content-free count", async () => {
    cronMocks.deleteExpiredOAuthTransactions.mockResolvedValue(4);

    const before = Date.now();
    const response = await GET(
      new Request(routeUrl, {
        headers: { authorization: `Bearer ${cronSecret}` }
      })
    );
    const after = Date.now();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ purged: 4 });
    expect(cronMocks.deleteExpiredOAuthTransactions).toHaveBeenCalledOnce();
    const [now, limit] = cronMocks.deleteExpiredOAuthTransactions.mock.calls[0] as [Date, number];
    expect(limit).toBe(100);
    expect(now.getTime()).toBeGreaterThanOrEqual(before);
    expect(now.getTime()).toBeLessThanOrEqual(after);
  });

  it("keeps cleanup failures content-free", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    cronMocks.deleteExpiredOAuthTransactions.mockRejectedValue(
      new Error("private OAuth verifier and session material")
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
        route: "/api/cron/purge-gmail-oauth-transactions",
        job: "purge-gmail-oauth-transactions",
        status: 500,
        outcome: "failed",
        errorCode: "internal_error"
      })
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain("private OAuth verifier");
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
