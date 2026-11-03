import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  handleProviderEvent: vi.fn()
}));

vi.mock("@/lib/slack-integration-service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/slack-integration-service")>();
  return {
    ...original,
    createSlackIntegrationService: () => ({ handleProviderEvent: routeMocks.handleProviderEvent })
  };
});
vi.mock("@/lib/rate-limit", () => ({
  enforceRateLimit: routeMocks.enforceRateLimit,
  rateLimitPolicies: { slackProviderIngress: { name: "slackProviderIngress" } }
}));
vi.mock("@/lib/route-telemetry", () => ({
  annotateRouteTelemetry: vi.fn(),
  withRouteTelemetry: (_options: unknown, handler: unknown) => handler
}));

import { SlackIntegrationServiceError } from "@/lib/slack-integration-service";

import { POST } from "./route";

const url = "https://app.uredan.example/api/integrations/slack/events";

describe("Slack events route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("passes the untouched raw body and headers to verification", async () => {
    routeMocks.handleProviderEvent.mockResolvedValue({ kind: "accepted" });
    const body = '{"type":"event_callback","event":{"type":"app_uninstalled"}}';
    const response = await POST(
      new Request(url, { method: "POST", body, headers: { "X-Slack-Signature": "v0=abc" } })
    );
    expect(response.status).toBe(204);
    const [input] = routeMocks.handleProviderEvent.mock.calls[0]!;
    expect(new TextDecoder().decode(input.rawBody)).toBe(body);
    expect(input.headers.get("x-slack-signature")).toBe("v0=abc");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("answers the URL verification challenge", async () => {
    routeMocks.handleProviderEvent.mockResolvedValue({ kind: "challenge", challenge: "abc123" });
    const response = await POST(new Request(url, { method: "POST", body: "{}" }));
    await expect(response.json()).resolves.toEqual({ challenge: "abc123" });
  });

  it("rejects an invalid signature and an oversized body", async () => {
    routeMocks.handleProviderEvent.mockRejectedValue(
      new SlackIntegrationServiceError("invalid_request", "The request was not valid.")
    );
    expect((await POST(new Request(url, { method: "POST", body: "{}" }))).status).toBe(400);
    const oversized = await POST(
      new Request(url, { method: "POST", body: "x".repeat(64 * 1024 + 1) })
    );
    expect(oversized.status).toBe(400);
    expect(routeMocks.handleProviderEvent).toHaveBeenCalledTimes(1);
  });
});
