import type { CatalogList } from "@/lib/task-commands/catalog";
import { listCustomIconUrl } from "@/lib/task-list-custom-icon";
import type { TaskListColorToken, TaskListIconName } from "@uredan/ui";

import { createCatalogOverlay, type CatalogOverlay } from "./task-library-catalog-overlay";
import type { TaskLibraryList } from "./task-library-core";

export type CatalogListOverlay = CatalogOverlay<TaskLibraryList, CatalogList>;

/**
 * Shows the replica's Lists in the Tasks sidebar while List edits save on the device (ADR 0055,
 * Track B; offline catalog UX amendment of 2026-12-13), with the rules of `createCatalogOverlay`.
 */
export function createCatalogListOverlay(): CatalogListOverlay {
  return createCatalogOverlay(libraryListFromCatalog, sameLibraryList);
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
