import { z } from "zod";

import {
  createTaskIntegrationSourceDetachV2Intent,
  detachTaskIntegrationSourceV2,
  TaskIntegrationSourceDetachError,
  taskIntegrationSourceDetachV2ClientOutputSchema,
  type TaskIntegrationSourceDetachV2Intent,
  type TaskIntegrationSourceDetachV2Result
} from "./task-integration-source-detach-client";

type Phase = "queued" | "committing" | "unknown" | "rejected" | "confirmed";
export type TaskSourceUnlinkOperation = Readonly<{
  intent: TaskIntegrationSourceDetachV2Intent;
  phase: Phase;
  hadUnknownResult: boolean;
  error: Readonly<{ message: string; status: number | null; retryAfterSeconds?: number }> | null;
}>;
export type TaskSourceUnlinkEvent = "updated" | "undone" | "canceled" | "confirmed";
export type TaskSourceUnlinkNotice = Readonly<{
  ownerId: string;
  taskId: string;
  linkId: string;
  /** Provider name for presentation only; never part of mutation authority. */
  sourceLabel: string;
}> &
  (
    | { kind: "undo"; undo(): boolean }
    | { kind: "dismiss" }
    | { kind: "offline_cancel" }
    | { kind: "rejected" }
    | { kind: "unknown" }
  );
type Dispatch = (
  intent: TaskIntegrationSourceDetachV2Intent
) => Promise<TaskIntegrationSourceDetachV2Result>;
type Record = {
  key: string;
  ownerId: string;
  operation: TaskSourceUnlinkOperation;
  dispatch: Dispatch;
  sourceLabel: string;
  timer: ReturnType<typeof setTimeout> | null;
  request: Promise<void> | null;
};
type Listener = (event: TaskSourceUnlinkEvent, linkId: string) => void;
type OwnerListener = (event: {
  event: TaskSourceUnlinkEvent;
  taskId: string;
  linkId: string;
}) => void;
const empty: readonly TaskSourceUnlinkOperation[] = Object.freeze([]);
const ownerSchema = z.uuid().transform((value) => value.toLowerCase());
const key = (ownerId: string, taskId: string) => `${ownerId.toLowerCase()}:${taskId.toLowerCase()}`;

