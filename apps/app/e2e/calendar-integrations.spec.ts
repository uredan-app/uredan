import { expect, test, type Page } from "@playwright/test";

import { APP_URL, expectNoDocumentOverflow, gotoPlanner, WEB_URL } from "./helpers";

test.use({ serviceWorkers: "block" });

const calendarEvents = {
  projectionEpoch: "1:00000000-0000-4000-8000-000000000301",
  events: [
    {
      id: "00000000-0000-4000-8000-000000000201",
      provider: "google",
      title: "Partner planning call",
      visibility: "details",
      availability: "busy",
      plannerDisposition: "visible",
      interval: {
        kind: "timed",
        startsAt: "2026-07-27T10:00:00.000Z",
        endsAt: "2026-07-27T11:00:00.000Z",
        sourceTimezone: "UTC"
      },
      source: {
        calendarLabel: "Work",
        calendarColor: "#0B8043",
        accountLabel: "work@example.com",
        availableViaAccounts: 1,
        externalUrl: "https://calendar.google.com/calendar/event?eid=opaque"
      },
      stale: false,
      lastConfirmedAt: "2026-07-27T09:55:00.000Z"
    },
    {
      id: "00000000-0000-4000-8000-000000000202",
      provider: "google",
      title: "Company offsite",
      visibility: "details",
      availability: "free",
      plannerDisposition: "visible",
      interval: {
        kind: "all_day",
        startDate: "2026-07-27",
        endDateExclusive: "2026-07-28"
      },
      source: {
        calendarLabel: "Work",
        calendarColor: "#0B8043",
        accountLabel: "work@example.com",
        availableViaAccounts: 1,
        externalUrl: null
      },
      stale: false,
      lastConfirmedAt: "2026-07-27T09:55:00.000Z"
    }
  ]
};

const connectedAccounts = {
  projectionEpoch: "1:00000000-0000-4000-8000-000000000301",
  enabled: true,
  available: true,
  readOnly: false,
  accounts: [
    {
      id: "calendar_account_work",
      provider: "google_calendar",
      label: "Google Calendar",
      email: "work@example.com",
      primaryCalendarLabel: "Work",
      enabledCalendarCount: 1,
      status: "stale",
      lastConfirmedAt: "2026-07-27T09:55:00.000Z",
      calendars: [
        {
          id: "calendar_work_primary",
          label: "Work",
          providerLabel: "Work",
          displayLabel: null,
          color: "#0B8043",
          defaultColor: "#0B8043",
          providerColor: "#0B8043",
          displayColor: null,
          timeZone: "UTC",
          primary: true,
          selected: true,
          selectable: true,
          unavailableReason: null,
          status: "stale",
          lastConfirmedAt: "2026-07-27T09:55:00.000Z",
          alsoEnabledByAccountLabels: []
        },
        {
          id: "calendar_work_shared",
          label: "Shared launches",
          providerLabel: "Shared launches",
          displayLabel: null,
          color: "#039BE5",
          defaultColor: "#039BE5",
          providerColor: "#039BE5",
          displayColor: null,
          timeZone: "UTC",
          primary: false,
          selected: false,
          selectable: true,
          unavailableReason: null,
          status: "healthy",
          lastConfirmedAt: null,
          alsoEnabledByAccountLabels: []
        }
      ]
    },
    {
      id: "calendar_account_personal",
      provider: "google_calendar",
      label: "Google Calendar",
      email: "personal@example.com",
      primaryCalendarLabel: "Personal",
      enabledCalendarCount: 1,
      status: "healthy",
      lastConfirmedAt: "2026-07-27T09:54:00.000Z",
      calendars: [
        {
          id: "calendar_personal_primary",
          label: "Personal",
          providerLabel: "Personal",
          displayLabel: null,
          color: "#D50000",
          defaultColor: "#D50000",
          providerColor: "#D50000",
          displayColor: null,
          timeZone: "UTC",
          primary: true,
          selected: true,
          selectable: true,
          unavailableReason: null,
          status: "healthy",
          lastConfirmedAt: "2026-07-27T09:54:00.000Z",
          alsoEnabledByAccountLabels: []
        }
      ]
    }
  ]
};

