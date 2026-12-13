/**
 * Anchor-based ordering for small, numerically keyed sibling sets: Lists, labels, and saved
 * views (ADR 0055, "Ordering keys"). A move names the sibling it follows (`afterId`) and the
 * sibling it precedes (`beforeId`), as task placement does. The server places the entity
 * between its anchors' current positions and computes the canonical key as their midpoint;
 * when no key fits, it renumbers the sibling set in the same transaction.
 */

/** The key step of a renumbered sibling set, the same step whole-set reorders use. */
export const ANCHORED_ORDER_STEP = 1024;

/** Below this gap a midpoint is no longer useful, so the sibling set is renumbered. */
const MINIMUM_FRACTIONAL_GAP = 1e-6;

export type AnchoredSibling = { id: string; sortKey: number };

export type OrderAnchors = {
  /** The sibling the entity follows, or null when it moved to the start. */
  afterId: string | null;
  /** The sibling the entity precedes, or null when it moved to the end. */
  beforeId: string | null;
};

/**
 * Where an entity goes among `siblings` (in order, without the entity itself). A missing
 * anchor falls back to the other anchor, then to the edge the move named, then to the end
 * (the LF-39 rule task placement uses):
 *
 * 1. right after `afterId` when it is still a sibling;
 * 2. otherwise right before `beforeId` when it is still a sibling;
 * 3. otherwise the start, when the move named no `afterId` (it moved to the start);
 * 4. otherwise the end.
 */
export function anchoredIndex(
  siblings: readonly Pick<AnchoredSibling, "id">[],
  anchors: OrderAnchors
): number {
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
 * The key for an entity inserted at `index` of `siblings`, or null when no key fits strictly
 * between its neighbours and the set must be renumbered. Integer keys (labels) take integer
 * midpoints only.
 */
export function sortKeyAt(
  siblings: readonly Pick<AnchoredSibling, "sortKey">[],
  index: number,
  options: { integer?: boolean } = {}
): number | null {
  const previous = siblings[index - 1]?.sortKey;
  const next = siblings[index]?.sortKey;
  if (previous === undefined && next === undefined) return ANCHORED_ORDER_STEP;
  if (previous === undefined) return next! - ANCHORED_ORDER_STEP;
  if (next === undefined) return previous + ANCHORED_ORDER_STEP;
  const midpoint = options.integer
    ? Math.floor((previous + next) / 2)
    : previous + (next - previous) / 2;
  if (!(previous < midpoint && midpoint < next)) return null;
  if (!options.integer && next - previous < MINIMUM_FRACTIONAL_GAP) return null;
  return midpoint;
}

/** Evenly spaced keys for `orderedIds`, in order, as a renumbered sibling set. */
export function renumberedSortKeys(orderedIds: readonly string[]): Map<string, number> {
  return new Map(orderedIds.map((id, index) => [id, (index + 1) * ANCHORED_ORDER_STEP]));
}

/**
 * Whether an entity whose key is `sortKey` already sits at `index` of `siblings` (in order,
 * without the entity), so a move there changes nothing.
 */
export function alreadyAtIndex(
  siblings: readonly Pick<AnchoredSibling, "sortKey">[],
  index: number,
  sortKey: number
): boolean {
  const previous = siblings[index - 1]?.sortKey;
  const next = siblings[index]?.sortKey;
  return (previous === undefined || previous < sortKey) && (next === undefined || sortKey < next);
}

/**
 * The canonical keys after moving `entityId` to `index` of `siblings`: the entity's midpoint
 * key alone, or every sibling's renumbered key when no midpoint fits.
 */
export function anchoredSortKeys(
  siblings: readonly AnchoredSibling[],
  entityId: string,
  index: number,
  options: { integer?: boolean } = {}
): Map<string, number> {
  const key = sortKeyAt(siblings, index, options);
  if (key !== null) return new Map([[entityId, key]]);
  const ordered = siblings.map(({ id }) => id);
  ordered.splice(index, 0, entityId);
  return renumberedSortKeys(ordered);
}
