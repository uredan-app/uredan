import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import {
  ACCOUNT_EXPORT_FORMAT,
  ACCOUNT_EXPORT_SCHEMA_VERSION,
  ApplicationError,
  alphaAccountAccess,
  accountExportCapabilityRegistry,
  accountExportOutputSchemaV1,
  createAccountExportApplication,
  createTrustedApplicationPrincipal,
  createTrustedBrowserPrincipal,
  createTrustedProviderPrincipal,
  type AccountExportApplicationPorts,
  type AccountExportSnapshot,
  type ApplicationAccessRecord
} from "../src";

const ownerId = "a1000000-0000-4000-8000-000000000001";
const listId = "a2000000-0000-4000-8000-000000000001";
const labelId = "a3000000-0000-4000-8000-000000000001";
const catalogId = "a4000000-0000-4000-8000-000000000001";
const statusId = "a4100000-0000-4000-8000-000000000001";
const viewId = "a5000000-0000-4000-8000-000000000001";
const seriesId = "a6000000-0000-4000-8000-000000000001";
const taskId = "a7000000-0000-4000-8000-000000000001";
const childTaskId = "a7000000-0000-4000-8000-000000000002";
const checklistItemId = "a8000000-0000-4000-8000-000000000001";
const attachmentId = "a9000000-0000-4000-8000-000000000001";
const now = new Date("2026-11-03T09:30:00.000Z");

const goldenDocument = JSON.parse(
  readFileSync(new URL("./fixtures/account-export-v1.json", import.meta.url), "utf8")
) as unknown;

