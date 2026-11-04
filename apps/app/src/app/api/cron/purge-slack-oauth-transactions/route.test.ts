import type * as DbModule from "@uredan/db";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cronMocks = vi.hoisted(() => ({
  purgeExpiredOAuthTransactions: vi.fn()
}));

vi.mock("@uredan/db", async (importOriginal) => {
  const original = await importOriginal<typeof DbModule>();
  return {
    ...original,
    createSlackIntegrationRepository: () => ({
      purgeExpiredOAuthTransactions: cronMocks.purgeExpiredOAuthTransactions
    })
  };
});

import { GET } from "./route";

const previousCronSecret = process.env.CRON_SECRET;
const cronSecret = "test-slack-oauth-purge-secret-0001";
const routeUrl = "https://app.uredan.example/api/cron/purge-slack-oauth-transactions";

describe("expired Slack OAuth transaction cron route", () => {
  beforeEach(() => {
    process.env.CRON_SECRET = cronSecret;
    cronMocks.purgeExpiredOAuthTransactions.mockResolvedValue(0);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("rejects missing and incorrect authorization without touching OAuth state", async () => {
    for (const authorization of [undefined, cronSecret, "Bearer wrong-slack-oauth-secret"]) {
      const headers = authorization ? { authorization } : undefined;
      const response = await GET(new Request(routeUrl, { headers }));

      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toBe("no-store");
      await expect(response.json()).resolves.toEqual({ error: "Unauthorized." });
    }

    expect(cronMocks.purgeExpiredOAuthTransactions).not.toHaveBeenCalled();
  });

  it("deletes one bounded provider-scoped batch and returns a content-free count", async () => {
    cronMocks.purgeExpiredOAuthTransactions.mockResolvedValue(4);
    const log = vi.spyOn(console, "info").mockImplementation(() => undefined);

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
    expect(cronMocks.purgeExpiredOAuthTransactions).toHaveBeenCalledOnce();
    const [now, limit] = cronMocks.purgeExpiredOAuthTransactions.mock.calls[0] as [Date, number];
    expect(limit).toBe(100);
    expect(now.getTime()).toBeGreaterThanOrEqual(before);
    expect(now.getTime()).toBeLessThanOrEqual(after);
    expect(log).toHaveBeenCalledWith(
      "route_request",
      expect.objectContaining({
        route: "/api/cron/purge-slack-oauth-transactions",
        job: "purge-slack-oauth-transactions",
        provider: "slack",
        expiredOAuthTransactions: 4,
        ownerHash: null
      })
    );
    log.mockRestore();
  });

  it("keeps cleanup failures content-free", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    cronMocks.purgeExpiredOAuthTransactions.mockRejectedValue(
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
        route: "/api/cron/purge-slack-oauth-transactions",
        job: "purge-slack-oauth-transactions",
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