/** In-memory original intents, independent of inspector/route lifetime. No task content is stored. */
export function createTaskSourceUnlinkCoordinator(
  options: {
    dispatch?: Dispatch;
    online?: () => boolean;
    notify?: (notice: TaskSourceUnlinkNotice) => void;
  } = {}
) {
  const records = new Map<string, Record>();
  const listeners = new Map<string, Set<Listener>>();
  const ownerListeners = new Map<string, Set<OwnerListener>>();
  const snapshots = new Map<string, readonly TaskSourceUnlinkOperation[]>();
  const dispatch = options.dispatch ?? detachTaskIntegrationSourceV2;
  const online =
    options.online ?? (() => typeof navigator === "undefined" || navigator.onLine !== false);
  const notify = options.notify ?? (() => undefined);
  let activeOwner: string | null = null;

  function safeNotify(value: TaskSourceUnlinkNotice) {
    try {
      notify(value);
    } catch {
      // Presentation failure never changes receipt authority or repeats a mutation.
    }
  }

  function publish(record: Record, event: TaskSourceUnlinkEvent = "updated") {
    const scope = key(record.ownerId, record.operation.intent.taskId);
    const operations = [...records.values()]
      .filter((candidate) => key(candidate.ownerId, candidate.operation.intent.taskId) === scope)
      .map((candidate) => candidate.operation);
    snapshots.set(scope, operations.length ? Object.freeze(operations) : empty);
    for (const listener of listeners.get(scope) ?? []) {
      try {
        listener(event, record.operation.intent.linkId);
      } catch {
        // One disposed/failed presentation cannot prevent other scoped subscribers.
      }
    }
    for (const listener of ownerListeners.get(record.ownerId) ?? []) {
      try {
        listener({
          event,
          taskId: record.operation.intent.taskId,
          linkId: record.operation.intent.linkId
        });
      } catch {
        // Background host refresh cannot alter mutation authority.
      }
    }
  }
  function notice(record: Record, kind: Exclude<TaskSourceUnlinkNotice["kind"], "undo">) {
    if (activeOwner !== record.ownerId) return;
    safeNotify({
      ownerId: record.ownerId,
      taskId: record.operation.intent.taskId,
      linkId: record.operation.intent.linkId,
      sourceLabel: record.sourceLabel,
      kind
    });
  }
  function remove(record: Record, event: TaskSourceUnlinkEvent) {
    if (records.get(record.key) !== record) return;
    if (record.timer !== null) clearTimeout(record.timer);
    record.timer = null;
    records.delete(record.key);
    notice(record, "dismiss");
    publish(record, event);
  }
  function undo(record: Record): boolean {
    if (records.get(record.key) !== record || record.operation.phase !== "queued") return false;
    remove(record, "undone");
    return true;
  }
  function update(record: Record, changes: Partial<TaskSourceUnlinkOperation>) {
    record.operation = Object.freeze({ ...record.operation, ...changes });
    publish(record);
  }
  function commit(record: Record): Promise<void> {
    if (records.get(record.key) !== record || record.operation.phase === "confirmed")
      return Promise.resolve();
    if (record.request) return record.request;
    if (!online()) {
      if (record.operation.phase === "queued") {
        remove(record, "canceled");
        notice(record, "offline_cancel");
      }
      return Promise.resolve();
    }
    record.timer = null;
    record.operation = Object.freeze({ ...record.operation, phase: "committing", error: null });
    // Defer dispatch one microtask so a synchronous transport failure cannot
    // strand the single-flight promise or make a subscriber re-enter dispatch.
    record.request = Promise.resolve()
      .then(() => record.dispatch(record.operation.intent))
      .then((value) => {
        const result = taskIntegrationSourceDetachV2ClientOutputSchema.safeParse(value);
        if (
          !result.success ||
          result.data.taskId.toLowerCase() !== record.operation.intent.taskId.toLowerCase() ||
          result.data.linkId.toLowerCase() !== record.operation.intent.linkId.toLowerCase()
        )
          throw new TaskIntegrationSourceDetachError("unknown");
        return result.data;
      })
      .then(
        () => {
          if (records.get(record.key) !== record) return;
          record.operation = Object.freeze({
            ...record.operation,
            phase: "confirmed",
            error: null
          });
          notice(record, "dismiss");
          publish(record, "confirmed");
          // An unmounted reader has no stale projection to overlay; future readers
          // start with an authoritative GET after this acknowledged commit.
          if (!listeners.get(key(record.ownerId, record.operation.intent.taskId))?.size)
            remove(record, "updated");
        },
        (error: unknown) => {
          if (records.get(record.key) !== record) return;
          const safe =
            error instanceof TaskIntegrationSourceDetachError
              ? error
              : new TaskIntegrationSourceDetachError("unknown");
          const unknown = record.operation.hadUnknownResult || safe.kind === "unknown";
          update(record, {
            phase: unknown ? "unknown" : "rejected",
            hadUnknownResult: unknown,
            error: Object.freeze({
              message: unknown
                ? "The unlink result could not be confirmed. Retry the same unlink to check it."
                : safe.message,
              status: safe.status,
              retryAfterSeconds: safe.retryAfterSeconds
            })
          });
          if (
            listeners.get(key(record.ownerId, record.operation.intent.taskId))?.size ||
            ownerListeners.get(record.ownerId)?.size
          )
            notice(record, unknown ? "unknown" : "rejected");
          if (
            !unknown &&
            !listeners.get(key(record.ownerId, record.operation.intent.taskId))?.size &&
            !ownerListeners.get(record.ownerId)?.size
          )
            remove(record, "updated");
        }
      )
      .finally(() => {
        record.request = null;
      });
    notice(record, "dismiss");
    publish(record);
    return record.request;
  }

  return {
    subscribeOwner(ownerId: string, listener: OwnerListener) {
      const owner = ownerSchema.parse(ownerId);
      const group = ownerListeners.get(owner) ?? new Set<OwnerListener>();
      group.add(listener);
      ownerListeners.set(owner, group);
      return () => {
        group.delete(listener);
        if (group.size) return;
        ownerListeners.delete(owner);
        for (const record of [...records.values()]) {
          if (
            record.ownerId === owner &&
            record.operation.phase === "rejected" &&
            !listeners.get(key(owner, record.operation.intent.taskId))?.size
          )
            remove(record, "updated");
        }
      };
    },
    activateOwner(ownerId: string | null) {
      const owner = ownerId === null ? null : ownerSchema.parse(ownerId);
      if (activeOwner === owner) return;
      for (const record of [...records.values()]) {
        if (record.ownerId === owner) continue;
        // Dispatched work is not aborted or described as undone. Its server
        // principal/resource fences remain authoritative; obsolete callbacks stop.
        remove(record, "updated");
      }
      activeOwner = owner;
    },
    subscribe(ownerId: string, taskId: string, listener: Listener) {
      const scope = key(ownerId, taskId);
      const group = listeners.get(scope) ?? new Set<Listener>();
      group.add(listener);
      listeners.set(scope, group);
      return () => {
        group.delete(listener);
        if (group.size) return;
        listeners.delete(scope);
        for (const record of [...records.values()]) {
          if (
            key(record.ownerId, record.operation.intent.taskId) === scope &&
            (record.operation.phase === "confirmed" || record.operation.phase === "rejected")
          )
            remove(record, "updated");
        }
        if (snapshots.get(scope) === empty) snapshots.delete(scope);
      };
    },
    getSnapshot(ownerId: string, taskId: string) {
      return snapshots.get(key(ownerId, taskId)) ?? empty;
    },
    start(
      ownerId: string,
      input: TaskIntegrationSourceDetachV2Intent,
      operationDispatch?: Dispatch,
      sourceLabel = "Linear"
    ): "queued" | "existing" | "limit" | "inactive" {
      const owner = ownerSchema.parse(ownerId);
      if (owner !== activeOwner) return "inactive";
      const intent = createTaskIntegrationSourceDetachV2Intent(input);
      const recordKey = `${key(owner, intent.taskId)}:${intent.linkId.toLowerCase()}`;
      const existing = records.get(recordKey);
      if (existing && existing.operation.phase !== "rejected") return "existing";
      if (existing) remove(existing, "updated");
      if (records.size >= 100) return "limit";
      const record: Record = {
        key: recordKey,
        ownerId: owner,
        operation: Object.freeze({ intent, phase: "queued", hadUnknownResult: false, error: null }),
        dispatch: operationDispatch ?? dispatch,
        sourceLabel,
        timer: null,
        request: null
      };
      records.set(recordKey, record);
      record.timer = setTimeout(() => {
        void commit(record);
      }, 5_500);
      publish(record);
      safeNotify({
        ownerId: owner,
        taskId: intent.taskId,
        linkId: intent.linkId,
        sourceLabel,
        kind: "undo",
        undo: () => undo(record)
      });
      return "queued";
    },
    retry(ownerId: string, taskId: string, linkId: string) {
      if (ownerId.toLowerCase() !== activeOwner) return Promise.resolve();
      const record = records.get(`${key(ownerId, taskId)}:${linkId.toLowerCase()}`);
      return record &&
        (record.operation.phase === "unknown" || record.operation.phase === "committing")
        ? commit(record)
        : Promise.resolve();
    },
    acknowledgeRead(ownerId: string, taskId: string, activeLinkIds: readonly string[]) {
      if (ownerId.toLowerCase() !== activeOwner) return;
      const ids = new Set(activeLinkIds.map((id) => id.toLowerCase()));
      for (const record of [...records.values()]) {
        if (
          key(record.ownerId, record.operation.intent.taskId) !== key(ownerId, taskId) ||
          ids.has(record.operation.intent.linkId.toLowerCase())
        )
          continue;
        // Exact association absence settles the local outcome. Presence alone
        // cannot settle an unknown attempt or trigger another mutation.
        remove(record, record.operation.phase === "confirmed" ? "updated" : "confirmed");
      }
    }
  };
}