async function routeCalendarAccounts(page: Page, payload: unknown) {
  await page.route("**/api/integrations/calendar/accounts", async (route) => {
    expect(route.request().method()).toBe("GET");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(payload)
    });
  });
}

const denseCalendarEvents = {
  projectionEpoch: "3:00000000-0000-4000-8000-000000000303",
  events: Array.from({ length: 3 }, (_, index) => ({
    id: `00000000-0000-4000-8000-${String(301 + index).padStart(12, "0")}`,
    provider: "google",
    title: `Dense overlap ${index + 1}`,
    visibility: "details",
    availability: "busy",
    plannerDisposition: "visible",
    interval: {
      kind: "timed",
      startsAt: "2026-07-27T09:45:00.000Z",
      endsAt: "2026-07-27T10:00:00.000Z",
      sourceTimezone: "UTC"
    },
    source: {
      calendarLabel: "Work",
      calendarColor: "#0B8043",
      accountLabel: "work@example.com",
      availableViaAccounts: 1,
      externalUrl: `https://calendar.google.com/calendar/event?eid=dense-${index + 1}`
    },
    stale: false,
    lastConfirmedAt: "2026-07-27T09:40:00.000Z"
  }))
};

test("loads calendar events with Planner and retains them in Plan and Timeline", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers the full and docked calendar overlays."
  );
  let calendarRequestCount = 0;
  await page.route("**/api/calendar/events**", async (route) => {
    expect(route.request().method()).toBe("GET");
    calendarRequestCount += 1;
    const url = new URL(route.request().url());
    expect(url.pathname).toBe("/api/calendar/events/v3");
    expect(url.searchParams.get("start")).toBe("2026-07-27");
    expect(url.searchParams.get("days")).toBe("28");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(calendarEvents)
    });
  });

  await gotoPlanner(page);
  const eventCard = page.locator('[data-calendar-event-id="00000000-0000-4000-8000-000000000201"]');
  await expect(eventCard).toBeVisible();
  await expect(eventCard).toContainText("Partner planning call");
  await expect(eventCard).toContainText("10:00–11:00");
  await expect(eventCard).toContainText("Work · Busy");
  await expect(eventCard).toHaveCSS("border-left-color", "rgb(11, 128, 67)");
  await expect(
    page.getByRole("button", { name: "Create task from Partner planning call" })
  ).toBeVisible();
  expect(calendarRequestCount).toBe(1);

  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  const panel = page.getByRole("complementary", { name: /Timeline for/ });
  await expect(panel).toBeVisible();
  await expect(panel.locator('[data-calendar-event-kind="timed"]')).toHaveAccessibleName(
    /Partner planning call, 10:00 to 11:00, Work · work@example.com/
  );
  await expect(panel.locator('[data-calendar-event-kind="all-day"]')).toHaveAccessibleName(
    /Company offsite, all day, Work · work@example.com/
  );
  await expect(panel.locator("[data-timeline-all-day-strip]")).toBeVisible();
  expect(calendarRequestCount).toBe(1);

  await panel.getByRole("button", { name: "Expand Monday, July 27, 2026 to Plan view" }).click();
  const fullPlan = page.locator('[data-day-timeline-variant="full"]');
  await expect(fullPlan).toBeVisible();
  await expect(fullPlan.locator('[data-calendar-event-kind="timed"]')).toContainText(
    "Partner planning call"
  );
  await expect(fullPlan.locator('[data-calendar-event-kind="all-day"]')).toContainText(
    "Company offsite"
  );
  await expect(fullPlan.locator("[data-timeline-all-day-strip]")).toBeVisible();
  expect(calendarRequestCount).toBe(1);
});

