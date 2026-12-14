import { afterEach } from "vitest";

import type { ProjectedEntityRecord } from "../planner-replica/entity-projection";
import {
  createPlannerReplica,
  describe,
  expect,
  entitlement,
  indexedDB,
  instant,
  it,
  options,
  vi
} from "../planner-replica-test-support";
import {
  PLANNER_SYNC_SCHEMA_VERSION,
  SYNC_SINGLETON_ENTITY_ID,
  type SyncEntityPayloads
} from "../planner-sync-protocol";
import {
  DEFAULT_PLANNER_PREFERENCES,
  plannerPreferenceValues,
  samePlannerPreferences
} from "./planner-preferences";

/**
 * Planner preferences read from the replica (ADR 0055, Track B step B6, decision D4): the saved
 * values, the server's default for each unset one, and nothing until the kind is advertised.
 */

type Preferences = SyncEntityPayloads["planner-preferences"];

const saved: Preferences = {
  dailyCapacityMinutes: 300,
  workingHoursStartMinutes: 480,
  workingHoursEndMinutes: 960,
  planningIncrementMinutes: 15
};

function record(entity: Preferences): ProjectedEntityRecord<"planner-preferences"> {
  return { id: SYNC_SINGLETON_ENTITY_ID, entity, revision: "3", pending: false };
}

describe("plannerPreferenceValues", () => {
  it("reads the saved values", () => {
    expect(plannerPreferenceValues([record(saved)])).toEqual({
      dailyCapacityMinutes: 300,
      workingHours: { startMinutes: 480, endMinutes: 960 },
      planningIncrementMinutes: 15
    });
  });

  it("takes the server's default for each unset value, and for no row", () => {
    expect(
      plannerPreferenceValues([
        record({
          dailyCapacityMinutes: null,
          workingHoursStartMinutes: 600,
          workingHoursEndMinutes: null,
          planningIncrementMinutes: null
        })
      ])
    ).toEqual({
      dailyCapacityMinutes: 360,
      workingHours: { startMinutes: 600, endMinutes: 1020 },
      planningIncrementMinutes: 5
    });
    expect(plannerPreferenceValues([])).toBe(DEFAULT_PLANNER_PREFERENCES);
  });

  it("keeps a zero capacity, and takes 5 minutes for an increment Planner cannot place on", () => {
    expect(
      plannerPreferenceValues([
        record({ ...saved, dailyCapacityMinutes: 0, planningIncrementMinutes: 7 })
      ])
    ).toMatchObject({ dailyCapacityMinutes: 0, planningIncrementMinutes: 5 });
  });

  it("compares two reads by value", () => {
    const one = plannerPreferenceValues([record(saved)]);
    expect(samePlannerPreferences(one, plannerPreferenceValues([record(saved)]))).toBe(true);
    expect(samePlannerPreferences(one, DEFAULT_PLANNER_PREFERENCES)).toBe(false);
    expect(samePlannerPreferences(one, null)).toBe(false);
    expect(samePlannerPreferences(null, null)).toBe(true);
  });
});

const databases: string[] = [];
afterEach(async () => {
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

function body(values: Record<string, unknown> = {}) {
  return {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    results: [],
    changes: [],
    cursor: "5",
    continuation: null,
    hasMore: false,
    serverNow: instant,
    entitlement,
    ...values
  };
}

/** A replica whose server advertises `advertised` and serves `preferences` as its snapshot. */
async function preferencesReplica(advertised: string) {
  let online = true;
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (!online) throw new TypeError("Failed to fetch");
    const headers = init?.headers as Record<string, string>;
    const reply = headers["x-uredan-sync-entity-snapshot"]
      ? body({
          entitySnapshots: [
            {
              entityKind: "planner-preferences",
              revision: "5",
              entities: [{ entityId: SYNC_SINGLETON_ENTITY_ID, revision: "3", entity: saved }],
              next: null
            }
          ]
        })
      : body();
    return new Response(JSON.stringify(reply), {
      headers: { "content-type": "application/json", "x-uredan-sync-features": advertised }
    });
  });
  const databaseName = `planner-preferences-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const replica = createPlannerReplica(
    options(databaseName, { fetch: fetcher as typeof fetch, syncLeadership: false } as never)
  );
  await replica.initialize();
  await replica.sync();
  await replica.sync();
  return {
    replica,
    goOffline() {
      online = false;
    }
  };
}

describe("the replica's planner preferences", () => {
  it("answer offline with the values of the last snapshot", async () => {
    const { replica, goOffline } = await preferencesReplica("v1, entity:planner-preferences");
    goOffline();
    await replica.sync().catch(() => undefined);
    const records = await replica.readProjectedEntities("planner-preferences");
    expect(records && plannerPreferenceValues(records)).toEqual({
      dailyCapacityMinutes: 300,
      workingHours: { startMinutes: 480, endMinutes: 960 },
      planningIncrementMinutes: 15
    });
  });

  it("answer nothing while the server does not advertise the kind", async () => {
    const { replica } = await preferencesReplica("v1");
    expect(await replica.readProjectedEntities("planner-preferences")).toBeNull();
  });
});
