import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
  CalendarIntegrationsSection,
  type CalendarIntegrationsSectionProps
} from "./calendar-integrations-section";

const account = {
  id: "cal_account_1",
  provider: "google_calendar" as const,
  label: "Google Calendar",
  email: "work@example.com",
  primaryCalendarLabel: "Work",
  enabledCalendarCount: 1,
  status: "healthy" as const,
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
      status: "healthy" as const,
      lastConfirmedAt: "2026-08-09T10:00:00.000Z",
      alsoEnabledByAccountLabels: []
    }
  ]
};

const baseProps: CalendarIntegrationsSectionProps = {
  enabled: true,
  available: true,
  readOnly: false,
  timeZone: "Europe/Zagreb",
  accounts: [],
  connectionsStatus: "ready",
  onConnect: vi.fn(),
  onAddAccount: vi.fn(),
  onReconnect: vi.fn(),
  onRetryAccount: vi.fn(async () => undefined),
  onSelectCalendar: vi.fn(async () => undefined),
  onSaveCalendarPreferences: vi.fn(async () => undefined),
  onDisconnect: vi.fn(async () => ({ remoteRevocation: "confirmed" as const }))
};

describe("CalendarIntegrationsSection", () => {
  it("renders nothing while the calendar platform gate is off", () => {
    expect(
      renderToStaticMarkup(<CalendarIntegrationsSection {...baseProps} enabled={false} />)
    ).toBe("");
  });

  it("uses the minimum-step read-only connection promise and empty state", () => {
    const html = renderToStaticMarkup(<CalendarIntegrationsSection {...baseProps} />);
    const expectedPrivacyBase =
      process.env.NEXT_PUBLIC_WEB_URL?.replace(/\/$/, "") ?? "https://uredan.com";
    expect(html).toContain("Show events beside your tasks. Uredan cannot change Google Calendar.");
    expect(html).toContain("read-only access to your calendar list and events");
    expect(html).toContain("event titles, dates, times, and Google links");
    expect(html).toContain("advertising or general AI model training");
    expect(html).toContain(`href="${expectedPrivacyBase}/privacy"`);
    expect(html.indexOf("Read the privacy notice")).toBeLessThan(
      html.indexOf("Connect Google Calendar")
    );
    expect(html).toContain("Connect Google Calendar");
    expect(html).not.toContain("two-way");
    expect(html).not.toContain("nickname");
  });

  it("repeats the disclosure immediately before adding another Google account", () => {
    const html = renderToStaticMarkup(
      <CalendarIntegrationsSection {...baseProps} accounts={[account]} />
    );
    const disclosureIndex = html.lastIndexOf("Read the privacy notice");
    expect(disclosureIndex).toBeGreaterThan(-1);
    expect(disclosureIndex).toBeLessThan(html.indexOf("Add another account"));
    expect(html.indexOf("Add another account")).toBeLessThan(
      html.lastIndexOf(">Calendar preferences<")
    );
    expect(html).not.toContain(">Connected accounts<");
  });

  it("shows the same-use disclosure immediately before reconnecting Google", () => {
    const html = renderToStaticMarkup(
      <CalendarIntegrationsSection
        {...baseProps}
        accounts={[{ ...account, status: "reconnect_required" }]}
      />
    );
    const disclosureIndex = html.indexOf("Reconnect asks Google to restore");
    expect(disclosureIndex).toBeGreaterThan(-1);
    expect(html).toContain('aria-label="Manage work@example.com"');
    expect(html).toContain("never to change Google Calendar, advertise, or train general AI");
  });

  it("consolidates provider-marked account and calendar management", () => {
    const html = renderToStaticMarkup(
      <CalendarIntegrationsSection
        {...baseProps}
        accounts={[
          account,
          {
            ...account,
            id: "cal_account_2",
            email: "personal@example.com",
            primaryCalendarLabel: "Personal",
            calendars: [{ ...account.calendars[0], id: "cal_calendar_2", label: "Personal" }]
          }
        ]}
      />
    );
    expect(html).toContain("work@example.com");
    expect(html).toContain("personal@example.com");
    expect(html).toContain("Add another account");
    expect(html).toContain("Calendar preferences");
    expect(html).not.toContain(">Connected accounts<");
    expect(html).toContain('src="/providers/google-calendar.svg"');
    expect(html).toContain('aria-label="Manage work@example.com"');
    expect(html).not.toContain('aria-label="Manage personal@example.com"');
    expect(html).toContain("Settings for Work");
    expect(html).toContain("background-color:#3B82F6");
    expect(html).not.toContain("cal_account_1");
    expect(html).not.toContain("cal_calendar_1");
  });

  it("keeps long desktop calendar-account choices to one truncating line", () => {
    const longEmail = "calendar-planning-and-partnerships@very-long-example-domain.com";
    const html = renderToStaticMarkup(
      <CalendarIntegrationsSection
        {...baseProps}
        accounts={[
          account,
          {
            ...account,
            id: "cal_account_2",
            email: longEmail,
            calendars: [{ ...account.calendars[0], id: "cal_calendar_2" }]
          }
        ]}
      />
    );

    expect(html).toContain(`<span class="min-w-0 truncate">${longEmail}</span>`);
  });

  it("keeps disconnect available while connection and selection actions are read-only", () => {
    const html = renderToStaticMarkup(
      <CalendarIntegrationsSection {...baseProps} accounts={[account]} readOnly />
    );
    expect(html).toContain("Calendar updates are paused");
    expect(html).toContain('aria-label="Manage work@example.com"');
    expect(html).toContain("Add another account");
  });

  it("retains confirmed account content when a refresh fails", () => {
    const html = renderToStaticMarkup(
      <CalendarIntegrationsSection
        {...baseProps}
        accounts={[account]}
        connectionsStatus="error"
        onRetryConnections={() => undefined}
      />
    );
    expect(html).toContain("work@example.com");
    expect(html).toContain("Connected accounts could not be refreshed");
    expect(html).toContain("Try again");
  });

  it("offers an account-scoped retry only for actionable writable failures", () => {
    const unavailableAccount = {
      ...account,
      status: "unavailable" as const,
      calendars: [{ ...account.calendars[0], status: "unavailable" as const }]
    };
    const writable = renderToStaticMarkup(
      <CalendarIntegrationsSection {...baseProps} accounts={[unavailableAccount]} />
    );
    const readOnly = renderToStaticMarkup(
      <CalendarIntegrationsSection {...baseProps} accounts={[unavailableAccount]} readOnly />
    );

    expect(writable).toContain("Try sync again");
    expect(writable).toContain("This account needs attention");
    expect(readOnly).not.toContain("Try sync again");
  });

  it("explains an account with no readable calendars without inventing a permission fix", () => {
    const html = renderToStaticMarkup(
      <CalendarIntegrationsSection
        {...baseProps}
        accounts={[
          {
            ...account,
            enabledCalendarCount: 0,
            status: "reconnect_required",
            calendars: []
          }
        ]}
      />
    );

    expect(html).toContain("No readable calendars are available for this account yet.");
    expect(html).toContain("Reconnect this account to refresh the list.");
    expect(html).toContain("Reconnect");
    expect(html).not.toContain("Try sync again");
    expect(html).not.toContain("grant more access");
  });
});
