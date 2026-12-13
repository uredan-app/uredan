import type { CatalogList } from "@/lib/task-commands/catalog";
import { listCustomIconUrl } from "@/lib/task-list-custom-icon";
import type { TaskListColorToken, TaskListIconName } from "@uredan/ui";

import type { TaskLibraryList } from "./task-library-core";

export type CatalogListOverlay = {
  /**
   * The Tasks sidebar's Lists with the replica's `catalog` over `current`. Returns `current`
   * itself when nothing changes, so it is safe in a state updater that runs on every change of
   * either side.
   */
  apply(
    current: readonly TaskLibraryList[],
    catalog: readonly CatalogList[],
    options: { offlineShell: boolean }
  ): TaskLibraryList[];
};

/**
 * Shows the replica's Lists in the Tasks sidebar while List edits save on the device (ADR 0055,
 * Track B; offline catalog UX amendment of 2026-12-13). The replica's Lists replace the shown
 * ones, and a List with a change queued on this device always shows that change. Otherwise the
 * page's own changes, which an online request or a server read makes, hold until the replica
 * catches up:
 *
 * - a List the page shows at a newer version than the replica's keeps the page's version;
 * - a List the page removed, such as by an online Delete, stays removed until the replica's
 *   record for it changes;
 * - a List the page shows that the replica does not hold stays, unless the replica held it and
 *   dropped it, as a discarded create or a delete another device made.
 *
 * It tells the page's changes from its own output by identity, so `apply` must see every change
 * the page makes to the Lists, as an effect on them does.
 */
export function createCatalogListOverlay(): CatalogListOverlay {
  const outputs = new WeakSet<readonly TaskLibraryList[]>();
  let seen: readonly TaskLibraryList[] | null = null;
  let lastInput: readonly TaskLibraryList[] | null = null;
  let held = new Map<string, CatalogList>();
  // Lists the replica has held, and Lists the page removed with the replica's record then.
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
      held = new Map(catalog.map((list) => [list.id, list]));
      for (const id of removed.keys()) if (!held.has(id)) removed.delete(id);

      const shown = new Map(current.map((list) => [list.id, list]));
      const next: TaskLibraryList[] = [];
      for (const list of catalog) {
        const removal = removed.get(list.id);
        if (removal !== undefined) {
          if (!list.pending && removal === recordKey(list)) continue;
          removed.delete(list.id);
        }
        const previous = shown.get(list.id);
        next.push(
          previous && !list.pending && previous.version > list.version
            ? previous
            : libraryListFromCatalog(list, previous, options)
        );
      }
      for (const list of current) {
        if (!held.has(list.id) && !known.has(list.id)) next.push(list);
      }
      for (const { id } of catalog) known.add(id);

      const unchanged =
        next.length === current.length &&
        next.every((list, index) => sameLibraryList(list, current[index]!));
      const result = unchanged ? (current as TaskLibraryList[]) : next;
      if (!unchanged) outputs.add(result);
      seen = result;
      return result;
    }
  };
}

/** One of the replica's Lists as the sidebar shows it. */
export function libraryListFromCatalog(
  list: CatalogList,
  previous: TaskLibraryList | undefined,
  options: { offlineShell: boolean }
): TaskLibraryList {
  return {
    id: list.id,
    name: list.name,
    icon: list.icon as TaskListIconName | null,
    colorToken: list.colorToken as TaskListColorToken | null,
    // Custom icons are server images; the offline shell shows the built-in icon.
    customIconUrl:
      !list.hasCustomIcon || options.offlineShell
        ? null
        : previous?.version === list.version && previous.customIconUrl
          ? previous.customIconUrl
          : listCustomIconUrl(list.id, list.version),
    hasCustomIcon: list.hasCustomIcon,
    parentListId: list.parentListId,
    sortKey: list.sortKey,
    archivedAt: list.archivedAt,
    version: list.version
  };
}

function recordKey(list: CatalogList): string {
  return `${list.revision ?? ""}|${list.version}|${list.pending ? "pending" : "synced"}`;
}

function sameLibraryList(left: TaskLibraryList, right: TaskLibraryList): boolean {
  return (
    left === right ||
    (left.id === right.id &&
      left.name === right.name &&
      left.icon === right.icon &&
      left.colorToken === right.colorToken &&
      (left.customIconUrl ?? null) === (right.customIconUrl ?? null) &&
      left.hasCustomIcon === right.hasCustomIcon &&
      left.parentListId === right.parentListId &&
      left.sortKey === right.sortKey &&
      left.archivedAt === right.archivedAt &&
      left.version === right.version)
  );
}