test("keeps confirmed calendar cards quiet on refocus and retains failure recovery", async ({
  page
}, testInfo) => {
  test.skip(
    ![
      "chromium-desktop-1280",
      "chromium-mobile-375",
      "webkit-desktop-1280",
      "webkit-mobile-375"
    ].includes(testInfo.project.name),
    "Desktop and 375 px references cover stable actions, focus, and recovery."
  );
  let requestCount = 0;
  let shouldFail = false;
  let responseGate: Promise<void> | null = null;
  let updated = false;
  await page.route("**/api/calendar/events**", async (route) => {
    requestCount += 1;
    if (responseGate) await responseGate;
    await route.fulfill({
      status: shouldFail ? 503 : 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...calendarEvents,
        events: calendarEvents.events.map((event) => ({
          ...event,
          // Keep this saved projection within the replica's 30-day retention
          // window so the refresh exercises the same cache path as production.
          lastConfirmedAt: new Date().toISOString(),
          title:
            updated && event.id === calendarEvents.events[0]!.id
              ? "Updated planning call"
              : event.title
        }))
      })
    });
  });

  await gotoPlanner(page);
  const eventCard = page.locator('[data-calendar-event-id="00000000-0000-4000-8000-000000000201"]');
  const dismiss = eventCard.getByRole("button", { name: /Dismiss/ });
  const create = eventCard.getByRole("button", { name: /Create task/ });
  await expect(eventCard).toBeVisible();
  await expect(dismiss).toBeEnabled();
  await dismiss.focus();

  let releaseResponse!: () => void;
  responseGate = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });
  const previousRequestCount = requestCount;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(() => requestCount).toBeGreaterThan(previousRequestCount);
  try {
    await expect(eventCard).not.toHaveAttribute("data-stale", "true");
    await expect(eventCard).not.toContainText("Last confirmed");
    await expect(dismiss).toBeEnabled();
    await expect(create).toBeEnabled();
    await expect(dismiss).toBeFocused();
    await expectNoDocumentOverflow(page);
    await page.screenshot({ path: testInfo.outputPath("quiet-calendar-refresh.png") });
  } finally {
    updated = true;
    releaseResponse();
    responseGate = null;
  }
  await expect(eventCard).toContainText("Updated planning call");
  await expect(dismiss).toBeFocused();

  shouldFail = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(eventCard).toHaveAttribute("data-stale", "true");
  await expect(eventCard).toContainText("Last confirmed");
  await expect(dismiss).toBeDisabled();
  await expect(create).toBeDisabled();

  shouldFail = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(eventCard).not.toHaveAttribute("data-stale", "true");
  await expect(eventCard).not.toContainText("Last confirmed");
  await expect(dismiss).toBeEnabled();
  await expect(create).toBeEnabled();
});

test("dismisses, restores, and explicitly creates a task from a Planner event", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers the inline Calendar event actions and focus flow."
  );
  const visibilityBodies: unknown[] = [];
  let createBody: unknown = null;
  await page.route("**/api/calendar/events/v3?**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(calendarEvents)
    });
  });
  await page.route("**/api/calendar/events/*/planner", async (route) => {
    const body = route.request().postDataJSON();
    visibilityBodies.push(body);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        eventId: calendarEvents.events[0]!.id,
        plannerDisposition: body.visible ? "visible" : "dismissed"
      })
    });
  });
  await page.route("**/api/calendar/events/*/task", async (route) => {
    createBody = route.request().postDataJSON();
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        eventId: calendarEvents.events[0]!.id,
        taskId: "00000000-0000-4000-8000-000000000299",
        plannerDisposition: "task_created"
      })
    });
  });

  await gotoPlanner(page);
  const card = page.locator(`[data-calendar-event-id="${calendarEvents.events[0]!.id}"]`);
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: /Dismiss Partner planning call/ }).click();
  await expect(card).not.toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(card).toBeVisible();
  await expect(card.getByRole("button", { name: /Dismiss Partner planning call/ })).toBeFocused();
  expect(visibilityBodies).toEqual([{ visible: false }, { visible: true }]);

  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  const panel = page.getByRole("complementary", { name: /Timeline for/ });
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Create task from Partner planning call" }).click();
  await expect(card).not.toBeVisible();
  expect(createBody).toEqual({ plannedDate: "2026-07-27" });
  await expect(panel.getByText("Partner planning call", { exact: true })).toHaveCount(0);
  await expect(panel.getByText("Company offsite", { exact: true })).toBeVisible();
});

