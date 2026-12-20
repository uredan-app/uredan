"use client";

import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import type {
  TaskLabelColorToken,
  TaskLabelIconName,
  TaskLabelOption,
  TaskListColorToken,
  TaskListIconName
} from "@uredan/ui";

import {
  createCatalogOverlay,
  type CatalogOverlay
} from "@/components/tasks/task-library-catalog-overlay";
import { useProjectedLabels } from "@/hooks/use-projected-labels";
import { useProjectedLists } from "@/hooks/use-projected-lists";
import type { PlannerReplicaSnapshot } from "@/lib/planner-replica";
import { listEditsSaveOnDevice, type CatalogList } from "@/lib/task-commands/catalog";
import type { TaskCommandReplica } from "@/lib/task-commands/context";
import { labelEditsSaveOnDevice, type CatalogLabel } from "@/lib/task-commands/label-catalog";
import { labelCustomIconUrl } from "@/lib/task-label-custom-icon";
import { listCustomIconUrl } from "@/lib/task-list-custom-icon";

import type { TaskOrganizationList } from "./planner-core";

type PlannerCatalogSnapshot = Pick<
  PlannerReplicaSnapshot,
  "phase" | "lastSyncedAt" | "entityStoresStale" | "syncFeatures" | "queuedChanges"
>;

export type PlannerCatalogOptions = {
  /** The owner's replica, or null while Planner keeps no replica (mock mode, local storage). */
  replica: TaskCommandReplica | null;
  snapshot: PlannerCatalogSnapshot | null;
  online: boolean;
  /** The offline shell, which shows built-in icons in place of custom ones (server images). */
  offlineShell: boolean;
  /** Planner's active Lists: Quick Add, the List pickers, and the quick links. */
  lists: readonly TaskOrganizationList[];
  setLists: Dispatch<SetStateAction<TaskOrganizationList[]>>;
  /** Planner's active global labels. */
  globalLabels: readonly TaskLabelOption[];
  setGlobalLabels: Dispatch<SetStateAction<TaskLabelOption[]>>;
  /** Planner's active List labels, of its active Lists. */
  listLabels: readonly TaskLabelOption[];
  setListLabels: Dispatch<SetStateAction<TaskLabelOption[]>>;
};

export type PlannerCatalog = {
  /** Planner's Lists show the replica's: List edits save on this device. */
  listsShown: boolean;
  /** Planner's labels show the replica's: label edits save on this device. */
  labelsShown: boolean;
  /**
   * The Lists whose create is still queued on this device. The server answers 404 for them until
   * the create syncs, so Planner reads no labels for them; the replica holds any.
   */
  queuedListIds: ReadonlySet<string>;
};

/**
 * Planner's List and label pickers read the replica's catalog while its edits save on the device
 * (ADR 0055, Track B step B7; offline catalog UX amendment "Planner's List and label pickers"),
 * as the Tasks sidebar does: the same gate, `listEditsSaveOnDevice` and `labelEditsSaveOnDevice`,
 * and the same overlay rules (`createCatalogOverlay`). A change queued on this device always
 * shows, a server read showing a newer version wins, and an item only the server read holds stays
 * until the replica holds it too. Planner keeps its server reads and saved catalog; while the
 * kinds are closed, or before the replica holds the snapshot, they are all it shows, as before.
 *
 * The pickers offer active items only, so every List and label goes through the overlay and an
 * archived one is hidden there, as are the labels of a List Planner does not show. Filtering them
 * out first would hide the replica's archive from the overlay: at open, before the overlay has
 * seen an item, a List archived on this device would stay as an item only the server read holds.
 */
