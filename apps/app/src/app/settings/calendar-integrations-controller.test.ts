import { describe, expect, it, vi } from "vitest";

import {
  disconnectCalendarAccount,
  parseCalendarAccountsResponse,
  retryCalendarAccount,
  safeCalendarManagementEndpoint,
  updateCalendarPreferences,
  updateCalendarSelection
} from "./calendar-integrations-controller";

const projectionEpoch = "1:00000000-0000-4000-8000-000000000201";

const account = {
  id: "cal_account_1",
  provider: "google_calendar",
  label: "Google Calendar",
  email: "work@example.com",
  primaryCalendarLabel: "Work",
  enabledCalendarCount: 1,
  status: "healthy",
  lastConfirmedAt: "2026-08-09T10:00:00.000Z",
  calendars: [
    {
      id: "cal_calendar_1",
      label: "Work",
      providerLabel: "Work",
      displayLabel: null,
      color: "#3B82F6",
      defaultColor: "#3B82F6",
      providerColor: "#3B82F6",
      displayColor: null,
      timeZone: "Europe/Zagreb",
      primary: true,
      selected: true,
      selectable: true,
      unavailableReason: null,
      status: "healthy",
      lastConfirmedAt: "2026-08-09T10:00:00.000Z",
      alsoEnabledByAccountLabels: []
    }
  ]
};

describe("Calendar integrations Settings response", () => {
  it("accepts only the safe account-administration presentation contract", () => {
    expect(
      parseCalendarAccountsResponse({
        projectionEpoch,
        enabled: true,
        available: true,
        readOnly: false,
        accounts: [account]
      })
    ).toEqual({
      projectionEpoch,
      enabled: true,
      available: true,
      readOnly: false,
      accounts: [account]
    });
  });

  it("rejects secret-bearing, inconsistent, duplicate, and unsafe account data", () => {
    expect(() =>
      parseCalendarAccountsResponse({
        projectionEpoch,
        enabled: true,
        available: true,
        readOnly: false,
        accounts: [{ ...account, refreshToken: "secret" }]
      })
    ).toThrow();
    expect(() =>
      parseCalendarAccountsResponse({
        projectionEpoch,
        enabled: true,
        available: true,
        readOnly: false,
        accounts: [{ ...account, enabledCalendarCount: 0 }]
      })
    ).toThrow();
    expect(() =>
      parseCalendarAccountsResponse({
        projectionEpoch,
        enabled: true,
        available: true,
        readOnly: false,
        accounts: [account, account]
      })
    ).toThrow();
    expect(() =>
      parseCalendarAccountsResponse({
        projectionEpoch,
        enabled: true,
        available: true,
        readOnly: false,
        accounts: [{ ...account, email: "trusted@example.com\u202Emoc.elpmaxe" }]
      })
    ).toThrow();
  });

  it("accepts provider-valid bounds and joiner characters without weakening bidi checks", () => {
    const repeatedLabels = Array.from({ length: 24 }, (_, index) => `account-${index}@example.com`);
    const calendar = {
      ...account.calendars[0],
      label: `${"C".repeat(495)}👩‍💻`,
      alsoEnabledByAccountLabels: repeatedLabels
    };
    const boundedAccount = {
      ...account,
      label: "a".repeat(320),
      primaryCalendarLabel: calendar.label,
      calendars: [calendar]
    };

    expect(
      parseCalendarAccountsResponse({
        projectionEpoch,
        enabled: true,
        available: true,
        readOnly: false,
        accounts: [boundedAccount]
      }).accounts[0]?.calendars[0]
    ).toMatchObject({ label: calendar.label, alsoEnabledByAccountLabels: repeatedLabels });
  });
});

