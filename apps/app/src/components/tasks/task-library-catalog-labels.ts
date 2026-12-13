import { labelCustomIconUrl } from "@/lib/task-label-custom-icon";
import { TaskSystemRequestError } from "@/lib/task-system-request";
import type { CatalogLabel } from "@/lib/task-commands/label-catalog";
import type { TaskLabelColorToken, TaskLabelIconName } from "@uredan/ui";

import { createCatalogOverlay, type CatalogOverlay } from "./task-library-catalog-overlay";
import type { TaskLibraryLabel } from "./task-library-core";

export type CatalogLabelOverlay = CatalogOverlay<TaskLibraryLabel, CatalogLabel>;

/**
 * Shows the replica's labels in the Tasks sidebar while label edits save on the device (ADR 0055,
 * Track B; offline catalog UX amendment "label edits in the Tasks sidebar"), with the rules of
 * `createCatalogOverlay`. The sidebar passes one scope's labels, active and archived, in the
 * replica's order.
 */
export function createCatalogLabelOverlay(): CatalogLabelOverlay {
  return createCatalogOverlay(libraryLabelFromCatalog, sameLibraryLabel);
}

/** What the List-label manager says after a change finds its label gone (`listLabelGone`). */
export const LIST_LABEL_GONE_MESSAGE =
  "This label no longer exists. The List’s labels were reloaded.";

/**
 * Whether a List-label request failed because its label is gone: deleted permanently elsewhere
 * while an open manager still listed it, which the server answers with 404.
 */
export function listLabelGone(error: unknown): boolean {
  return error instanceof TaskSystemRequestError && error.status === 404;
}

/**
 * `current` after a read of the active labels of the Lists in `readListIds`, while label edits
 * still use their requests: those Lists' active labels are the read's, in its order, and their
 * archived labels stay, because only the List-label manager's own read loads them. Labels of other
 * Lists leave, as they did when the read replaced the List labels.
 */
export function replaceActiveListLabels(
  current: readonly TaskLibraryLabel[],
  read: readonly TaskLibraryLabel[],
  readListIds: ReadonlySet<string>
): TaskLibraryLabel[] {
  const readIds = new Set(read.map(({ id }) => id));
  return [
    ...read,
    ...current.filter(
      (label) => label.archived && readListIds.has(label.listId ?? "") && !readIds.has(label.id)
    )
  ];
}

/**
 * `current` with the labels of a partial read, such as the active labels of the active Lists:
 * each read label replaces the one with its id, and new ones follow. A label the read leaves out
 * stays unless `gone` says it should have been in the read and nothing else holds it. While
 * label edits save on the device the overlay shows every label the replica holds, so a read that
 * replaced `current` would look to it like the page deleting those, such as an archived one.
 */
export function mergeLabelsById(
  current: readonly TaskLibraryLabel[],
  read: readonly TaskLibraryLabel[],
  gone: (label: TaskLibraryLabel) => boolean
): TaskLibraryLabel[] {
  const byId = new Map(read.map((label) => [label.id, label]));
  const known = new Set(current.map(({ id }) => id));
  return [
    ...current.flatMap((label) => {
      const next = byId.get(label.id);
      return next ? [next] : gone(label) ? [] : [label];
    }),
    ...read.filter(({ id }) => !known.has(id))
  ];
}

/** One of the replica's labels as the sidebar shows it. */
export function libraryLabelFromCatalog(
  label: CatalogLabel,
  previous: TaskLibraryLabel | undefined,
  options: { offlineShell: boolean }
): TaskLibraryLabel {
  return {
    id: label.id,
    name: label.name,
    normalizedName: label.normalizedName,
    colorToken: label.colorToken as TaskLabelColorToken,
    icon: label.icon as TaskLabelIconName | null,
    // Custom icons are server images; the offline shell shows the built-in icon.
    customIconUrl:
      !label.hasCustomIcon || options.offlineShell
        ? null
        : previous?.version === label.version && previous.customIconUrl
          ? previous.customIconUrl
          : labelCustomIconUrl(label.id, label.version),
    hasCustomIcon: label.hasCustomIcon,
    listId: label.listId,
    archived: label.archivedAt !== null,
    version: label.version
  };
}

function sameLibraryLabel(left: TaskLibraryLabel, right: TaskLibraryLabel): boolean {
  return (
    left === right ||
    (left.id === right.id &&
      left.name === right.name &&
      left.normalizedName === right.normalizedName &&
      left.colorToken === right.colorToken &&
      (left.icon ?? null) === (right.icon ?? null) &&
      (left.customIconUrl ?? null) === (right.customIconUrl ?? null) &&
      (left.hasCustomIcon ?? false) === (right.hasCustomIcon ?? false) &&
      (left.listId ?? null) === (right.listId ?? null) &&
      left.archived === right.archived &&
      left.version === right.version)
  );
}
