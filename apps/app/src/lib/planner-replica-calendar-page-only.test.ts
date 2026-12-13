import { afterEach } from "vitest";

import {
  createPlannerReplica as createPageReplica,
  describe,
  expect,
  indexedDB,
  it,
  options
} from "./planner-replica-test-support";
import { createPlannerReplica } from "./planner-replica/replica";

/**
 * The calendar range cache belongs to a page's replica (`PlannerPageReplica`), so the Background
 * Sync worker leaves the calendar event schemas out. The drain's replica, built by
 * `createPlannerReplica` in `./planner-replica/replica`, refuses every calendar range call; a
 * page's replica serves them (`planner-replica-calendar.test.ts`).
 */

const databases: string[] = [];
afterEach(async () => {
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

function database(): string {
  const name = `replica-calendar-page-only-${crypto.randomUUID()}`;
  databases.push(name);
  return name;
}

describe("the calendar range cache outside a page", () => {
  it("is refused by the drain's replica", async () => {
    const replica = createPlannerReplica({
      ...options(database()),
      syncLeadership: false,
      retryConflict: null,
      parseEntityMutation: null
    });
    await replica.initialize();
    const refused = "This replica does not cache calendar events.";

    await expect(
      replica.cacheCalendarEventRange({
        startDate: "2026-07-28",
        endDate: "2026-07-28",
        projectionEpoch: "0:00000000-0000-4000-8000-000000000201",
        events: []
      })
    ).rejects.toThrow(refused);
    await expect(replica.loadCalendarEventRange("2026-07-28", "2026-07-28")).rejects.toThrow(
      refused
    );
    await expect(
      replica.reconcileCalendarProjectionEpoch("0:00000000-0000-4000-8000-000000000201")
    ).rejects.toThrow(refused);
    replica.close();
  });

  it("is served by a page's replica", async () => {
    const replica = createPageReplica({ ...options(database()), syncLeadership: false });
    await replica.initialize();

    await expect(replica.loadCalendarEventRange("2026-07-28", "2026-07-28")).resolves.toBeNull();
    replica.close();
  });
});
