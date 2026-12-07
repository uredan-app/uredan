import { IDBKeyRange, indexedDB } from "fake-indexeddb";
import { describe, expect, it, vi } from "vitest";

import type { CalendarEventProjection } from "./calendar-events-client";
import { taskProjectionGroups, type PlannerTask } from "./planner";
import { formatPositionKey, positionKeyFromLegacySortKey } from "./planner-position";
import {
  activatePlannerReplicaSession,
  createPlannerReplica,
  loadPlannerReplicaTaskCreationDrafts,
  loadLatestPlannerReplicaBootstrap,
  PLANNER_REPLICA_CALENDAR_EVENT_RANGE_LIMIT,
  purgePlannerReplicaCalendarEventRanges,
  purgePlannerReplica,
  reconcilePlannerReplicaCalendarProjectionEpoch,
  recoverPlannerReplicaSession,
  savePlannerReplicaTaskCreationDraft,
  syncTasksToPlannerTasks,
  type PlannerReplicaBootstrap,
  type PlannerReplicaOptions
} from "./planner-replica";
import {
  PLANNER_SYNC_MAX_REQUEST_BYTES,
  PLANNER_SYNC_SCHEMA_VERSION,
  type PlannerSyncRequest,
  type PlannerSyncResponse,
  type SyncTask
} from "./planner-sync-protocol";

export {
  activatePlannerReplicaSession,
  createPlannerReplica,
  describe,
  expect,
  formatPositionKey,
  IDBKeyRange,
  indexedDB,
  it,
  loadLatestPlannerReplicaBootstrap,
  loadPlannerReplicaTaskCreationDrafts,
  PLANNER_REPLICA_CALENDAR_EVENT_RANGE_LIMIT,
  PLANNER_SYNC_MAX_REQUEST_BYTES,
  PLANNER_SYNC_SCHEMA_VERSION,
  positionKeyFromLegacySortKey,
  purgePlannerReplica,
  purgePlannerReplicaCalendarEventRanges,
  reconcilePlannerReplicaCalendarProjectionEpoch,
  recoverPlannerReplicaSession,
  savePlannerReplicaTaskCreationDraft,
  syncTasksToPlannerTasks,
  taskProjectionGroups,
  vi
};
export type {
  CalendarEventProjection,
  PlannerReplicaBootstrap,
  PlannerReplicaOptions,
  PlannerSyncRequest,
  PlannerSyncResponse,
  PlannerTask,
  SyncTask
};

export const ownerId = "owner-one";
export const instant = "2026-07-28T12:00:00.000Z";
export const calendarProjectionEpochA = "0:00000000-0000-4000-8000-000000000201";
export const calendarProjectionEpochB = "1:00000000-0000-4000-8000-000000000202";
export const calendarProjectionEpochBConflict = "1:00000000-0000-4000-8000-000000000299";
export const calendarProjectionEpochC = "2:00000000-0000-4000-8000-000000000203";
export const entitlement = {
  state: "active" as const,
  canWrite: true,
  writeEndsAt: null
};

export function uuidFactory() {
  let value = 10;
  return () => `00000000-0000-4000-8000-${String(value++).padStart(12, "0")}`;
}

export function task(overrides: Partial<SyncTask> = {}): SyncTask {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    title: "Original",
    notes: null,
    plannedMinutes: null,
    priority: "none",
    plannedDate: "2026-07-28",
    backlogWeekStart: null,
    positionKey: positionKeyFromLegacySortKey(1024),
    completedAt: null,
    rolloverCount: 0,
    version: 0,
    listId: null,
    organizationSortKey: null,
    dueDate: null,
    dueTime: null,
    checklistProgress: null,
    checklistPlannedMinutes: null,
    labels: [],
    workSessions: [],
    recurrenceStatus: null,
    reminder: null,
    revision: "1",
    createdAt: instant,
    updatedAt: instant,
    ...overrides
  };
}

export function seededPlannerTask(overrides: Partial<PlannerTask> = {}): PlannerTask {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    title: "SSR task",
    priority: "none",
    plannedDate: "2026-07-28",
    backlogWeekStart: null,
    completed: false,
    rolloverCount: 0,
    sortKey: 1024,
    ...overrides
  };
}

export function options(
  databaseName: string,
  overrides: Partial<PlannerReplicaOptions> = {}
): PlannerReplicaOptions {
  return {
    ownerId,
    mode: "live",
    databaseName,
    indexedDB,
    IDBKeyRange,
    now: () => new Date(instant),
    randomUUID: uuidFactory(),
    online: () => true,
    retryDelaysMs: [0],
    syncScopeToken: "a".repeat(64),
    sessionVerificationFetch: vi.fn(async () =>
      jsonResponse({ ownerId: overrides.ownerId ?? ownerId })
    ) as typeof fetch,
    entitlement,
    ...overrides
  };
}

