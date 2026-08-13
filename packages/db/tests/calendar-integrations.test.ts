import { describe, expect, it } from "vitest";

import {
  CALENDAR_MAINTENANCE_BATCH_LIMIT,
  CALENDAR_MAINTENANCE_STALE_SOURCE_LIMIT,
  CALENDAR_OWNER_EVENT_LIMIT,
  CALENDAR_OWNER_OBSERVATION_LIMIT,
  CALENDAR_PROJECTION_ROW_LIMIT,
  CALENDAR_PROJECTION_UTF8_BYTE_LIMIT,
  CALENDAR_RETENTION_PURGE_HEADROOM_MILLISECONDS,
  CALENDAR_SOURCE_EVENT_LIMIT,
  CALENDAR_SOURCE_OBSERVATION_LIMIT,
  CalendarConnectionOwnershipConflictError,
  calendarExternalIdHash,
  createCalendarIntegrationRepositories
} from "../src";

describe("calendar integration inputs", () => {
  it("uses purpose-separated stable external identity hashes", () => {
    expect(calendarExternalIdHash("calendar", "shared@example.com")).toMatch(/^[a-f0-9]{64}$/);
    expect(calendarExternalIdHash("calendar", "shared@example.com")).toBe(
      calendarExternalIdHash("calendar", "shared@example.com")
    );
    expect(calendarExternalIdHash("event", "shared@example.com")).not.toBe(
      calendarExternalIdHash("calendar", "shared@example.com")
    );
  });

  it("keeps cross-owner provider identity conflicts privacy-safe", () => {
    expect(new CalendarConnectionOwnershipConflictError().message).toBe(
      "This calendar account could not be connected."
    );
  });

  it("exposes bounded repositories for each calendar subdomain", () => {
    const repositories = createCalendarIntegrationRepositories({} as never);

    expect(Object.keys(repositories).sort()).toEqual([
      "connections",
      "maintenance",
      "oauth",
      "projections",
      "sync",
      "watches"
    ]);
    expect(repositories.connections.listConnections).toBeTypeOf("function");
    expect(repositories.oauth.createOAuthTransaction).toBeTypeOf("function");
    expect(repositories.sync.upsertObservationPage).toBeTypeOf("function");
    expect(repositories.watches.saveWatchChannel).toBeTypeOf("function");
    expect(repositories.projections.listEvents).toBeTypeOf("function");
  });

  it("keeps calendar capacity and maintenance budgets explicit and internally consistent", () => {
    expect({
      projectionRows: CALENDAR_PROJECTION_ROW_LIMIT,
      projectionBytes: CALENDAR_PROJECTION_UTF8_BYTE_LIMIT,
      ownerEvents: CALENDAR_OWNER_EVENT_LIMIT,
      ownerObservations: CALENDAR_OWNER_OBSERVATION_LIMIT,
      sourceEvents: CALENDAR_SOURCE_EVENT_LIMIT,
      sourceObservations: CALENDAR_SOURCE_OBSERVATION_LIMIT,
      maintenanceRows: CALENDAR_MAINTENANCE_BATCH_LIMIT,
      maintenanceSources: CALENDAR_MAINTENANCE_STALE_SOURCE_LIMIT,
      retentionHeadroom: CALENDAR_RETENTION_PURGE_HEADROOM_MILLISECONDS
    }).toEqual({
      projectionRows: 5_000,
      projectionBytes: 2 * 1_024 * 1_024,
      ownerEvents: 100_000,
      ownerObservations: 500_000,
      sourceEvents: 15_000,
      sourceObservations: 30_000,
      maintenanceRows: 1_000,
      maintenanceSources: 3,
      retentionHeadroom: 0
    });
    expect(CALENDAR_SOURCE_OBSERVATION_LIMIT).toBe(CALENDAR_SOURCE_EVENT_LIMIT * 2);
    expect(CALENDAR_SOURCE_OBSERVATION_LIMIT * CALENDAR_MAINTENANCE_STALE_SOURCE_LIMIT).toBe(
      90_000
    );
    expect(CALENDAR_OWNER_OBSERVATION_LIMIT).toBeGreaterThan(CALENDAR_OWNER_EVENT_LIMIT * 2);
  });
});
