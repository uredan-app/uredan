import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { UnsafeRequestError } from "./http";
import {
  annotateRouteTelemetry,
  annotateRouteTelemetryOwner,
  REQUEST_ID_HEADER,
  withRouteTelemetry
} from "./route-telemetry";

const SECRET = "telemetry-secret-value-with-enough-entropy";
const previousSecret = process.env.RATE_LIMIT_SECRET;

let error: ReturnType<typeof vi.spyOn>;
let warn: ReturnType<typeof vi.spyOn>;
let info: ReturnType<typeof vi.spyOn>;

function records(): Record<string, unknown>[] {
  return [...error.mock.calls, ...warn.mock.calls, ...info.mock.calls].map(
    (call) => call[1] as Record<string, unknown>
  );
}

beforeEach(() => {
  process.env.RATE_LIMIT_SECRET = SECRET;
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  info = vi.spyOn(console, "info").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  if (previousSecret === undefined) delete process.env.RATE_LIMIT_SECRET;
  else process.env.RATE_LIMIT_SECRET = previousSecret;
});

function request(headers: Record<string, string> = {}): Request {
  return new Request("https://app.uredan.example/api/health/ready", { headers });
}

describe("withRouteTelemetry", () => {
  it("records one correlated record and echoes the request ID", async () => {
    const handler = withRouteTelemetry({ route: "/api/health/ready" }, async () =>
      Response.json({ status: "ok" })
    );

    const response = await handler(request({ "x-request-id": "iad1::abc-1" }));

    expect(response.status).toBe(200);
    expect(response.headers.get(REQUEST_ID_HEADER)).toBe("iad1::abc-1");
    expect(records()).toEqual([
      expect.objectContaining({
        event: "route_request",
        requestId: "iad1::abc-1",
        route: "/api/health/ready",
        method: "GET",
        status: 200,
        outcome: "succeeded",
        errorCode: null
      })
    ]);
  });

  it("maps a thrown error to its stable code without logging twice", async () => {
    const handler = withRouteTelemetry({ route: "/api/health/ready" }, async () => {
      throw new UnsafeRequestError();
    });

    const response = await handler(request({ "x-request-id": "iad1::abc-2" }));

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      error: "This request did not come from the Uredan app."
    });
    expect(records()).toEqual([
      expect.objectContaining({ status: 403, outcome: "rejected", errorCode: "unsafe_request" })
    ]);
  });

  it("never records the message of an unexpected failure", async () => {
    const handler = withRouteTelemetry({ route: "/api/health/ready" }, async () => {
      throw new Error("postgresql://user:password@db.example/uredan for Ana's task");
    });

    const response = await handler(request());

    expect(response.status).toBe(500);
    expect(JSON.stringify(records())).not.toContain("postgresql");
    expect(JSON.stringify(records())).not.toContain("Ana");
    expect(records()).toEqual([
      expect.objectContaining({ status: 500, outcome: "failed", errorCode: "internal_error" })
    ]);
  });

  it("adds annotated dependency status and the scheduled job name", async () => {
    const handler = withRouteTelemetry(
      { route: "/api/cron/deliver-reminders", job: "deliver-reminders", noStore: true },
      async () => {
        annotateRouteTelemetry({ database: "ok", healthy: true });
        annotateRouteTelemetryOwner("0198c2f4-0000-7000-8000-1c2d3e4f5a6b");
        return Response.json({ delivered: 0 });
      }
    );

    const response = await handler(request());

    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(records()[0]).toMatchObject({
      job: "deliver-reminders",
      database: "ok",
      healthy: true,
      ownerHash: expect.stringMatching(/^[0-9a-f]{16}$/)
    });
  });

  it("drops an annotation the privacy allowlist does not accept", async () => {
    const handler = withRouteTelemetry({ route: "/api/cron/deliver-reminders" }, async () => {
      annotateRouteTelemetry({
        reason: "Ana's dentist appointment"
      } as unknown as Parameters<typeof annotateRouteTelemetry>[0]);
      return Response.json({ delivered: 0 });
    });

    await handler(request());

    expect(JSON.stringify(records())).not.toContain("dentist");
    expect(records()[0]).toMatchObject({ redactedFieldCount: 1 });
  });

  it("stays quiet on success for a high-frequency probe but records its failures", async () => {
    let status = 200;
    const handler = withRouteTelemetry(
      { route: "/api/health/live", quietSuccess: true },
      async () => Response.json({ status: "ok" }, { status })
    );

    const healthy = await handler(request());
    expect(healthy.headers.get(REQUEST_ID_HEADER)).toMatch(/.+/);
    expect(records()).toEqual([]);

    status = 503;
    await handler(request());
    expect(records()).toEqual([expect.objectContaining({ status: 503, outcome: "unavailable" })]);
  });

  it("keeps concurrent requests from sharing annotations", async () => {
    const handler = withRouteTelemetry({ route: "/api/health/ready" }, async (probe: Request) => {
      const database = probe.headers.get("x-probe") === "a" ? "ok" : "unavailable";
      await new Promise((resolve) => setTimeout(resolve, database === "ok" ? 20 : 1));
      annotateRouteTelemetry({ database });
      return Response.json({ status: "ok" });
    });

    await Promise.all([
      handler(request({ "x-probe": "a", "x-request-id": "probe-a" })),
      handler(request({ "x-probe": "b", "x-request-id": "probe-b" }))
    ]);

    const byRequest = new Map(records().map((record) => [record.requestId, record.database]));
    expect(byRequest.get("probe-a")).toBe("ok");
    expect(byRequest.get("probe-b")).toBe("unavailable");
  });
});
