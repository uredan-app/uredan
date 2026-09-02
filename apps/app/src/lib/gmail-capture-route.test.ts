import { describe, expect, it, vi } from "vitest";

import { GmailCaptureServiceError, type GmailCaptureService } from "./gmail-capture-service";
import { handleGmailCaptureRequest } from "./gmail-capture-route";

const url = "https://app.uredan.example/api/integrations/gmail/add-on/capture";
const result = {
  taskId: "33333333-3333-4333-8333-333333333333",
  linkId: "44444444-4444-4444-8444-444444444444",
  result: "created" as const,
  destination: { kind: "braindump" as const }
};

function service(
  capture: GmailCaptureService["capture"] = vi.fn(async () => result)
): GmailCaptureService {
  return { capture };
}

function request(body: string, headers: Record<string, string> = {}): Request {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
    body
  });
}

describe("Gmail capture provider route", () => {
  it("returns a no-store created receipt and forwards only bearer/body", async () => {
    const capture = vi.fn(async () => result);
    const body = JSON.stringify({ version: 1 });
    const response = await handleGmailCaptureRequest(
      request(body, { authorization: "Bearer signed-token" }),
      service(capture)
    );
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual(result);
    expect(capture).toHaveBeenCalledWith({
      authorizationHeader: "Bearer signed-token",
      body: { version: 1 }
    });
  });

  it("returns 200 for an idempotent already-added receipt", async () => {
    const response = await handleGmailCaptureRequest(
      request("{}"),
      service(vi.fn(async () => ({ ...result, result: "already_added" as const })))
    );
    expect(response.status).toBe(200);
  });

  it.each([
    request("{}", { "content-type": "text/plain" }),
    request("{"),
    request(JSON.stringify({ value: "x".repeat(17_000) }))
  ])("rejects malformed content without calling the service", async (input) => {
    const capture = vi.fn(async () => result);
    const response = await handleGmailCaptureRequest(input, service(capture));
    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(capture).not.toHaveBeenCalled();
  });

  it("maps provider identity and account failures to scoped responses", async () => {
    for (const [code, status] of [
      ["unauthorized", 401],
      ["account_not_connected", 403],
      ["permission_required", 403],
      ["unavailable", 503]
    ] as const) {
      const response = await handleGmailCaptureRequest(
        request("{}"),
        service(
          vi.fn(async () => {
            throw new GmailCaptureServiceError(code);
          })
        )
      );
      expect(response.status).toBe(status);
      const body = await response.json();
      expect(body).toMatchObject({ code });
      expect(JSON.stringify(body)).not.toContain("signed-token");
    }
  });

  it("returns a bounded retry interval for provider ingress throttling", async () => {
    const response = await handleGmailCaptureRequest(
      request("{}"),
      service(
        vi.fn(async () => {
          throw new GmailCaptureServiceError("rate_limited", 37);
        })
      )
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("37");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