test("manages the selected calendar account and its calendars in one Settings card", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers repeated account administration rows."
  );
  let accountsRequestCount = 0;
  let retryRequestCount = 0;
  await page.route("**/api/integrations/calendar/accounts", async (route) => {
    accountsRequestCount += 1;
    expect(route.request().method()).toBe("GET");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(connectedAccounts)
    });
  });
  await page.route(
    "**/api/integrations/calendar/accounts/calendar_account_work/retry",
    async (route) => {
      retryRequestCount += 1;
      expect(route.request().method()).toBe("POST");
      expect(route.request().postData()).toBeNull();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          account: { ...connectedAccounts.accounts[0], status: "syncing" }
        })
      });
    }
  );

  await page.goto(`${APP_URL}/settings/integrations`);
  await expect(page.getByRole("heading", { level: 2, name: "Integrations" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "Google Calendar" })).toHaveCount(1);
  const workHeading = page.getByRole("heading", { level: 5, name: "work@example.com" });
  await expect(workHeading).toBeVisible();
  await expect(page.getByRole("heading", { level: 5, name: "personal@example.com" })).toHaveCount(
    0
  );
  const accountChoices = page.getByRole("navigation", { name: "Calendar accounts" });
  const workChoice = accountChoices.getByRole("button", { name: "work@example.com" });
  const personalChoice = accountChoices.getByRole("button", { name: "personal@example.com" });
  await expect(workChoice.locator('img[src="/providers/google-calendar.svg"]')).toBeVisible();
  await expect(personalChoice.locator('img[src="/providers/google-calendar.svg"]')).toBeVisible();
  await expect(page.getByRole("button", { name: /^Manage / })).toHaveCount(1);
  const privacyNotice = page.getByRole("link", { name: /Read the privacy notice/ });
  await expect(privacyNotice).toHaveAttribute("href", `${WEB_URL}/privacy`);
  await expect(page.getByRole("button", { name: "Add another account" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 4, name: "Calendar preferences" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 4, name: "Connected accounts" })).toHaveCount(0);
  await expect(page.getByText(/advertising or general AI model training/)).toBeVisible();
  expect(
    await privacyNotice.evaluate((link) => {
      const add = Array.from(document.querySelectorAll("button")).find((button) =>
        button.textContent?.includes("Add another account")
      );
      return Boolean(add && link.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING);
    })
  ).toBe(true);
  const settingsOrder = await page
    .getByRole("heading", { level: 3, name: "Google Calendar" })
    .locator("xpath=ancestor::section[1]")
    .evaluate((section) => {
      const text = section.textContent ?? "";
      return [text.indexOf("Add another account"), text.indexOf("Calendar preferences")];
    });
  expect(settingsOrder[0]).toBeGreaterThanOrEqual(0);
  expect(settingsOrder[0]).toBeLessThan(settingsOrder[1]!);

  await expect(page.getByRole("checkbox", { name: /Work/ })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Shared launches" })).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Settings for Shared launches" })).toBeVisible();
  await expect(page.getByText(/Showing last-confirmed events/)).toBeVisible();
  await page.getByRole("button", { name: "Manage work@example.com" }).click();
  await expect(page.getByRole("menuitem", { name: "Reconnect account" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Calendar preferences" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  const retry = page.getByRole("button", { name: "Try sync again" });
  await retry.click();
  await expect(page.getByText("Sync queued for work@example.com.")).toBeVisible();
  const queuedRetry = page.getByRole("button", { name: "Sync queued" });
  await expect(queuedRetry).toBeFocused();
  await expect(queuedRetry).toHaveAttribute("aria-disabled", "true");
  await personalChoice.click();
  await expect(page.getByRole("heading", { level: 5, name: "personal@example.com" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Manage personal@example.com" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Personal" })).toBeChecked();
  expect(retryRequestCount).toBe(1);
  expect(accountsRequestCount).toBeGreaterThanOrEqual(1);
});

test("truncates long desktop calendar-account choices without hiding their name", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers the constrained calendar-account choice rail."
  );
  const longEmail = "calendar-planning-and-partnerships@very-long-example-domain.com";
  await routeCalendarAccounts(page, {
    ...connectedAccounts,
    accounts: [
      connectedAccounts.accounts[0]!,
      { ...connectedAccounts.accounts[1]!, email: longEmail }
    ]
  });

  await page.goto(`${APP_URL}/settings/integrations`);
  const accountChoices = page.getByRole("navigation", { name: "Calendar accounts" });
  const longChoice = accountChoices.getByRole("button", { name: longEmail });
  const visibleLabel = longChoice.locator("span");

  await expect(longChoice).toBeVisible();
  await expect(visibleLabel).toHaveCSS("overflow-x", "hidden");
  await expect(visibleLabel).toHaveCSS("text-overflow", "ellipsis");
  await expect(visibleLabel).toHaveCSS("white-space", "nowrap");
  expect(await visibleLabel.evaluate((label) => label.scrollWidth > label.clientWidth)).toBe(true);
  await longChoice.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 5, name: longEmail })).toBeVisible();
  await expectNoDocumentOverflow(page);
});