function snapshot(): AccountExportSnapshot {
  return {
    profile: {
      timezone: "Europe/Zagreb",
      locale: "en",
      colorMode: "dark",
      visualTheme: "ocean",
      workingHoursStartMinutes: 540,
      workingHoursEndMinutes: 1020,
      planningIncrementMinutes: 15,
      dailyCapacityMinutes: 360,
      automaticDurationEnabled: true,
      weeklyReviewCompletedWeekStart: "2026-11-02",
      trialStartedAt: "2026-10-01T08:00:00.000Z",
      trialEndsAt: "2026-10-04T08:00:00.000Z",
      createdAt: "2026-10-01T08:00:00.000Z"
    },
    subscription: {
      plan: "annual_eur",
      status: "canceled",
      currentPeriodEnd: "2026-10-30T00:00:00.000Z",
      cancelAtPeriodEnd: true,
      pastDueSince: null
    },
    dailyPlanningSessions: [
      { localDate: "2026-11-03", currentStep: "order", completedAt: "2026-11-03T08:00:00.000Z" }
    ],
    lists: [
      {
        id: listId,
        name: "Home",
        icon: "house",
        colorToken: "teal",
        parentListId: null,
        position: 1,
        archivedAt: null,
        createdAt: "2026-10-02T08:00:00.000Z",
        updatedAt: "2026-10-02T08:00:00.000Z",
        customIcon: null
      }
    ],
    labels: [
      {
        id: labelId,
        listId: null,
        name: "Errand",
        colorToken: "amber",
        icon: null,
        position: 1,
        archivedAt: null,
        createdAt: "2026-10-02T08:00:00.000Z",
        updatedAt: "2026-10-02T08:00:00.000Z",
        customIcon: { contentType: "image/png", contentBase64: "iVBORw0KGgo=" }
      }
    ],
    statusCatalogs: [
      {
        id: catalogId,
        listId: null,
        inherited: false,
        enabled: true,
        assignByDefault: false,
        statuses: [
          {
            id: statusId,
            name: "Doing",
            colorToken: "blue",
            category: "in_progress",
            isDefault: false,
            position: 1
          }
        ]
      }
    ],
    savedViews: [
      {
        id: viewId,
        name: "Errands",
        definition: { labels: [labelId], completed: false },
        position: 1,
        archivedAt: null,
        createdAt: "2026-10-02T08:00:00.000Z",
        updatedAt: "2026-10-02T08:00:00.000Z"
      }
    ],
    recurrenceSeries: [
      {
        id: seriesId,
        status: "active",
        timezone: "Europe/Zagreb",
        anchorKind: "planned_date",
        rule: { frequency: "weekly", interval: 1, weekdays: [2] },
        template: { title: "Water plants" },
        exceptionDates: ["2026-11-10"],
        createdAt: "2026-10-02T08:00:00.000Z",
        updatedAt: "2026-10-02T08:00:00.000Z"
      }
    ],
    tasks: [
      {
        id: taskId,
        title: "Water plants",
        notes: "Balcony first",
        priority: "medium",
        placement: { kind: "date", plannedDate: "2026-11-03" },
        placementPosition: 1,
        listId,
        listPosition: 1,
        plannedMinutes: 15,
        plannedStartMinutes: 480,
        due: { date: "2026-11-04", time: "18:00" },
        statusId,
        labelIds: [labelId],
        completedAt: null,
        rolloverCount: 2,
        trashedAt: null,
        createdAt: "2026-10-27T08:00:00.000Z",
        updatedAt: "2026-11-03T08:00:00.000Z",
        recurrence: { seriesId, anchorDate: "2026-11-03" },
        checklist: [
          {
            id: checklistItemId,
            title: "Refill can",
            completed: true,
            position: 1,
            linkedTaskId: childTaskId
          }
        ],
        reminders: [
          {
            localDate: "2026-11-03",
            localTime: "07:45",
            timezone: "Europe/Zagreb",
            scheduleKind: "exact",
            dueOffsetMinutes: null,
            plannedStartOffsetMinutes: null,
            status: "scheduled",
            resolution: null,
            resolvedAt: null,
            deliveredAt: null,
            createdAt: "2026-11-02T08:00:00.000Z"
          }
        ],
        attachments: [
          {
            id: attachmentId,
            filename: "plants.jpg",
            contentType: "image/jpeg",
            sizeBytes: 2048,
            createdAt: "2026-11-02T08:00:00.000Z"
          }
        ],
        workSessions: [
          {
            provider: "codex",
            clientName: "Codex",
            role: "worker",
            status: "completed",
            referenceUrl: null,
            startedAt: "2026-11-02T09:00:00.000Z",
            finishedAt: "2026-11-02T09:30:00.000Z"
          }
        ],
        sources: [
          { kind: "calendar_event", externalUrl: "https://calendar.google.com/event?eid=abc" },
          {
            kind: "external_work",
            provider: "github",
            resourceType: "issue",
            itemKind: "issue",
            repositoryOwner: "uredan-app",
            repositoryName: "uredan",
            itemNumber: 23,
            title: "Portable export",
            externalUrl: "https://github.com/uredan-app/uredan/issues/23",
            state: "active",
            linkedAt: "2026-10-28T08:00:00.000Z",
            detachedAt: null
          },
          {
            kind: "integration_source",
            provider: "linear",
            resourceType: "issue",
            state: "active",
            linkedAt: "2026-10-29T08:00:00.000Z",
            detachedAt: null
          }
        ]
      },
      {
        id: childTaskId,
        title: "Refill can",
        notes: null,
        priority: "none",
        placement: { kind: "braindump" },
        placementPosition: null,
        listId: null,
        listPosition: null,
        plannedMinutes: null,
        plannedStartMinutes: null,
        due: null,
        statusId: null,
        labelIds: [],
        completedAt: "2026-11-02T10:00:00.000Z",
        rolloverCount: 0,
        trashedAt: "2026-11-02T11:00:00.000Z",
        createdAt: "2026-11-02T08:00:00.000Z",
        updatedAt: "2026-11-02T11:00:00.000Z",
        recurrence: null,
        checklist: [],
        reminders: [],
        attachments: [],
        workSessions: [],
        sources: []
      }
    ]
  };
}

function access(overrides: Partial<ApplicationAccessRecord> = {}): ApplicationAccessRecord {
  return {
    timezone: "Europe/Zagreb",
    canRead: true,
    canWrite: false,
    entitlementState: "read_only",
    entitlementReason: "subscription_inactive",
    expiresAt: new Date("2026-10-30T00:00:00.000Z"),
    ...overrides
  };
}

