/**
 * Anchor-based ordering of Lists and labels on this device, as the server orders them (ADR 0055,
 * "Ordering keys"; `packages/db/src/repositories/anchored-order.ts`, which the app cannot import).
 * A move names the sibling it follows (`afterId`) and the sibling it precedes (`beforeId`). The
 * List commands, the replica's label folds, and Review's Retry plans all place an entity with
 * these helpers, so a change shows on this device where the server will put it.
 */

/** The key step of an anchored sibling set, as the server uses it. */
export const ANCHORED_ORDER_STEP = 1024;

export type OrderAnchors = {
  /** The sibling the entity follows, or null when it moved to the start. */
  afterId: string | null;
  /** The sibling the entity precedes, or null when it moved to the end. */
  beforeId: string | null;
};

/**
 * Where an entity goes among `siblings` (in order, without the entity itself), with the server's
 * fallbacks: after `afterId` while it is a sibling, else before `beforeId`, else the start when
 * the move named no `afterId`, else the end.
 */
export function anchoredIndex(siblings: readonly { id: string }[], anchors: OrderAnchors): number {
  if (anchors.afterId !== null) {
    const after = siblings.findIndex(({ id }) => id === anchors.afterId);
    if (after >= 0) return after + 1;
  }
  if (anchors.beforeId !== null) {
    const before = siblings.findIndex(({ id }) => id === anchors.beforeId);
    if (before >= 0) return before;
  }
  if (anchors.afterId === null && anchors.beforeId !== null) return 0;
  return siblings.length;
}

/**
 * A List's provisional key between the keys of its new neighbours (undefined at an edge): it
 * shows the List there on this device until the server's key, computed from the same anchors,
 * arrives.
 */
export function provisionalListSortKey(
  previous: number | undefined,
  next: number | undefined
): number {
  if (previous === undefined && next === undefined) return ANCHORED_ORDER_STEP;
  if (previous === undefined) return next! - ANCHORED_ORDER_STEP;
  if (next === undefined) return previous + ANCHORED_ORDER_STEP;
  return previous + (next - previous) / 2;
}

/** The server's order of sibling Lists: by sort key, then creation, then ID. */
export function listSortOrder(
  left: { id: string; sortKey: number; createdAt: string },
  right: { id: string; sortKey: number; createdAt: string }
): number {
  if (left.sortKey !== right.sortKey) return left.sortKey - right.sortKey;
  const created = Date.parse(left.createdAt) - Date.parse(right.createdAt);
  if (created !== 0) return created;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

/** The server's rule for label name uniqueness and order: trimmed, NFKC, and lower case. */
export function normalizedLabelName(name: string): string {
  return name.trim().normalize("NFKC").toLocaleLowerCase("en-US");
}

/** What the label order reads of a label. */
export type OrderedLabel = { id: string; sortKey: number | null; normalizedName: string };

/**
 * The server's order of a scope's labels (the label repository's `labelSortsBefore`): keyed labels
 * first by key, then by normalized name, then by ID. A label created without a key (every label
 * created online) sorts after the keyed ones.
 */
export function labelSortOrder(left: OrderedLabel, right: OrderedLabel): number {
  return (
    left.sortKey !== right.sortKey
      ? right.sortKey === null || (left.sortKey !== null && left.sortKey < right.sortKey)
      : left.normalizedName !== right.normalizedName
        ? left.normalizedName < right.normalizedName
        : left.id < right.id
  )
    ? -1
    : 1;
}

/**
 * The keys a label move gives its scope, as the server computes them: the moving label's integer
 * midpoint between its new neighbours when every sibling has a key and one fits, else evenly
 * spaced keys for the whole scope in its new order. `siblings` are the scope's active labels in
 * order, without the moving one. Only the labels whose key the move sets are returned.
 */
export function labelMoveSortKeys(
  siblings: readonly OrderedLabel[],
  labelId: string,
  index: number
): Map<string, number> {
  if (siblings.every(({ sortKey }) => sortKey !== null)) {
    const previous = siblings[index - 1]?.sortKey ?? undefined;
    const next = siblings[index]?.sortKey ?? undefined;
    const key =
      previous === undefined && next === undefined
        ? ANCHORED_ORDER_STEP
        : previous === undefined
          ? next! - ANCHORED_ORDER_STEP
          : next === undefined
            ? previous + ANCHORED_ORDER_STEP
            : Math.floor((previous + next) / 2);
    if (previous === undefined || next === undefined || (previous < key && key < next)) {
      return new Map([[labelId, key]]);
    }
  }
  const ordered = siblings.map(({ id }) => id);
  ordered.splice(index, 0, labelId);
  return new Map(ordered.map((id, position) => [id, (position + 1) * ANCHORED_ORDER_STEP]));
}

/**
 * Whether a move to `index` among `siblings` leaves the label where it is, as the server decides:
 * an active label already at that position. An archived label always takes a new key.
 */
export function labelAlreadyAt(
  label: OrderedLabel & { archived: boolean },
  siblings: readonly OrderedLabel[],
  index: number
): boolean {
  if (label.archived) return false;
  const active = [...siblings, label].sort(labelSortOrder);
  return active.findIndex(({ id }) => id === label.id) === index;
}