test("renames and recolors one calendar without changing its provider defaults", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers the anchored calendar preference editor."
  );
  await routeCalendarAccounts(page, connectedAccounts);
  let preferenceBody: unknown = null;
  await page.route(
    "**/api/integrations/calendar/accounts/calendar_account_work/calendars",
    async (route) => {
      preferenceBody = route.request().postDataJSON();
      const account = {
        ...connectedAccounts.accounts[0]!,
        calendars: connectedAccounts.accounts[0]!.calendars.map((calendar) =>
          calendar.id === "calendar_work_shared"
            ? {
                ...calendar,
                label: "Launch calendar",
                displayLabel: "Launch calendar",
                color: "#8B5CF6",
                displayColor: "#8B5CF6"
              }
            : calendar
        )
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          projectionEpoch: "2:00000000-0000-4000-8000-000000000304",
          account
        })
      });
    }
  );

  await page.goto(`${APP_URL}/settings/integrations`);
  await page.getByRole("button", { name: "Settings for Shared launches" }).click();
  const editor = page.getByRole("dialog", { name: "Calendar settings" });
  await editor.getByLabel("Display name").fill("Launch calendar");
  await editor.getByRole("button", { name: "Violet, #8B5CF6" }).click();
  await editor.getByRole("button", { name: "Save changes" }).click();

  expect(preferenceBody).toEqual({
    calendarId: "calendar_work_shared",
    displayLabel: "Launch calendar",
    displayColor: "#8B5CF6"
  });
  await expect(page.getByRole("checkbox", { name: "Launch calendar" })).toBeVisible();
  await expect(page.getByText("Customized in Uredan")).toBeVisible();
  await expect(page.getByRole("button", { name: "Settings for Launch calendar" })).toBeVisible();
});

test("does not render a held pre-deselect calendar response after the projection advances", async ({
  page,
  context
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One Chromium context covers IndexedDB and BroadcastChannel ordering across tabs."
  );
  const oldEpoch = "1:00000000-0000-4000-8000-000000000401";
  const currentEpoch = "2:00000000-0000-4000-8000-000000000402";
  let releaseResponse!: () => void;
  let markRequestStarted!: () => void;
  const responseReleased = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });
  const requestStarted = new Promise<void>((resolve) => {
    markRequestStarted = resolve;
  });
  await page.route("**/api/calendar/events**", async (route) => {
    markRequestStarted();
    await responseReleased;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        projectionEpoch: oldEpoch,
        events: [
          {
            ...calendarEvents.events[0],
            title: "Removed private appointment"
          }
        ]
      })
    });
  });

  await gotoPlanner(page);
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await requestStarted;

  const settingsPage = await context.newPage();
  const disabledAccount = {
    ...connectedAccounts.accounts[0],
    enabledCalendarCount: 0,
    status: "healthy",
    calendars: connectedAccounts.accounts[0]!.calendars.map((calendar) => ({
      ...calendar,
      selected: false,
      status: "healthy"
    }))
  };
  await settingsPage.route("**/api/integrations/calendar/accounts", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...connectedAccounts,
        projectionEpoch: oldEpoch,
        accounts: [connectedAccounts.accounts[0]]
      })
    });
  });
  await settingsPage.route(
    "**/api/integrations/calendar/accounts/calendar_account_work/calendars",
    async (route) => {
      expect(route.request().method()).toBe("PATCH");
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ projectionEpoch: currentEpoch, account: disabledAccount })
      });
    }
  );
  await settingsPage.goto(`${APP_URL}/settings/integrations`);
  const primaryCalendar = settingsPage.getByRole("checkbox", { name: /Work/ });
  await primaryCalendar.uncheck();
  await expect(primaryCalendar).not.toBeChecked();
  await expect(settingsPage.getByText("Work disabled for work@example.com.")).toBeVisible();

  releaseResponse();
  await expect(page.getByText("Removed private appointment")).toHaveCount(0);
  await expect(
    page.getByText("Calendar events could not be loaded. Your tasks are unaffected.")
  ).toBeVisible();
  await settingsPage.close();
});

