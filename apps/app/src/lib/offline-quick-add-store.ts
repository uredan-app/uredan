import type { PlannerTask } from "./planner";
import type {
  PlannerReplica,
  PlannerReplicaCreateInput,
  PlannerReplicaPendingCreate
} from "./planner-replica";

export type OfflineQuickAddStorageErrorCode =
  "indexeddb_unavailable" | "web_crypto_unavailable" | "storage_failed";

export class OfflineQuickAddStorageError extends Error {
  readonly code: OfflineQuickAddStorageErrorCode;
  readonly draft: string | null;

  constructor(
    code: OfflineQuickAddStorageErrorCode,
    message: string,
    options: Readonly<{ draft?: string; cause?: unknown }> = {}
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "OfflineQuickAddStorageError";
    this.code = code;
    this.draft = options.draft ?? null;
  }
}

export class OfflineQuickAddDomainError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "OfflineQuickAddDomainError";
    this.code = code;
  }
}

export type OfflineQuickAddItem = Readonly<{
  id: string;
  mutationId: string;
  title: string;
  createdAt: string;
  attempts: number;
  status: "waiting" | "syncing" | "needs_attention";
  attentionReason: string | null;
}>;

export type OfflineQuickAddSnapshot = Readonly<{
  initialized: boolean;
  online: boolean;
  draining: boolean;
  items: readonly OfflineQuickAddItem[];
  storageError: OfflineQuickAddStorageError | null;
}>;

export const offlineQuickAddServerSnapshot: OfflineQuickAddSnapshot = Object.freeze({
  initialized: false,
  online: true,
  draining: false,
  items: [],
  storageError: null
});

export type OfflineQuickAddReplicaPort = Pick<
  PlannerReplica,
  | "subscribe"
  | "getSnapshot"
  | "initialize"
  | "create"
  | "sync"
  | "resolveConflict"
  | "discardPendingCreate"
>;

export type OfflineQuickAddClipboardPort = Readonly<{
  writeText(value: string): Promise<void>;
}>;

export type OfflineQuickAddStoreOptions = Readonly<{
  replica: OfflineQuickAddReplicaPort;
  authenticatedOnlineBefore: boolean;
  lastKnownCanWrite: boolean;
  clipboard?: OfflineQuickAddClipboardPort;
  online?: boolean;
  onSyncedTask?: (task: PlannerTask) => void;
}>;

export type OfflineQuickAddCaptureResult =
  | Readonly<{ ok: true; item: OfflineQuickAddItem; replayed: false }>
  | Readonly<{
      ok: false;
      draft: string;
      error: OfflineQuickAddStorageError | OfflineQuickAddDomainError;
    }>;

function pendingCreateItem(capture: PlannerReplicaPendingCreate): OfflineQuickAddItem {
  return {
    id: capture.taskId,
    mutationId: capture.mutationId,
    title: capture.title,
    createdAt: capture.createdAt,
    attempts: capture.attempts,
    status: capture.status,
    attentionReason: capture.reason
  };
}

function normalizeStorageError(error: unknown, draft?: string): OfflineQuickAddStorageError {
  if (error instanceof OfflineQuickAddStorageError && draft === undefined) return error;
  const message =
    error instanceof Error && error.message
      ? error.message
      : "Device-local capture storage is unavailable.";
  return new OfflineQuickAddStorageError("storage_failed", message, {
    ...(draft === undefined ? {} : { draft }),
    cause: error
  });
}

export class OfflineQuickAddStore {
  readonly #replica: OfflineQuickAddReplicaPort;
  readonly #clipboard: OfflineQuickAddClipboardPort | undefined;
  readonly #listeners = new Set<() => void>();
  readonly #deleteUndo = new Map<string, PlannerReplicaCreateInput>();
  #authenticatedOnlineBefore: boolean;
  #lastKnownCanWrite: boolean;
  #onSyncedTask: ((task: PlannerTask) => void) | undefined;
  #initializePromise: Promise<void> | null = null;
  #drainPromise: Promise<void> | null = null;
  #unsubscribeReplica: (() => void) | null = null;
  #disposed = false;
  #snapshot: OfflineQuickAddSnapshot;

