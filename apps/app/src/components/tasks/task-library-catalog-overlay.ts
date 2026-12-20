/** An item the Tasks sidebar or Planner's pickers show: a List or a label. */
export type ShownCatalogItem = { id: string; version: number };

/** An item as the replica shows it: the server's row with this device's queued changes. */
export type ProjectedCatalogItem = {
  id: string;
  version: number;
  /** The item's latest revision, or null while its create is still queued. */
  revision: string | null;
  /** This device still holds a change to it. */
  pending: boolean;
};

export type CatalogOverlayOptions<Item> = {
  offlineShell: boolean;
  /**
   * Items the replica holds that are not to show, such as archived ones where only active items
   * show (Planner's pickers). The replica still holds them, so the page's copy of one does not
   * stay; an older or unchanged copy is dropped. A newer version on the page wins and shows, as
   * for any item.
   */
  hidden?: (item: Item) => boolean;
};

export type CatalogOverlay<Shown extends ShownCatalogItem, Item extends ProjectedCatalogItem> = {
  /**
   * The page's items with the replica's `catalog` over `current`, in the catalog's order.
   * Returns `current` itself when nothing changes, so it is safe in a state updater that runs on
   * every change of either side.
   */
  apply(
    current: readonly Shown[],
    catalog: readonly Item[],
    options: CatalogOverlayOptions<Item>
  ): Shown[];
  /** Whether the replica's catalog, as `apply` last saw it, holds the item. */
  holds(id: string): boolean;
};

/**
 * Shows the replica's catalog in the Tasks sidebar, and in Planner's pickers, while its edits save
 * on the device (ADR 0055, Track B; offline catalog UX amendments of 2026-12-13 and 2026-12-19).
 * The replica's items replace the shown
 * ones, and an item with a change queued on this device always shows that change. Otherwise the
 * page's own changes, which an online request or a server read makes, hold until the replica
 * catches up:
 *
 * - an item the page shows at a newer version than the replica's keeps the page's version;
 * - an item the page removed, such as by an online Delete, stays removed until the replica's
 *   record for it changes;
 * - an item the page shows that the replica does not hold stays, unless the replica held it and
 *   dropped it, as a discarded create or a delete another device made;
 * - an item `hidden` names is held but not shown, unless the page shows a newer version.
 *
 * It tells the page's changes from its own output by identity, so `apply` must see every change
 * the page makes to the items, as an effect on them does. `fromCatalog` gives an item as the
 * sidebar shows it, and `same` compares two shown items.
 */
export function createCatalogOverlay<
  Shown extends ShownCatalogItem,
  Item extends ProjectedCatalogItem
>(
  fromCatalog: (
    item: Item,
    previous: Shown | undefined,
    options: { offlineShell: boolean }
  ) => Shown,
  same: (left: Shown, right: Shown) => boolean
): CatalogOverlay<Shown, Item> {
  const outputs = new WeakSet<readonly Shown[]>();
  let seen: readonly Shown[] | null = null;
  let lastInput: readonly Shown[] | null = null;
  let held = new Map<string, Item>();
  // Items the replica has held, and items the page removed with the replica's record then.
  const known = new Set<string>();
  const removed = new Map<string, string>();

  return {
    apply(current, catalog, options) {
      if (seen && current !== seen && current !== lastInput && !outputs.has(current)) {
        const before = new Set(seen.map(({ id }) => id));
        const after = new Set(current.map(({ id }) => id));
        for (const id of before) {
          const record = held.get(id);
          if (!after.has(id) && record) removed.set(id, recordKey(record));
        }
        for (const id of after) {
          if (before.has(id)) continue;
          removed.delete(id);
          known.delete(id);
        }
      }
      lastInput = current;
      held = new Map(catalog.map((item) => [item.id, item]));
      for (const id of removed.keys()) if (!held.has(id)) removed.delete(id);

      const shown = new Map(current.map((item) => [item.id, item]));
      const next: Shown[] = [];
      for (const item of catalog) {
        const removal = removed.get(item.id);
        if (removal !== undefined) {
          if (!item.pending && removal === recordKey(item)) continue;
          removed.delete(item.id);
        }
        const previous = shown.get(item.id);
        if (previous && !item.pending && previous.version > item.version) {
          next.push(previous);
          continue;
        }
        if (options.hidden?.(item)) continue;
        next.push(fromCatalog(item, previous, options));
      }
      for (const item of current) {
        if (!held.has(item.id) && !known.has(item.id)) next.push(item);
      }
      for (const { id } of catalog) known.add(id);

      const unchanged =
        next.length === current.length && next.every((item, index) => same(item, current[index]!));
      const result = unchanged ? (current as Shown[]) : next;
      if (!unchanged) outputs.add(result);
      seen = result;
      return result;
    },
    holds(id) {
      return held.has(id);
    }
  };
}

function recordKey(item: ProjectedCatalogItem): string {
  return `${item.revision ?? ""}|${item.version}|${item.pending ? "pending" : "synced"}`;
}