test("returns focus to the initiating action after Connect or Add is cancelled", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop keyboard reference covers both provider-owned cancellation returns."
  );
  let accountsPayload: typeof connectedAccounts = { ...connectedAccounts, accounts: [] };
  await page.route("**/api/integrations/calendar/accounts", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(accountsPayload)
    });
  });

  await page.goto(`${APP_URL}/settings/integrations?calendarOutcome=cancelled`);
  await expect(page.getByText(/connection was cancelled/i)).toBeVisible();
  await expect(page.getByText(/read-only access to your calendar list and events/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Connect Google Calendar" })).toBeFocused();

  accountsPayload = connectedAccounts;
  await page.goto(`${APP_URL}/settings/integrations?calendarOutcome=cancelled`);
  await expect(page.getByText(/connection was cancelled/i)).toBeVisible();
  await expect(page.getByRole("button", { name: "Add another account" })).toBeFocused();
});

test("returns a generic reconnect callback failure to the affected account action", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop keyboard reference covers account-scoped reconnect recovery."
  );
  const reconnectAccount = {
    ...connectedAccounts.accounts[0]!,
    status: "reconnect_required" as const,
    calendars: connectedAccounts.accounts[0]!.calendars.map((calendar) => ({
      ...calendar,
      status: "reconnect_required" as const
    }))
  };
  await routeCalendarAccounts(page, {
    ...connectedAccounts,
    accounts: [reconnectAccount, connectedAccounts.accounts[1]!]
  });

  await page.goto(
    `${APP_URL}/settings/integrations?calendarOutcome=error&account=calendar_account_work`
  );
  await expect(page.getByText(/Reconnect asks Google to restore/)).toBeVisible();
  await expect(page.getByRole("link", { name: /Privacy notice/ })).toHaveAttribute(
    "href",
    `${WEB_URL}/privacy`
  );
  await expect(
    page.getByText(
      "Google Calendar could not reconnect. Existing accounts were not changed. Try again in a few minutes."
    )
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Manage work@example.com" })).toBeFocused();
  await page.getByRole("button", { name: "Manage work@example.com" }).click();
  await expect(page.getByRole("menuitem", { name: "Reconnect account" })).toBeVisible();
});

test("explains an account with no readable calendars and offers the smallest recovery", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop reference covers the no-readable-calendar recovery branch."
  );
  const noReadableCalendarsAccount = {
    ...connectedAccounts.accounts[0]!,
    primaryCalendarLabel: null,
    enabledCalendarCount: 0,
    status: "reconnect_required" as const,
    lastConfirmedAt: null,
    calendars: []
  };
  await routeCalendarAccounts(page, {
    ...connectedAccounts,
    accounts: [noReadableCalendarsAccount]
  });

  await page.goto(
    `${APP_URL}/settings/integrations?calendarOutcome=connected&account=calendar_account_work`
  );
  const workHeading = page.getByRole("heading", { level: 5, name: "work@example.com" });
  await expect(workHeading).toBeFocused();
  await expect(
    page.getByText("No readable calendars are available for this account yet.")
  ).toBeVisible();
  await expect(page.getByText("Reconnect this account to refresh the list.")).toBeVisible();
  await page.getByRole("button", { name: "Manage work@example.com" }).click();
  await expect(page.getByRole("menuitem", { name: "Reconnect account" })).toBeVisible();
});

test("rolls back a failed calendar choice and keeps recovery focus on its checkbox", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop keyboard reference covers immediate selection rollback."
  );
  await routeCalendarAccounts(page, connectedAccounts);
  await page.route(
    "**/api/integrations/calendar/accounts/calendar_account_work/calendars",
    async (route) => {
      expect(route.request().method()).toBe("PATCH");
      expect(route.request().postDataJSON()).toEqual({
        calendarId: "calendar_work_shared",
        selected: true
      });
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "provider_error" })
      });
    }
  );

  await page.goto(`${APP_URL}/settings/integrations`);
  const sharedCalendar = page.getByRole("checkbox", { name: "Shared launches" });
  await sharedCalendar.click();

  await expect(sharedCalendar).not.toBeChecked();
  await expect(sharedCalendar).toBeFocused();
  await expect(sharedCalendar).toHaveAttribute("aria-invalid", "true");
  await expect(
    page.getByText("Shared launches could not be fully updated. Reload and try again.")
  ).toBeVisible();
});