  constructor(options: OfflineQuickAddStoreOptions) {
    this.#replica = options.replica;
    this.#clipboard = options.clipboard;
    this.#authenticatedOnlineBefore = options.authenticatedOnlineBefore;
    this.#lastKnownCanWrite = options.lastKnownCanWrite;
    this.#onSyncedTask = options.onSyncedTask;
    this.#snapshot = {
      ...offlineQuickAddServerSnapshot,
      online: options.online ?? true
    };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  getSnapshot = (): OfflineQuickAddSnapshot => this.#snapshot;

  setCaptureAuthority(input: {
    authenticatedOnlineBefore: boolean;
    lastKnownCanWrite: boolean;
  }): void {
    if (this.#disposed) return;
    this.#authenticatedOnlineBefore = input.authenticatedOnlineBefore;
    this.#lastKnownCanWrite = input.lastKnownCanWrite;
  }

  setOnSyncedTask(callback: ((task: PlannerTask) => void) | undefined): void {
    if (this.#disposed) return;
    this.#onSyncedTask = callback;
  }

  setOnline(online: boolean): void {
    if (this.#disposed || online === this.#snapshot.online) return;
    this.#publish({ online });
    this.#publishReplicaSnapshot();
    if (online) void this.drain();
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#unsubscribeReplica?.();
    this.#unsubscribeReplica = null;
    this.#onSyncedTask = undefined;
    this.#snapshot = Object.freeze({
      ...this.#snapshot,
      online: false,
      draining: false
    });
    this.#listeners.forEach((listener) => listener());
    this.#listeners.clear();
  }

  async initialize(): Promise<void> {
    this.#requireActive();
    if (this.#snapshot.initialized) return;
    if (this.#initializePromise) return this.#initializePromise;
    this.#initializePromise = this.#initialize();
    try {
      await this.#initializePromise;
    } finally {
      this.#initializePromise = null;
    }
  }

  async #initialize(): Promise<void> {
    try {
      this.#unsubscribeReplica ??= this.#replica.subscribe(() => this.#publishReplicaSnapshot());
      await this.#replica.initialize();
      this.#requireActive();
      this.#publishReplicaSnapshot();
    } catch (error) {
      const normalized = normalizeStorageError(error);
      this.#publish({ storageError: normalized });
      throw normalized;
    }
  }

  async refresh(): Promise<void> {
    await this.initialize();
    this.#requireActive();
    this.#publishReplicaSnapshot();
  }

  async capture(title: string): Promise<OfflineQuickAddCaptureResult> {
    const draft = title;
    try {
      await this.initialize();
      this.#requireActive();
      if (!this.#authenticatedOnlineBefore) {
        throw new OfflineQuickAddDomainError(
          "INVALID_STATE",
          "Offline capture requires a previously authenticated online session."
        );
      }
      if (!this.#lastKnownCanWrite) {
        throw new OfflineQuickAddDomainError(
          "INVALID_STATE",
          "This planner is read-only and cannot save a local capture."
        );
      }
      if (this.#snapshot.online) {
        throw new OfflineQuickAddDomainError(
          "INVALID_STATE",
          "Online Quick Add should use the server-authoritative create path."
        );
      }
      const normalizedTitle = title.trim();
      if (!normalizedTitle) {
        throw new OfflineQuickAddDomainError("INVALID_INPUT", "Enter a task title.");
      }
      const created = await this.#replica.create({
        title: normalizedTitle,
        notes: null,
        plannedMinutes: null,
        priority: "none",
        plannedDate: null,
        backlogWeekStart: null
      });
      this.#publishReplicaSnapshot();
      const item = this.#snapshot.items.find(({ id }) => id === created.id);
      if (!item) {
        throw new OfflineQuickAddStorageError(
          "storage_failed",
          "The local capture could not be verified.",
          { draft }
        );
      }
      return { ok: true, item, replayed: false };
    } catch (error) {
      if (error instanceof OfflineQuickAddDomainError) {
        return { ok: false, draft, error };
      }
      const normalized = normalizeStorageError(error, draft);
      this.#publish({ storageError: normalized });
      return { ok: false, draft, error: normalized };
    }
  }

  drain(): Promise<void> {
    if (this.#disposed || !this.#snapshot.online) return Promise.resolve();
    if (this.#drainPromise) return this.#drainPromise;
    this.#drainPromise = this.#drain();
    return this.#drainPromise.finally(() => {
      this.#drainPromise = null;
    });
  }