describe("Calendar Settings endpoint validation", () => {
  it("accepts only same-origin path endpoints without parameters", () => {
    expect(safeCalendarManagementEndpoint("/api/integrations/calendar/accounts/")).toBe(
      "/api/integrations/calendar/accounts"
    );
    expect(safeCalendarManagementEndpoint("https://other.example/accounts")).toBeNull();
    expect(safeCalendarManagementEndpoint("//other.example/accounts")).toBeNull();
    expect(safeCalendarManagementEndpoint("/api/calendar?token=secret")).toBeNull();
    expect(safeCalendarManagementEndpoint("/api/calendar#secret")).toBeNull();
  });

  it("purges the fenced owner calendar cache only after a successful disconnect", async () => {
    const order: string[] = [];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      order.push("disconnect");
      expect(init).toMatchObject({ method: "DELETE", credentials: "same-origin" });
      expect(init?.body).toBeUndefined();
      return new Response(JSON.stringify({ projectionEpoch, remoteRevocation: "confirmed" }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }) as typeof fetch;
    const purgeCalendarEvents = vi.fn(async () => {
      order.push("purge");
      return true;
    });
    const reconcileCalendarEpoch = vi.fn(async () => {
      order.push("reconcile");
      return true;
    });

    await expect(
      disconnectCalendarAccount({
        accountId: account.id,
        accountsEndpoint: "/api/integrations/calendar/accounts",
        replicaOwnerId: "owner-one",
        replicaSessionBinding: "a".repeat(64),
        fetcher,
        purgeCalendarEvents,
        reconcileCalendarEpoch
      })
    ).resolves.toEqual({ remoteRevocation: "confirmed" });
    expect(order).toEqual(["disconnect", "reconcile", "purge"]);
    expect(purgeCalendarEvents).toHaveBeenCalledWith("owner-one", {
      sessionBinding: "a".repeat(64)
    });
    expect(reconcileCalendarEpoch).toHaveBeenCalledWith("owner-one", projectionEpoch, {
      sessionBinding: "a".repeat(64)
    });
  });

  it("keeps the local cache untouched when remote disconnect fails", async () => {
    const purgeCalendarEvents = vi.fn(async () => true);
    const reconcileCalendarEpoch = vi.fn(async () => true);

    await expect(
      disconnectCalendarAccount({
        accountId: account.id,
        accountsEndpoint: "/api/integrations/calendar/accounts",
        replicaOwnerId: "owner-one",
        replicaSessionBinding: "a".repeat(64),
        fetcher: vi.fn(async () => new Response(null, { status: 503 })) as typeof fetch,
        purgeCalendarEvents,
        reconcileCalendarEpoch
      })
    ).rejects.toThrow("Calendar disconnection failed");
    expect(purgeCalendarEvents).not.toHaveBeenCalled();
    expect(reconcileCalendarEpoch).not.toHaveBeenCalled();
  });

  it("purges every fenced calendar range after a confirmed calendar selection change", async () => {
    const updated = {
      ...account,
      enabledCalendarCount: 0,
      calendars: [{ ...account.calendars[0], selected: false }]
    };
    const order: string[] = [];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      order.push("selection");
      expect(init).toMatchObject({
        method: "PATCH",
        credentials: "same-origin",
        body: JSON.stringify({ calendarId: account.calendars[0]!.id, selected: false })
      });
      return Response.json({ projectionEpoch, account: updated });
    }) as typeof fetch;
    const purgeCalendarEvents = vi.fn(async () => {
      order.push("purge");
      return true;
    });
    const reconcileCalendarEpoch = vi.fn(async () => {
      order.push("reconcile");
      return true;
    });

    await expect(
      updateCalendarSelection({
        accountId: account.id,
        calendarId: account.calendars[0]!.id,
        selected: false,
        accountsEndpoint: "/api/integrations/calendar/accounts",
        replicaOwnerId: "owner-one",
        replicaSessionBinding: "a".repeat(64),
        fetcher,
        purgeCalendarEvents,
        reconcileCalendarEpoch
      })
    ).resolves.toEqual(updated);
    expect(order).toEqual(["selection", "reconcile", "purge"]);
    expect(purgeCalendarEvents).toHaveBeenCalledWith("owner-one", {
      sessionBinding: "a".repeat(64)
    });
    expect(reconcileCalendarEpoch).toHaveBeenCalledWith("owner-one", projectionEpoch, {
      sessionBinding: "a".repeat(64)
    });
  });

  it("persists calendar presentation preferences and invalidates cached provenance", async () => {
    const updated = {
      ...account,
      primaryCalendarLabel: "Deep work",
      calendars: [
        {
          ...account.calendars[0],
          label: "Deep work",
          displayLabel: "Deep work",
          color: "#336699",
          displayColor: "#336699"
        }
      ]
    };
    const order: string[] = [];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      order.push("preferences");
      expect(init).toMatchObject({
        method: "PATCH",
        credentials: "same-origin",
        body: JSON.stringify({
          calendarId: account.calendars[0]!.id,
          displayLabel: "Deep work",
          displayColor: "#336699"
        })
      });
      return Response.json({ projectionEpoch, account: updated });
    }) as typeof fetch;
    const purgeCalendarEvents = vi.fn(async () => {
      order.push("purge");
      return true;
    });
    const reconcileCalendarEpoch = vi.fn(async () => {
      order.push("reconcile");
      return true;
    });

    await expect(
      updateCalendarPreferences({
        accountId: account.id,
        calendarId: account.calendars[0]!.id,
        displayLabel: "Deep work",
        displayColor: "#336699",
        accountsEndpoint: "/api/integrations/calendar/accounts",
        replicaOwnerId: "owner-one",
        replicaSessionBinding: "a".repeat(64),
        fetcher,
        purgeCalendarEvents,
        reconcileCalendarEpoch
      })
    ).resolves.toEqual(updated);
    expect(order).toEqual(["preferences", "reconcile", "purge"]);
  });

  it("queues an account-scoped half-open retry without sending a request body", async () => {
    const syncingAccount = { ...account, status: "syncing" };
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(_input).toBe("/api/integrations/calendar/accounts/cal_account_1/retry");
      expect(init).toMatchObject({ method: "POST", credentials: "same-origin" });
      expect(init?.body).toBeUndefined();
      return Response.json({ account: syncingAccount });
    }) as typeof fetch;

    await expect(
      retryCalendarAccount({
        accountId: account.id,
        accountsEndpoint: "/api/integrations/calendar/accounts",
        fetcher
      })
    ).resolves.toEqual(syncingAccount);
  });

  it("shows only the allowlisted selection and retry limit guidance", async () => {
    await expect(
      retryCalendarAccount({
        accountId: account.id,
        accountsEndpoint: "/api/integrations/calendar/accounts",
        fetcher: vi.fn(async () =>
          Response.json(
            { error: "This account has no enabled calendars to sync." },
            { status: 409 }
          )
        ) as typeof fetch
      })
    ).rejects.toThrow("This account has no enabled calendars to sync.");
  });
});