export function bootstrap(
  bootstrapOwnerId = ownerId,
  overrides: Partial<PlannerReplicaBootstrap> = {}
): PlannerReplicaBootstrap {
  return {
    schemaVersion: 1,
    user: {
      id: bootstrapOwnerId,
      name: "Uredan User",
      email: `${bootstrapOwnerId}@example.test`,
      avatarUrl: null,
      timeZone: "Europe/Zagreb"
    },
    mode: "mock",
    offlineAccessEndsAt: "2026-08-27T12:00:00.000Z",
    ...overrides
  };
}

export function response(values: Partial<PlannerSyncResponse> = {}): PlannerSyncResponse {
  return {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    results: [],
    changes: [],
    cursor: "1",
    continuation: null,
    hasMore: false,
    serverNow: instant,
    entitlement,
    ...values
  };
}

export function calendarEvent(
  overrides: Partial<CalendarEventProjection> = {}
): CalendarEventProjection {
  return {
    id: "00000000-0000-4000-8000-000000000101",
    provider: "google",
    title: "Calendar focus block",
    visibility: "details",
    interval: {
      kind: "timed",
      startsAt: "2026-07-28T08:00:00.000Z",
      endsAt: "2026-07-28T09:00:00.000Z",
      sourceTimezone: "Europe/Zagreb"
    },
    source: {
      calendarLabel: "Work",
      calendarColor: "#3B82F6",
      accountLabel: "work@example.test",
      availableViaAccounts: 1,
      externalUrl: "https://calendar.google.com/calendar/event?eid=opaque"
    },
    stale: false,
    lastConfirmedAt: instant,
    ...overrides,
    availability: overrides.availability ?? "busy",
    plannerDisposition: overrides.plannerDisposition ?? "visible"
  };
}

export function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
}

/** A transport barrier: requests stay in flight until the test supplies a response. */
export function heldFetch() {
  type HeldRequest = {
    input: RequestInfo | URL;
    init?: RequestInit;
    respond(value: unknown): void;
  };
  const queued: HeldRequest[] = [];
  const waiting: Array<(request: HeldRequest) => void> = [];
  const pending = new Map<HeldRequest, (response: Response) => void>();
  const fetcher = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    return new Promise<Response>((resolve) => {
      const request: HeldRequest = {
        input,
        init,
        respond(value) {
          pending.delete(request);
          resolve(jsonResponse(value));
        }
      };
      pending.set(request, resolve);
      const waiter = waiting.shift();
      if (waiter) waiter(request);
      else queued.push(request);
    });
  });

  return {
    fetch: fetcher as typeof fetch,
    nextRequest(): Promise<HeldRequest> {
      const request = queued.shift();
      return request ? Promise.resolve(request) : new Promise((resolve) => waiting.push(resolve));
    },
    dispose(fallback?: (request: HeldRequest) => unknown) {
      for (const [request, resolve] of pending) {
        resolve(fallback ? jsonResponse(fallback(request)) : new Response(null, { status: 503 }));
      }
      pending.clear();
      queued.length = 0;
    }
  };
}

export async function removeTaskProjectionVersion(databaseName: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(databaseName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction("meta", "readwrite");
      const store = transaction.objectStore("meta");
      const read = store.get(ownerId);
      read.onerror = () => reject(read.error);
      read.onsuccess = () => {
        const { taskProjectionVersion: _taskProjectionVersion, ...legacyMeta } = read.result as {
          taskProjectionVersion?: number;
          [key: string]: unknown;
        };
        store.put(legacyMeta);
      };
      transaction.oncomplete = () => {
        database.close();
        resolve();
      };
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    };
  });
}

/**
 * Replaces one method of one replica table, including the transaction-bound table instances the
 * replica's writes use, until the returned restore function runs. Dexie shares `Table.prototype`
 * across databases, so the replacement applies only to this database's table.
 */
export function stubTableMethod(
  database: object,
  tableName: string,
  method: string,
  replacement: (...args: unknown[]) => unknown
): () => void {
  const prototype = (database as { Table: { prototype: Record<string, unknown> } }).Table.prototype;
  const original = prototype[method] as (...args: unknown[]) => unknown;
  prototype[method] = function (this: { name: string; db: object }, ...args: unknown[]) {
    return this.db === database && this.name === tableName
      ? replacement.apply(this, args)
      : original.apply(this, args);
  };
  return () => {
    prototype[method] = original;
  };
}

/** Records the arguments of one replica table method, including transaction-bound tables. */
export function spyOnTableMethod(
  database: object,
  tableName: string,
  method: string
): { calls: unknown[][]; restore(): void } {
  const prototype = (database as { Table: { prototype: Record<string, unknown> } }).Table.prototype;
  const original = prototype[method] as (...args: unknown[]) => unknown;
  const calls: unknown[][] = [];
  const restore = stubTableMethod(
    database,
    tableName,
    method,
    function (this: unknown, ...args: unknown[]) {
      calls.push(args);
      return original.apply(this, args);
    }
  );
  return { calls, restore };
}