export function usePlannerCatalog({
  replica,
  snapshot,
  online,
  offlineShell,
  lists,
  setLists,
  globalLabels,
  setGlobalLabels,
  listLabels,
  setListLabels
}: PlannerCatalogOptions): PlannerCatalog {
  const projectedLists = useProjectedLists(replica, replica ? snapshot : null);
  const projectedLabels = useProjectedLabels(replica, replica ? snapshot : null);
  const listsShown =
    replica !== null && listEditsSaveOnDevice({ replica, online }, projectedLists.lists);
  const labelsShown =
    replica !== null && labelEditsSaveOnDevice({ replica, online }, projectedLabels.labels);

  const catalogLists = listsShown ? projectedLists.lists : null;
  const [listOverlay] = useState(createPlannerListOverlay);
  useEffect(() => {
    // Every change to Planner's Lists runs it, so the overlay sees the page's own changes.
    void lists;
    if (!catalogLists) return;
    setLists((current) =>
      listOverlay.apply(current, catalogLists, { offlineShell, hidden: isArchived })
    );
  }, [catalogLists, listOverlay, lists, offlineShell, setLists]);

  const catalogGlobalLabels = useMemo(
    () =>
      labelsShown && projectedLabels.labels
        ? projectedLabels.labels.filter(({ listId }) => listId === null)
        : null,
    [labelsShown, projectedLabels.labels]
  );
  const [globalLabelOverlay] = useState(createPlannerLabelOverlay);
  useEffect(() => {
    void globalLabels;
    if (!catalogGlobalLabels) return;
    setGlobalLabels((current) =>
      globalLabelOverlay.apply(current, catalogGlobalLabels, { offlineShell, hidden: isArchived })
    );
  }, [catalogGlobalLabels, globalLabelOverlay, globalLabels, offlineShell, setGlobalLabels]);

  // List labels show for the Lists Planner shows, as Planner reads them from the server.
  const catalogListLabels = useMemo(
    () =>
      labelsShown && projectedLabels.labels
        ? projectedLabels.labels.filter(({ listId }) => listId !== null)
        : null,
    [labelsShown, projectedLabels.labels]
  );
  const shownListKey = lists.map(({ id }) => id).join(" ");
  const hiddenListLabel = useMemo(() => {
    const shownListIds = new Set(shownListKey.split(" "));
    return (label: CatalogLabel) =>
      label.archivedAt !== null || label.listId === null || !shownListIds.has(label.listId);
  }, [shownListKey]);
  const [listLabelOverlay] = useState(createPlannerLabelOverlay);
  useEffect(() => {
    void listLabels;
    if (!catalogListLabels) return;
    setListLabels((current) =>
      listLabelOverlay.apply(current, catalogListLabels, { offlineShell, hidden: hiddenListLabel })
    );
  }, [
    catalogListLabels,
    hiddenListLabel,
    listLabelOverlay,
    listLabels,
    offlineShell,
    setListLabels
  ]);

  const queuedListKey = (projectedLists.lists ?? [])
    .filter(({ revision }) => revision === null)
    .map(({ id }) => id)
    .join(" ");
  const queuedListIds = useMemo(
    () => new Set(queuedListKey === "" ? [] : queuedListKey.split(" ")),
    [queuedListKey]
  );

  return { listsShown, labelsShown, queuedListIds };
}

/** An archived List or label, which Planner's pickers do not offer. */
function isArchived({ archivedAt }: { archivedAt: string | null }): boolean {
  return archivedAt !== null;
}

/** The overlay of the replica's Lists over Planner's active ones. */
export function createPlannerListOverlay(): CatalogOverlay<TaskOrganizationList, CatalogList> {
  return createCatalogOverlay(plannerListFromCatalog, samePlannerList);
}

/** The overlay of the replica's labels, of one scope, over Planner's active ones. */
export function createPlannerLabelOverlay(): CatalogOverlay<TaskLabelOption, CatalogLabel> {
  return createCatalogOverlay(plannerLabelFromCatalog, samePlannerLabel);
}

/** One of the replica's Lists as Planner's pickers show it, as Planner maps a server read. */
export function plannerListFromCatalog(
  list: CatalogList,
  previous: TaskOrganizationList | undefined,
  options: { offlineShell: boolean }
): TaskOrganizationList {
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
    version: list.version
  };
}

/** One of the replica's labels as Planner's pickers show it, as Planner maps a server read. */
export function plannerLabelFromCatalog(
  label: CatalogLabel,
  previous: TaskLabelOption | undefined,
  options: { offlineShell: boolean }
): TaskLabelOption {
  return {
    id: label.id,
    name: label.name,
    version: label.version,
    listId: label.listId,
    colorToken: label.colorToken as TaskLabelColorToken,
    icon: label.icon as TaskLabelIconName | null,
    // Custom icons are server images; the offline shell shows the built-in icon.
    customIconUrl:
      !label.hasCustomIcon || options.offlineShell
        ? null
        : previous?.version === label.version && previous.customIconUrl
          ? previous.customIconUrl
          : labelCustomIconUrl(label.id, label.version),
    archived: label.archivedAt !== null
  };
}

function samePlannerList(left: TaskOrganizationList, right: TaskOrganizationList): boolean {
  return (
    left === right ||
    (left.id === right.id &&
      left.name === right.name &&
      left.icon === right.icon &&
      (left.colorToken ?? null) === (right.colorToken ?? null) &&
      (left.customIconUrl ?? null) === (right.customIconUrl ?? null) &&
      left.version === right.version)
  );
}

function samePlannerLabel(left: TaskLabelOption, right: TaskLabelOption): boolean {
  return (
    left === right ||
    (left.id === right.id &&
      left.name === right.name &&
      left.version === right.version &&
      (left.listId ?? null) === (right.listId ?? null) &&
      (left.colorToken ?? null) === (right.colorToken ?? null) &&
      (left.icon ?? null) === (right.icon ?? null) &&
      (left.customIconUrl ?? null) === (right.customIconUrl ?? null) &&
      (left.archived ?? false) === (right.archived ?? false))
  );
}
