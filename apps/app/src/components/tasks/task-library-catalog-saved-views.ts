import type { CatalogSavedView } from "@/lib/task-commands/saved-view-catalog";

import { createCatalogOverlay, type CatalogOverlay } from "./task-library-catalog-overlay";
import type { SavedViewDefinition, TaskLibrarySavedView } from "./task-library-core";

export type CatalogSavedViewOverlay = CatalogOverlay<TaskLibrarySavedView, CatalogSavedView>;

/**
 * Shows the replica's saved views in Tasks while saved-view edits save on the device (ADR 0055,
 * Track B step B3), with the rules of `createCatalogOverlay`. Tasks passes every view, active
 * then archived, in the replica's order.
 */
export function createCatalogSavedViewOverlay(): CatalogSavedViewOverlay {
  return createCatalogOverlay(librarySavedViewFromCatalog, sameLibrarySavedView);
}

/** One of the replica's saved views as Tasks shows it. */
export function librarySavedViewFromCatalog(view: CatalogSavedView): TaskLibrarySavedView {
  return {
    id: view.id,
    name: view.name,
    normalizedName: view.normalizedName,
    // The server validated it; a queued one is the definition Tasks built from its filters.
    definition: view.definition as SavedViewDefinition,
    archived: view.archivedAt !== null,
    version: view.version
  };
}

function sameLibrarySavedView(left: TaskLibrarySavedView, right: TaskLibrarySavedView): boolean {
  return (
    left === right ||
    (left.id === right.id &&
      left.name === right.name &&
      left.normalizedName === right.normalizedName &&
      left.archived === right.archived &&
      left.version === right.version &&
      JSON.stringify(left.definition) === JSON.stringify(right.definition))
  );
}
