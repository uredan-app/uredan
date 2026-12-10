import { isSyncEntityKind, type SyncEntityKind } from "./entity-sync";
import { SYNC_ENTITY_KIND_PATTERN } from "./primitives";

/**
 * Revision-3 request and response headers (ADR 0055, Release B). They carry
 * entity negotiation outside the body, so the request envelope stays the one
 * every deployed server, including a rollback target, validates strictly.
 */

/** The entity kinds a revision-3 browser can apply, comma-separated. */
export const PLANNER_SYNC_ENTITIES_HEADER = "x-uredan-sync-entities";
/**
 * The entity kinds a revision-3 browser still needs to bootstrap. An item is a
 * kind, or a kind with the position its previous snapshot page returned
 * (`kind@revision:afterEntityId`).
 */
export const PLANNER_SYNC_ENTITY_SNAPSHOT_HEADER = "x-uredan-sync-entity-snapshot";
/**
 * The kinds this server accepts now, sent only to revision-3 clients:
 * `v1`, then `entity:<kind>` and `mutation:<kind>` items. A response to a
 * revision-3 request without it means the server rolled back.
 */
export const PLANNER_SYNC_FEATURES_HEADER = "x-uredan-sync-features";
export const PLANNER_SYNC_FEATURES_VERSION = "v1";

const MAX_HEADER_ITEMS = 32;
const REVISION_TOKEN = /^(?:0|[1-9]\d{0,18})$/;
const UUID_TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function headerItems(value: string | null | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length > 0)
    .slice(0, MAX_HEADER_ITEMS);
}

/** Known kinds in first-seen order; unknown or malformed items are ignored. */
export function parseSyncEntityKindsHeader(value: string | null | undefined): SyncEntityKind[] {
  return [...new Set(headerItems(value).filter(isSyncEntityKind))];
}

export type SyncEntitySnapshotPosition = { revision: string; afterEntityId: string };
export type SyncEntitySnapshotRequest = {
  entityKind: SyncEntityKind;
  /** Null starts a new snapshot at the current head. */
  position: SyncEntitySnapshotPosition | null;
};

/** One request per known kind (the first item wins); malformed positions restart that kind. */
export function parseSyncEntitySnapshotHeader(
  value: string | null | undefined
): SyncEntitySnapshotRequest[] {
  const requests = new Map<SyncEntityKind, SyncEntitySnapshotRequest>();
  for (const item of headerItems(value)) {
    const [kind, position] = item.split("@", 2) as [string, string | undefined];
    if (!isSyncEntityKind(kind) || requests.has(kind)) continue;
    const [revision, afterEntityId] = position?.split(":", 2) ?? [];
    requests.set(kind, {
      entityKind: kind,
      position:
        revision !== undefined &&
        afterEntityId !== undefined &&
        REVISION_TOKEN.test(revision) &&
        UUID_TOKEN.test(afterEntityId)
          ? { revision, afterEntityId }
          : null
    });
  }
  return [...requests.values()];
}

export function formatSyncEntitySnapshotItem(
  entityKind: SyncEntityKind,
  position: SyncEntitySnapshotPosition | null
): string {
  return position ? `${entityKind}@${position.revision}:${position.afterEntityId}` : entityKind;
}

export type SyncFeatures = {
  entityKinds: readonly string[];
  mutationKinds: readonly string[];
};

export function formatSyncFeaturesHeader(features: SyncFeatures): string {
  return [
    PLANNER_SYNC_FEATURES_VERSION,
    ...features.entityKinds.map((kind) => `entity:${kind}`),
    ...features.mutationKinds.map((kind) => `mutation:${kind}`)
  ].join(", ");
}

/**
 * Null when the header is absent or of another version: the client then
 * treats every entity kind as unavailable. Unknown items are ignored.
 */
export function parseSyncFeaturesHeader(value: string | null | undefined): SyncFeatures | null {
  const items = value?.split(",").map((item) => item.trim()) ?? [];
  if (items[0] !== PLANNER_SYNC_FEATURES_VERSION) return null;
  const entityKinds = new Set<string>();
  const mutationKinds = new Set<string>();
  for (const item of items.slice(1)) {
    const [scope, kind] = item.split(":", 2);
    if (kind === undefined || !SYNC_ENTITY_KIND_PATTERN.test(kind)) continue;
    if (scope === "entity") entityKinds.add(kind);
    if (scope === "mutation") mutationKinds.add(kind);
  }
  return { entityKinds: [...entityKinds], mutationKinds: [...mutationKinds] };
}