  async #drain(): Promise<void> {
    await this.initialize();
    this.#requireActive();
    const before = new Set(this.#snapshot.items.map(({ id }) => id));
    this.#publish({ draining: true });
    try {
      const next = await this.#replica.sync();
      this.#requireActive();
      this.#publishReplicaSnapshot();
      const remaining = new Set(this.#snapshot.items.map(({ id }) => id));
      for (const taskId of before) {
        if (remaining.has(taskId)) continue;
        const task = next.tasks.find(({ id }) => id === taskId);
        if (!task) continue;
        try {
          this.#onSyncedTask?.(task);
        } catch {
          // Presentation callbacks cannot change an acknowledged server mutation.
        }
      }
    } finally {
      this.#publish({ draining: false });
      this.#publishReplicaSnapshot();
    }
  }

  async retry(itemId: string): Promise<void> {
    await this.initialize();
    this.#requireActive();
    const item = this.#snapshot.items.find(({ id }) => id === itemId);
    if (!item) throw new OfflineQuickAddDomainError("NOT_FOUND", "The capture was not found.");
    if (item.status === "needs_attention") {
      const resolved = await this.#replica.resolveConflict(item.mutationId, "retry");
      if (!resolved) {
        throw new OfflineQuickAddDomainError(
          "NOT_FOUND",
          "The capture conflict was no longer available."
        );
      }
      this.#publishReplicaSnapshot();
    }
    if (this.#snapshot.online) await this.drain();
  }

  async delete(itemId: string): Promise<void> {
    await this.initialize();
    this.#requireActive();
    const item = this.#snapshot.items.find(({ id }) => id === itemId);
    if (!item) throw new OfflineQuickAddDomainError("NOT_FOUND", "The capture was not found.");
    if (item.status === "needs_attention") {
      const conflict = this.#replica
        .getSnapshot()
        .conflicts.find(({ mutationId }) => mutationId === item.mutationId);
      if (!conflict || conflict.mutation.kind !== "create") {
        throw new OfflineQuickAddDomainError(
          "NOT_FOUND",
          "The capture conflict was no longer available."
        );
      }
      this.#deleteUndo.set(itemId, {
        ...conflict.mutation.task
      });
      await this.#replica.resolveConflict(item.mutationId, "discard");
    } else {
      const discarded = await this.#replica.discardPendingCreate(itemId);
      if (!discarded) {
        throw new OfflineQuickAddDomainError(
          "NOT_FOUND",
          "The local capture was no longer pending."
        );
      }
      this.#deleteUndo.set(itemId, discarded);
    }
    this.#publishReplicaSnapshot();
  }

  async undoDelete(itemId: string): Promise<void> {
    await this.initialize();
    this.#requireActive();
    const input = this.#deleteUndo.get(itemId);
    if (!input) {
      throw new OfflineQuickAddDomainError("NOT_FOUND", "There is no deletion to undo.");
    }
    await this.#replica.create(input);
    this.#deleteUndo.delete(itemId);
    this.#publishReplicaSnapshot();
  }

  async copy(itemId: string): Promise<string> {
    await this.initialize();
    this.#requireActive();
    const item = this.#snapshot.items.find(({ id }) => id === itemId);
    if (!item) throw new OfflineQuickAddDomainError("NOT_FOUND", "The capture was not found.");
    await this.#clipboard?.writeText(item.title);
    return item.title;
  }

  async copyAll(): Promise<string> {
    await this.initialize();
    this.#requireActive();
    const copy = this.#snapshot.items.map(({ title }) => title).join("\n");
    await this.#clipboard?.writeText(copy);
    return copy;
  }

  #publishReplicaSnapshot(): void {
    if (this.#disposed) return;
    const snapshot = this.#replica.getSnapshot();
    const storageError = snapshot.storageError
      ? new OfflineQuickAddStorageError("storage_failed", snapshot.storageError)
      : null;
    this.#publish({
      initialized: snapshot.initialized,
      items: snapshot.pendingCreates.map(pendingCreateItem),
      storageError
    });
  }

  #requireActive(): void {
    if (this.#disposed) {
      throw new OfflineQuickAddDomainError(
        "CANCELLED",
        "This offline capture session is no longer active."
      );
    }
  }

  #publish(changes: Partial<OfflineQuickAddSnapshot>): void {
    if (this.#disposed) return;
    this.#snapshot = Object.freeze({ ...this.#snapshot, ...changes });
    this.#listeners.forEach((listener) => listener());
  }
}

export function createOfflineQuickAddStore(
  options: OfflineQuickAddStoreOptions
): OfflineQuickAddStore {
  return new OfflineQuickAddStore(options);
}
