import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  accounts: vi.fn(),
  authorizationForm: vi.fn(),
  beginAuthorization: vi.fn(),
  calendarSession: vi.fn(),
  disconnect: vi.fn(),
  enforceRateLimit: vi.fn(),
  retryConnection: vi.fn(),
  selectCalendar: vi.fn(),
  updateCalendarPreferences: vi.fn(),
  writableSession: vi.fn()
}));

vi.mock("@/lib/calendar-integration-service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/calendar-integration-service")>();
  return {
    ...original,
    createCalendarIntegrationService: () => ({
      accounts: routeMocks.accounts,
      beginAuthorization: routeMocks.beginAuthorization,
      disconnect: routeMocks.disconnect,
      retryConnection: routeMocks.retryConnection,
      selectCalendar: routeMocks.selectCalendar,
      updateCalendarPreferences: routeMocks.updateCalendarPreferences
    })
  };
});

vi.mock("@/lib/calendar-integration-route", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/calendar-integration-route")>();
  return {
    ...original,
    calendarAuthorizationForm: routeMocks.authorizationForm,
    calendarSession: routeMocks.calendarSession,
    calendarWritableSession: routeMocks.writableSession
  };
});

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/rate-limit")>();
  return { ...original, enforceRateLimit: routeMocks.enforceRateLimit };
});

import { DELETE as disconnectAccount } from "./accounts/[accountId]/route";
import { PATCH as selectCalendar } from "./accounts/[accountId]/calendars/route";
import { POST as reconnectAccount } from "./accounts/[accountId]/reconnect/route";
import { POST as retryAccount } from "./accounts/[accountId]/retry/route";
import { GET as listAccounts } from "./accounts/route";
import { POST as connectAccount } from "./google/connect/route";

const ownerId = "674025ac-5930-46d2-98e1-4fb9f6b61c8d";
const accountId = "5a3990c9-0dd2-4522-9c0f-38f97a7b4f16";
const calendarId = "a".repeat(64);
const projectionEpoch = "7:33333333-3333-4333-8333-333333333333";
const origin = "https://app.uredan.test";
const context = { params: Promise.resolve({ accountId }) };

function request(path: string, init: RequestInit = {}): Request {
  return new Request(`${origin}${path}`, {
    ...init,
    headers: { origin, ...init.headers }
  });
}

describe("calendar Settings lifecycle routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.writableSession.mockResolvedValue({
      ownerId,
      sessionId: "session",
      canWrite: true
    });
    routeMocks.calendarSession.mockResolvedValue({ ownerId, sessionId: "session" });
    routeMocks.authorizationForm.mockResolvedValue({ returnTo: "/settings/integrations" });
    routeMocks.enforceRateLimit.mockResolvedValue(undefined);
    routeMocks.beginAuthorization.mockResolvedValue(
      new URL("https://accounts.google.com/o/oauth2/v2/auth?state=opaque")
    );
    routeMocks.accounts.mockResolvedValue({
      enabled: true,
      available: true,
      readOnly: false,
      projectionEpoch,
      accounts: []
    });
    routeMocks.selectCalendar.mockResolvedValue({
      projectionEpoch,
      account: { id: accountId }
    });
    routeMocks.updateCalendarPreferences.mockResolvedValue({
      projectionEpoch,
      account: { id: accountId }
    });
    routeMocks.retryConnection.mockResolvedValue({ id: accountId });
    routeMocks.disconnect.mockResolvedValue({
      projectionEpoch,
      remoteRevocation: "confirmed"
    });
  });

  it("authenticates and owner-rate-limits account reads", async () => {
    const response = await listAccounts(request("/api/integrations/calendar/accounts"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledWith(expect.objectContaining({ ownerId }));
    expect(routeMocks.accounts).toHaveBeenCalledWith(ownerId, false);
  });

  it("enforces same-origin before beginning the bounded connect flow", async () => {
    const unsafe = await connectAccount(
      new Request(`${origin}/api/integrations/calendar/google/connect`, { method: "POST" })
    );
    expect(unsafe.status).toBe(403);
    expect(routeMocks.writableSession).not.toHaveBeenCalled();

    const response = await connectAccount(
      request("/api/integrations/calendar/google/connect", { method: "POST" })
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toContain("accounts.google.com");
    expect(routeMocks.beginAuthorization).toHaveBeenCalledWith({
      ownerId,
      sessionId: "session",
      returnTo: "/settings/integrations",
      canWrite: true
    });
  });

  it("binds reconnect to the owned opaque account handle", async () => {
    const response = await reconnectAccount(
      request(`/api/integrations/calendar/accounts/${accountId}/reconnect`, { method: "POST" }),
      context
    );
    expect(response.status).toBe(303);
    expect(routeMocks.beginAuthorization).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId, reconnectConnectionId: accountId })
    );
  });

  it("parses a bounded strict selection body and never accepts an owner from it", async () => {
    const response = await selectCalendar(
      request(`/api/integrations/calendar/accounts/${accountId}/calendars`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ calendarId, selected: false })
      }),
      context
    );
    expect(response.status).toBe(200);
    expect(routeMocks.selectCalendar).toHaveBeenCalledWith({
      ownerId,
      connectionId: accountId,
      calendarId,
      selected: false,
      canWrite: true
    });
  });

  it("persists bounded owner-scoped calendar presentation preferences", async () => {
    const response = await selectCalendar(
      request(`/api/integrations/calendar/accounts/${accountId}/calendars`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          calendarId,
          displayLabel: "Deep work",
          displayColor: "#336699"
        })
      }),
      context
    );
    expect(response.status).toBe(200);
    expect(routeMocks.updateCalendarPreferences).toHaveBeenCalledWith({
      ownerId,
      connectionId: accountId,
      calendarId,
      displayLabel: "Deep work",
      displayColor: "#336699",
      canWrite: true
    });
  });

  it("allows owner-scoped disconnect even when planner writes are unavailable", async () => {
    const response = await disconnectAccount(
      request(`/api/integrations/calendar/accounts/${accountId}`, { method: "DELETE" }),
      context
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      projectionEpoch,
      remoteRevocation: "confirmed"
    });
    expect(routeMocks.disconnect).toHaveBeenCalledWith(ownerId, accountId);
    expect(routeMocks.writableSession).not.toHaveBeenCalled();
  });

  it("retries only the owned account through a writable same-origin bodyless action", async () => {
    const unsafe = await retryAccount(
      new Request(`${origin}/api/integrations/calendar/accounts/${accountId}/retry`, {
        method: "POST"
      }),
      context
    );
    expect(unsafe.status).toBe(403);

    const withBody = await retryAccount(
      request(`/api/integrations/calendar/accounts/${accountId}/retry`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}"
      }),
      context
    );
    expect(withBody.status).toBe(400);

    const response = await retryAccount(
      request(`/api/integrations/calendar/accounts/${accountId}/retry`, { method: "POST" }),
      context
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ account: { id: accountId } });
    expect(routeMocks.retryConnection).toHaveBeenCalledWith({
      ownerId,
      connectionId: accountId,
      canWrite: true
    });
    expect(routeMocks.enforceRateLimit).toHaveBeenCalledWith(expect.objectContaining({ ownerId }));
  });
});
