import { SlackCredentialV1 } from "@uredan/application";
import { describe, expect, it, vi } from "vitest";

import { createSlackProviderTransport, SlackProviderTransportError } from "./slack-provider";

function transport(response: () => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => response());
  return {
    fetchMock,
    slack: createSlackProviderTransport({
      clientId: "1234567890.0987654321",
      clientSecret: "slackClientSecretValue0001",
      redirectUri: "https://app.uredan.example/api/integrations/slack/callback",
      fetch: fetchMock as unknown as typeof fetch
    })
  };
}

describe("Slack provider transport", () => {
  it("exchanges an install code at the exact allowlisted method", async () => {
    const { slack, fetchMock } = transport(() => Response.json({ ok: true }));
    await expect(slack.exchangeInstallCode("code-1234")).resolves.toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://slack.com/api/oauth.v2.access");
    expect(init?.method).toBe("POST");
    expect(init?.redirect).toBe("error");
    const body = new URLSearchParams(String(init?.body));
    expect(body.get("code")).toBe("code-1234");
    expect(body.get("redirect_uri")).toBe(
      "https://app.uredan.example/api/integrations/slack/callback"
    );
  });

  it("sends a credential only as a bearer header", async () => {
    const { slack, fetchMock } = transport(() => Response.json({ ok: true, revoked: true }));
    await slack.revoke(new SlackCredentialV1("xoxb-1111111111-SECRETtoken"));
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://slack.com/api/auth.revoke");
    expect((init!.headers as Record<string, string>).Authorization).toBe(
      "Bearer xoxb-1111111111-SECRETtoken"
    );
    expect(String(init?.body)).not.toContain("SECRET");
  });

  it("maps rate limiting, outages, and oversized or invalid bodies to static errors", async () => {
    for (const [response, code] of [
      [() => new Response("", { status: 429 }), "rate_limited"],
      [() => new Response("", { status: 502 }), "unavailable"],
      [() => new Response("x".repeat(64 * 1024 + 1)), "invalid_response"],
      [() => new Response("not json"), "invalid_response"]
    ] as const) {
      const { slack } = transport(response);
      await expect(slack.exchangeInstallCode("code-1234")).rejects.toMatchObject({ code });
    }
    const { slack } = transport(() => {
      throw new TypeError("network");
    });
    await expect(slack.exchangeIdentityCode("code-1234")).rejects.toBeInstanceOf(
      SlackProviderTransportError
    );
  });
});