test("preserves focus and recovery through disconnect cancellation, failure, and remote uncertainty", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop keyboard reference covers the destructive account journey."
  );
  await routeCalendarAccounts(page, connectedAccounts);
  let disconnectShouldFail = true;
  await page.route("**/api/integrations/calendar/accounts/calendar_account_work", async (route) => {
    expect(route.request().method()).toBe("DELETE");
    if (disconnectShouldFail) {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "local_cleanup_failed" })
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        projectionEpoch: "2:00000000-0000-4000-8000-000000000302",
        remoteRevocation: "unconfirmed"
      })
    });
  });

  await page.goto(`${APP_URL}/settings/integrations`);
  const disconnectTrigger = page.getByRole("button", { name: "Manage work@example.com" });
  await disconnectTrigger.click();
  await page.getByRole("menuitem", { name: "Disconnect account" }).click();
  let dialog = page.getByRole("dialog", { name: "Disconnect work@example.com?" });
  await dialog.getByRole("button", { name: "Keep connected" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(disconnectTrigger).toBeFocused();

  await disconnectTrigger.click();
  await page.getByRole("menuitem", { name: "Disconnect account" }).click();
  dialog = page.getByRole("dialog", { name: "Disconnect work@example.com?" });
  await dialog.getByRole("button", { name: "Disconnect account" }).click();
  const retry = dialog.getByRole("button", { name: "Try disconnecting again" });
  await expect(retry).toBeFocused();
  await expect(page.locator("h5", { hasText: "work@example.com" })).toHaveCount(1);

  disconnectShouldFail = false;
  await retry.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 5, name: "personal@example.com" })).toBeFocused();
  const revocationStatus = page
    .getByRole("status")
    .filter({ hasText: /Google did not confirm remote revocation/i });
  await expect(revocationStatus).toContainText("work@example.com");
  await expect(revocationStatus.getByRole("link", { name: /Google Account/ })).toHaveAttribute(
    "href",
    "https://myaccount.google.com/permissions"
  );
});