function application(overrides: Partial<AccountExportApplicationPorts> = {}) {
  const ports: AccountExportApplicationPorts = {
    clock: () => now,
    access: { get: vi.fn(async () => access()) },
    snapshots: { read: vi.fn(async () => snapshot()) },
    ...overrides
  };
  return { ports, application: createAccountExportApplication(ports) };
}

function mcpPrincipal(scopes: ("tasks:read" | "preferences:read" | "tasks:write")[]) {
  return createTrustedApplicationPrincipal({
    subject: ownerId,
    transport: "mcp",
    clientId: "client_export_test",
    scopes
  });
}

async function rejectionCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error instanceof ApplicationError ? error.code : "NON_APPLICATION_ERROR";
  }
}

describe("account export v1", () => {
  it("preserves the frozen free-alpha vocabulary for browser and MCP exports", async () => {
    const { application: service } = application({
      access: { get: vi.fn(async () => alphaAccountAccess("Europe/Zagreb")) }
    });
    for (const principal of [
      createTrustedBrowserPrincipal(ownerId),
      mcpPrincipal(["tasks:read", "preferences:read"])
    ]) {
      const output = await service.exportAccountData(principal, {});
      expect(output.access).toEqual({
        canWrite: true,
        entitlementState: "trialing",
        entitlementReason: "trial",
        expiresAt: null
      });
    }
  });

  it("matches the checked-in golden document, so v1 cannot drift silently", async () => {
    const { application: service } = application();
    const output = await service.exportAccountData(createTrustedBrowserPrincipal(ownerId), {});

    expect(output).toEqual(goldenDocument);
    expect(JSON.parse(JSON.stringify(output))).toEqual(goldenDocument);
    expect(Object.keys(output)).toEqual([
      "format",
      "schemaVersion",
      "exportedAt",
      "access",
      "profile",
      "subscription",
      "dailyPlanningSessions",
      "lists",
      "labels",
      "statusCatalogs",
      "savedViews",
      "recurrenceSeries",
      "tasks"
    ]);
    expect(output.format).toBe(ACCOUNT_EXPORT_FORMAT);
    expect(output.schemaVersion).toBe(ACCOUNT_EXPORT_SCHEMA_VERSION);
  });

  it("reads exactly the principal's owner and never accepts an owner in input", async () => {
    const { application: service, ports } = application();
    await service.exportAccountData(createTrustedBrowserPrincipal(ownerId), {});

    expect(ports.access.get).toHaveBeenCalledWith(ownerId, now);
    expect(ports.snapshots.read).toHaveBeenCalledWith(ownerId);
    expect(
      await rejectionCode(
        service.exportAccountData(createTrustedBrowserPrincipal(ownerId), {
          ownerId: "a1000000-0000-4000-8000-000000000002"
        })
      )
    ).toBe("INVALID_INPUT");
  });

  it("still exports when the planner is read-only after trial or subscription expiry", async () => {
    const { application: service } = application();
    const output = await service.exportAccountData(createTrustedBrowserPrincipal(ownerId), {});

    expect(output.access).toEqual({
      canWrite: false,
      entitlementState: "read_only",
      entitlementReason: "subscription_inactive",
      expiresAt: "2026-10-30T00:00:00.000Z"
    });
    expect(output.tasks).toHaveLength(2);
  });

  it("requires both task and preference read scopes for an MCP principal", async () => {
    const { application: service, ports } = application();

    expect(await rejectionCode(service.exportAccountData(mcpPrincipal(["tasks:read"]), {}))).toBe(
      "PERMISSION_DENIED"
    );
    expect(
      await rejectionCode(service.exportAccountData(mcpPrincipal(["preferences:read"]), {}))
    ).toBe("PERMISSION_DENIED");
    expect(ports.snapshots.read).not.toHaveBeenCalled();

    const output = await service.exportAccountData(
      mcpPrincipal(["tasks:read", "preferences:read"]),
      {}
    );
    expect(output.tasks).toHaveLength(2);
    expect(accountExportCapabilityRegistry["account.export_v1"].mcp).toEqual({
      tool: "account_export_v1",
      scope: "tasks:read",
      additionalScopes: ["preferences:read"]
    });
  });

  it("rejects provider principals and unauthenticated values", async () => {
    const { application: service } = application();
    const provider = createTrustedProviderPrincipal(ownerId, "provider_client", [
      "tasks:read",
      "preferences:read"
    ]);

    expect(await rejectionCode(service.exportAccountData(provider, {}))).toBe("PERMISSION_DENIED");
    expect(await rejectionCode(service.exportAccountData({ subject: ownerId } as never, {}))).toBe(
      "AUTHENTICATION_REQUIRED"
    );
  });

  it("denies an owner whose account cannot be read", async () => {
    const { application: service, ports } = application({
      access: { get: vi.fn(async () => access({ canRead: false })) }
    });

    expect(
      await rejectionCode(service.exportAccountData(createTrustedBrowserPrincipal(ownerId), {}))
    ).toBe("PERMISSION_DENIED");
    expect(ports.snapshots.read).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a subscription payment identifier",
      (value: AccountExportSnapshot) => {
        Object.assign(value.subscription!, { stripeCustomerId: "cus_secret" });
      }
    ],
    [
      "a push-subscription key on the profile",
      (value: AccountExportSnapshot) => {
        Object.assign(value.profile!, { pushAuth: "push-secret" });
      }
    ],
    [
      "an attachment blob path",
      (value: AccountExportSnapshot) => {
        Object.assign(value.tasks[0]!.attachments[0]!, { pathname: "private/owner/plants.jpg" });
      }
    ],
    [
      "a work-session OAuth client",
      (value: AccountExportSnapshot) => {
        Object.assign(value.tasks[0]!.workSessions[0]!, { oauthClientId: "client_secret" });
      }
    ],
    [
      "a provider credential on a source link",
      (value: AccountExportSnapshot) => {
        Object.assign(value.tasks[0]!.sources[2]!, { accessToken: "lin_oauth_secret" });
      }
    ],
    [
      "an internal sync revision",
      (value: AccountExportSnapshot) => {
        Object.assign(value.tasks[0]!, { revision: "42", sortKey: 1024 });
      }
    ]
  ])("fails closed instead of exporting %s", async (_label, addSecret) => {
    const leaked = snapshot();
    addSecret(leaked);
    const { application: service } = application({
      snapshots: { read: vi.fn(async () => leaked) }
    });

    let thrown: unknown;
    try {
      await service.exportAccountData(createTrustedBrowserPrincipal(ownerId), {});
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ApplicationError);
    expect((thrown as ApplicationError).code).toBe("UNAVAILABLE");
    expect(JSON.stringify(thrown)).not.toMatch(/secret|private\/owner|revision/);
    expect((thrown as Error).message).toBe("The account export is temporarily unavailable.");
  });

  it("fails closed when the owner's profile is missing", async () => {
    const { application: service } = application({
      snapshots: { read: vi.fn(async () => ({ ...snapshot(), profile: null })) }
    });

    expect(
      await rejectionCode(service.exportAccountData(createTrustedBrowserPrincipal(ownerId), {}))
    ).toBe("UNAVAILABLE");
  });

  it("exports an empty but valid document for a new owner", async () => {
    const empty: AccountExportSnapshot = {
      ...snapshot(),
      subscription: null,
      dailyPlanningSessions: [],
      lists: [],
      labels: [],
      statusCatalogs: [],
      savedViews: [],
      recurrenceSeries: [],
      tasks: []
    };
    const { application: service } = application({
      snapshots: { read: vi.fn(async () => empty) }
    });
    const output = await service.exportAccountData(createTrustedBrowserPrincipal(ownerId), {});

    expect(accountExportOutputSchemaV1.parse(output)).toEqual(output);
    expect(output.tasks).toEqual([]);
    expect(output.subscription).toBeNull();
  });
});
