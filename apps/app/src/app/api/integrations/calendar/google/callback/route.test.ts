import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const callbackMocks = vi.hoisted(() => ({
  completeAuthorization: vi.fn(),
  enforceRateLimit: vi.fn(),
  session: vi.fn()
}));

vi.mock("@/lib/calendar-integration-service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/calendar-integration-service")>();
  return {
    ...original,
    createCalendarIntegrationService: () => ({
      completeAuthorization: callbackMocks.completeAuthorization
    })
  };
});

vi.mock("@/lib/calendar-integration-route", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/calendar-integration-route")>();
  return { ...original, calendarSession: callbackMocks.session };
});

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/rate-limit")>();
  return { ...original, enforceRateLimit: callbackMocks.enforceRateLimit };
});

import { GET } from "./route";

const ownerId = "674025ac-5930-46d2-98e1-4fb9f6b61c8d";
const accountId = "5a3990c9-0dd2-4522-9c0f-38f97a7b4f16";

describe("Google Calendar OAuth callback route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.uredan.test");
    callbackMocks.session.mockResolvedValue({ ownerId, sessionId: "session" });
    callbackMocks.enforceRateLimit.mockResolvedValue(undefined);
    callbackMocks.completeAuthorization.mockResolvedValue({
      kind: "connected",
      accountId
    });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("binds the callback to the authenticated owner/session and redirects with content-free outcome", async () => {
    const response = await GET(
      new Request(
        "https://app.uredan.test/api/integrations/calendar/google/callback?iss=https%3A%2F%2Faccounts.google.com&state=opaque_state&code=opaque_code"
      )
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("location")).toBe(
      `https://app.uredan.test/settings/integrations?calendarOutcome=connected&account=${accountId}`
    );
    expect(callbackMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId })
    );
    expect(callbackMocks.completeAuthorization).toHaveBeenCalledWith({
      ownerId,
      sessionId: "session",
      state: "opaque_state",
      code: "opaque_code",
      error: null
    });
  });

  it.each([
    "state=one&state=two&code=code",
    "iss=https%3A%2F%2Faccounts.google.com&iss=https%3A%2F%2Faccounts.google.com&state=state&code=code",
    "iss=https%3A%2F%2Fevil.example&state=state&code=code",
    "state=state&code=code",
    "iss=https%3A%2F%2Faccounts.google.com&state=state&code=code&unexpected=value"
  ])(
    "rejects an invalid callback query without dispatching OAuth completion: %s",
    async (query) => {
      const response = await GET(
        new Request(`https://app.uredan.test/api/integrations/calendar/google/callback?${query}`)
      );
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toContain("calendarOutcome=error");
      expect(callbackMocks.completeAuthorization).not.toHaveBeenCalled();
    }
  );
});