test("keeps Settings and mobile Plan usable at 375 px", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-mobile-375",
    "The 375 px Chromium project is the responsive interaction reference."
  );
  const responsiveAccounts = {
    ...connectedAccounts,
    accounts: [
      {
        ...connectedAccounts.accounts[0]!,
        email: "calendar-planning-work-account@example.com",
        primaryCalendarLabel: "Product launches and partner planning",
        calendars: connectedAccounts.accounts[0]!.calendars.map((calendar, index) => ({
          ...calendar,
          label:
            index === 0
              ? "Product launches and partner planning"
              : "Shared launches across product and customer teams"
        }))
      },
      connectedAccounts.accounts[1]!
    ]
  };
  await routeCalendarAccounts(page, responsiveAccounts);
  await page.route("**/api/calendar/events**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(calendarEvents)
    });
  });

  await page.goto(`${APP_URL}/settings/integrations`);
  await expectNoDocumentOverflow(page);
  await expect(page.getByRole("heading", { level: 4, name: "Connected accounts" })).toHaveCount(0);
  const accountSelector = page.getByRole("combobox", { name: "Calendar account" });
  await expect(accountSelector.locator('img[src="/providers/google-calendar.svg"]')).toBeVisible();
  await accountSelector.click();
  const personalOption = page.getByRole("option", { name: "personal@example.com" });
  await expect(personalOption.locator('img[src="/providers/google-calendar.svg"]')).toBeVisible();
  await personalOption.click();
  await expect(page.getByRole("heading", { level: 5, name: "personal@example.com" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Manage personal@example.com" })).toBeVisible();

  const integrationActions = page
    .getByRole("heading", { level: 2, name: "Integrations" })
    .locator("xpath=ancestor::section[1]")
    .getByRole("button");
  for (const action of await integrationActions.all()) {
    const box = await action.boundingBox();
    expect(box, (await action.getAttribute("aria-label")) ?? undefined).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  const add = page.getByRole("button", { name: "Add another account" });
  const [addBox, addContainerBox] = await Promise.all([
    add.boundingBox(),
    add.locator("xpath=parent::*").boundingBox()
  ]);
  expect(addBox).not.toBeNull();
  expect(addContainerBox).not.toBeNull();
  expect(Math.abs(addBox!.width - addContainerBox!.width)).toBeLessThanOrEqual(1);

  await gotoPlanner(page);
  const staleSessionNotification = page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "This offline capture session is no longer active." });
  await expect(staleSessionNotification).toHaveCount(0);
  const mobileEventCard = page.locator(
    `[data-calendar-event-id="${calendarEvents.events[0]!.id}"]`
  );
  await expect(mobileEventCard).toBeVisible();
  for (const action of await mobileEventCard.getByRole("button").all()) {
    const box = await action.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  await expectNoDocumentOverflow(page);
  await page
    .locator("[data-mobile-planner-actions]")
    .getByRole("button", { name: "Plan Monday, July 27, 2026" })
    .click();
  const fullPlan = page.locator('[data-day-timeline-variant="full"]');
  await expect(fullPlan).toBeVisible();
  await expectNoDocumentOverflow(page);
  const eventLink = fullPlan.getByRole("link", {
    name: "Open Partner planning call in Google Calendar"
  });
  await eventLink.scrollIntoViewIfNeeded();
  const eventLinkBox = await eventLink.boundingBox();
  expect(eventLinkBox).not.toBeNull();
  expect(eventLinkBox!.width).toBeGreaterThanOrEqual(44);
  expect(eventLinkBox!.height).toBeGreaterThanOrEqual(44);
});

test("wraps integration configuration at a 200 percent desktop zoom equivalent", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "The Chromium desktop reference verifies the CSS viewport produced by 200 percent zoom."
  );
  // A 1280 px browser viewport exposes 640 CSS pixels at 200% browser zoom.
  await page.setViewportSize({ width: 640, height: 400 });
  await routeCalendarAccounts(page, connectedAccounts);

  await page.goto(`${APP_URL}/settings/integrations`);
  await expectNoDocumentOverflow(page);
  await expect(
    page.getByText("Show events beside your tasks. Uredan cannot change Google Calendar.")
  ).toBeVisible();
  await expect(page.getByText(/advertising or general AI model training/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Add another account" })).toBeVisible();
});

test("keeps dense short-event links fully hit-testable at minimum Timeline zoom", async ({
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One Chromium reference covers exact pointer hit testing and task-control z-order."
  );
  await page.clock.setFixedTime(new Date("2026-07-27T09:00:00.000Z"));
  await page.route("**/api/calendar/events**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(denseCalendarEvents)
    });
  });

  await gotoPlanner(page);
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  const panel = page.getByRole("complementary", { name: /Timeline for/ });
  await panel.getByRole("button", { name: "Zoom out timeline" }).click();
  await expect(panel.getByLabel("Timeline zoom 0.75 times")).toHaveText("0.75×");

  const firstEvent = panel.locator('[data-calendar-event-kind="timed"]').first();
  await firstEvent.scrollIntoViewIfNeeded();
  await expect(firstEvent).toContainText("Work · work@example.com");
  const links = panel.getByRole("link", { name: /Open Dense overlap \d in Google Calendar/ });
  await expect(links).toHaveCount(3);
  for (const link of await links.all()) {
    const box = await link.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(
      await link.evaluate((element) => {
        const rectangle = element.getBoundingClientRect();
        const center = document.elementFromPoint(
          rectangle.left + rectangle.width / 2,
          rectangle.top + rectangle.height / 2
        );
        return center?.closest("a") === element;
      })
    ).toBe(true);
  }

  const [linkBox, resizeBox] = await Promise.all([
    links.first().boundingBox(),
    panel.getByRole("button", { name: /Resize Review launch notes/ }).boundingBox()
  ]);
  expect(linkBox).not.toBeNull();
  expect(resizeBox).not.toBeNull();
  const rectanglesOverlap =
    linkBox!.x < resizeBox!.x + resizeBox!.width &&
    linkBox!.x + linkBox!.width > resizeBox!.x &&
    linkBox!.y < resizeBox!.y + resizeBox!.height &&
    linkBox!.y + linkBox!.height > resizeBox!.y;
  expect(rectanglesOverlap).toBe(false);
});
