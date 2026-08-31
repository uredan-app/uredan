import type * as DbModule from "@uredan/db";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cronMocks = vi.hoisted(() => ({
  purgeExpiredCommandsGlobally: vi.fn()
}));

vi.mock("@uredan/db", async (importOriginal) => {
  const original = await importOriginal<typeof DbModule>();
  return {
    ...original,
    createExternalDraftRepository: () => ({
      purgeExpiredCommandsGlobally: cronMocks.purgeExpiredCommandsGlobally
    })
  };
});

import { GET } from "./route";

const previousCronSecret = process.env.CRON_SECRET;
const cronSecret = "test-external-draft-purge-secret-0001";
const routeUrl = "https://app.uredan.example/api/cron/purge-external-draft-commands";

describe("expired external-draft command cron route", () => {
  beforeEach(() => {
    process.env.CRON_SECRET = cronSecret;
    cronMocks.purgeExpiredCommandsGlobally.mockResolvedValue({
      purged: 0,
      settledUncertain: 0
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("rejects missing and incorrect authorization without touching encrypted commands", async () => {
    for (const authorization of [undefined, cronSecret, "Bearer wrong-draft-purge-secret"]) {
      const headers = authorization ? { authorization } : undefined;
      const response = await GET(new Request(routeUrl, { headers }));

      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toBe("no-store");
      await expect(response.json()).resolves.toEqual({ error: "Unauthorized." });
    }

    expect(cronMocks.purgeExpiredCommandsGlobally).not.toHaveBeenCalled();
  });

  it("drains bounded batches and returns only content-free aggregate state", async () => {
    cronMocks.purgeExpiredCommandsGlobally
      .mockResolvedValueOnce({ purged: 100, settledUncertain: 2 })
      .mockResolvedValueOnce({ purged: 3, settledUncertain: 1 });

    const before = Date.now();
    const response = await GET(
      new Request(routeUrl, {
        headers: { authorization: `Bearer ${cronSecret}` }
      })
    );
    const after = Date.now();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      purged: 103,
      settledUncertain: 3,
      batches: 2,
      stopReason: "drained"
    });
    expect(cronMocks.purgeExpiredCommandsGlobally).toHaveBeenCalledTimes(2);
    const inputs = cronMocks.purgeExpiredCommandsGlobally.mock.calls.map(
      ([input]) => input as { now: Date; limit: number }
    );
    expect(inputs.map(({ limit }) => limit)).toEqual([100, 100]);
    expect(inputs[0]?.now).toBeInstanceOf(Date);
    expect(inputs[0]?.now.getTime()).toBeGreaterThanOrEqual(before);
    expect(inputs[0]?.now.getTime()).toBeLessThanOrEqual(after);
    expect(inputs[1]?.now).toEqual(inputs[0]?.now);
  });

  it("stops after the strict 5,000-row invocation cap", async () => {
    cronMocks.purgeExpiredCommandsGlobally.mockResolvedValue({
      purged: 100,
      settledUncertain: 4
    });

    const response = await GET(
      new Request(routeUrl, {
        headers: { authorization: `Bearer ${cronSecret}` }
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      purged: 5_000,
      settledUncertain: 200,
      batches: 50,
      stopReason: "row_limit"
    });
    expect(cronMocks.purgeExpiredCommandsGlobally).toHaveBeenCalledTimes(50);
    expect(
      cronMocks.purgeExpiredCommandsGlobally.mock.calls.every(
        ([input]) => (input as { limit: number }).limit === 100
      )
    ).toBe(true);
  });

  it("stops starting new batches after the strict 45-second work budget", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-31T12:00:00.000Z"));
    cronMocks.purgeExpiredCommandsGlobally.mockImplementation(async () => {
      vi.setSystemTime(new Date("2026-08-31T12:00:45.000Z"));
      return { purged: 100, settledUncertain: 1 };
    });

    const response = await GET(
      new Request(routeUrl, {
        headers: { authorization: `Bearer ${cronSecret}` }
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      purged: 100,
      settledUncertain: 1,
      batches: 1,
      stopReason: "time_limit"
    });
    expect(cronMocks.purgeExpiredCommandsGlobally).toHaveBeenCalledOnce();
  });

  it("keeps cleanup failures content-free", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    cronMocks.purgeExpiredCommandsGlobally.mockRejectedValue(
      new Error("private recipient and reviewed draft body")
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
        route: "/api/cron/purge-external-draft-commands",
        job: "purge-external-draft-commands",
        status: 500,
        outcome: "failed",
        errorCode: "internal_error"
      })
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain("private recipient");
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
