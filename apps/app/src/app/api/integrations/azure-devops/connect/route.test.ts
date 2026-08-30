import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  beginAuthorization: vi.fn(),
  enforceRateLimit: vi.fn(),
  session: vi.fn()
}));

vi.mock("@/lib/azure-devops-integration-service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/azure-devops-integration-service")>();
  return {
    ...original,
    createAzureDevOpsIntegrationService: () => ({
      beginAuthorization: routeMocks.beginAuthorization
    })
  };
});
vi.mock("@/lib/azure-devops-integration-route", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/azure-devops-integration-route")>();
  return { ...original, azureDevOpsSession: routeMocks.session };
});
vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/rate-limit")>();
  return { ...original, enforceRateLimit: routeMocks.enforceRateLimit };
});

import { POST } from "./route";

const origin = "https://app.uredan.test";
const ownerId = "674025ac-5930-46d2-98e1-4fb9f6b61c8d";

describe("Azure DevOps connect route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.session.mockResolvedValue({ ownerId, sessionId: "session", canWrite: true });
    routeMocks.enforceRateLimit.mockResolvedValue(undefined);
    routeMocks.beginAuthorization.mockResolvedValue({
      authorizationUrl:
        "https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize?state=opaque"
    });
  });

  it("rejects a cross-origin form before reading the session", async () => {
    const response = await POST(
      new Request(`${origin}/api/integrations/azure-devops/connect`, { method: "POST" })
    );
    expect(response.status).toBe(403);
    expect(routeMocks.session).not.toHaveBeenCalled();
    expect(routeMocks.beginAuthorization).not.toHaveBeenCalled();
  });

  it("redirects the authenticated same-origin request to the fixed Entra authority", async () => {
    const response = await POST(
      new Request(`${origin}/api/integrations/azure-devops/connect`, {
        method: "POST",
        headers: { origin }
      })
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toContain(
      "https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize"
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.beginAuthorization).toHaveBeenCalledWith({
      ownerId,
      sessionId: "session",
      canWrite: true,
      forceConsent: false
    });
  });

  it("starts an explicit forced-consent repair without accepting arbitrary intent", async () => {
    const response = await POST(
      new Request(`${origin}/api/integrations/azure-devops/connect?intent=repair_permissions`, {
        method: "POST",
        headers: { origin }
      })
    );
    expect(response.status).toBe(303);
    expect(routeMocks.beginAuthorization).toHaveBeenCalledWith({
      ownerId,
      sessionId: "session",
      canWrite: true,
      forceConsent: true
    });

    const invalid = await POST(
      new Request(`${origin}/api/integrations/azure-devops/connect?intent=write`, {
        method: "POST",
        headers: { origin }
      })
    );
    expect(invalid.status).toBe(400);
  });
});
