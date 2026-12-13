import { describe, expect, it } from "vitest";

import type { CatalogLabel } from "@/lib/task-commands/label-catalog";
import {
  createCatalogLabelOverlay,
  libraryLabelFromCatalog,
  mergeLabelsById,
  replaceActiveListLabels
} from "./task-library-catalog-labels";
import type { TaskLibraryLabel } from "./task-library-core";

const instant = "2026-12-13T08:00:00.000Z";
const shell = { offlineShell: false };
const [HOME, URGENT, LATER] = [1, 2, 3].map(
  (suffix) => `b0000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`
) as [string, string, string];

function catalog(id: string, name: string, overrides: Partial<CatalogLabel> = {}): CatalogLabel {
  return {
    id,
    listId: null,
    name,
    normalizedName: name.toLocaleLowerCase("en-US"),
    icon: null,
    colorToken: "stone",
    sortKey: null,
    archivedAt: null,
    version: 1,
    hasCustomIcon: false,
    createdAt: instant,
    revision: "3",
    pending: false,
    ...overrides
  };
}

function shown(label: CatalogLabel): TaskLibraryLabel {
  return libraryLabelFromCatalog(label, undefined, shell);
}

describe("createCatalogLabelOverlay", () => {
  it("shows the replica's labels in its order, and returns the shown labels when they match", () => {
    const overlay = createCatalogLabelOverlay();
    const labels = [
      catalog(LATER, "Later", { sortKey: 1024 }),
      catalog(HOME, "Home"),
      catalog(URGENT, "Urgent", { archivedAt: instant })
    ];
    const current = [shown(labels[1]!), shown(labels[2]!), shown(labels[0]!)];
    const result = overlay.apply(current, labels, shell);
    expect(result.map(({ id, archived }) => ({ id, archived }))).toEqual([
      { id: LATER, archived: false },
      { id: HOME, archived: false },
      { id: URGENT, archived: true }
    ]);
    expect(overlay.apply(result, labels, shell)).toBe(result);
  });

  it("keeps a newer version the page shows, but always a change queued on this device", () => {
    const overlay = createCatalogLabelOverlay();
    const page = { ...shown(catalog(HOME, "House")), version: 2 };
    expect(overlay.apply([page], [catalog(HOME, "Home")], shell)[0]).toBe(page);
    expect(
      overlay.apply([page], [catalog(HOME, "Home base", { pending: true })], shell)[0]
    ).toMatchObject({ name: "Home base", version: 1 });
  });

  it("keeps a label the page deleted online until the replica's record for it changes", () => {
    const overlay = createCatalogLabelOverlay();
    const labels = [catalog(HOME, "Home"), catalog(URGENT, "Urgent")];
    const first = overlay.apply([], labels, shell);
    const deleted = first.filter(({ id }) => id !== URGENT);
    expect(overlay.apply(deleted, labels, shell).map(({ id }) => id)).toEqual([HOME]);
  });

  it("shows the built-in icon in the offline shell, and keeps a custom icon at the same version", () => {
    const label = catalog(HOME, "Home", { hasCustomIcon: true, version: 4 });
    expect(
      libraryLabelFromCatalog(label, undefined, { offlineShell: true }).customIconUrl
    ).toBeNull();
    expect(libraryLabelFromCatalog(label, undefined, shell).customIconUrl).toBe(
      `/api/task-system/labels/${HOME}/custom-icon?v=4`
    );
    const previous = { ...shown(label), customIconUrl: "blob:kept" };
    expect(libraryLabelFromCatalog(label, previous, shell).customIconUrl).toBe("blob:kept");
  });
});

describe("replaceActiveListLabels", () => {
  const WORK = "a0000000-0000-4000-8000-000000000001";
  const HOME_LIST = "a0000000-0000-4000-8000-000000000002";
  const inWork = (label: CatalogLabel) => shown({ ...label, listId: WORK });

  it("takes a read List's active labels from the read and keeps its archived ones", () => {
    const home = inWork(catalog(HOME, "Home"));
    const urgent = inWork(catalog(URGENT, "Urgent"));
    const later = inWork(catalog(LATER, "Later", { archivedAt: instant }));
    const renamed = { ...urgent, name: "Now", version: 2 };

    // Home left the server; Urgent was renamed; Later is archived, which the read never covers.
    expect(replaceActiveListLabels([home, later, urgent], [renamed], new Set([WORK]))).toEqual([
      renamed,
      later
    ]);
  });

  it("takes a restored label from the read and drops the labels of Lists it did not read", () => {
    const later = inWork(catalog(LATER, "Later", { archivedAt: instant }));
    const restored = { ...later, archived: false, version: 2 };
    const elsewhere = shown({
      ...catalog(HOME, "Home", { archivedAt: instant }),
      listId: HOME_LIST
    });

    expect(replaceActiveListLabels([later, elsewhere], [restored], new Set([WORK]))).toEqual([
      restored
    ]);
  });
});

describe("mergeLabelsById", () => {
  it("replaces the labels a read returns, adds new ones, and keeps the ones it leaves out", () => {
    const archived = shown(catalog(LATER, "Later", { archivedAt: instant }));
    const home = shown(catalog(HOME, "Home"));
    const renamed = { ...home, name: "House", version: 2 };
    const urgent = shown(catalog(URGENT, "Urgent"));

    expect(mergeLabelsById([home, archived], [renamed, urgent], () => false)).toEqual([
      renamed,
      archived,
      urgent
    ]);
  });

  it("drops a label the read leaves out only when `gone` says so", () => {
    const archived = shown(catalog(LATER, "Later", { archivedAt: instant }));
    const home = shown(catalog(HOME, "Home"));
    const urgent = shown(catalog(URGENT, "Urgent"));

    expect(mergeLabelsById([home, archived, urgent], [home], ({ id }) => id !== LATER)).toEqual([
      home,
      archived
    ]);
    // `gone` decides only for the labels the read leaves out.
    expect(mergeLabelsById([home], [home], () => true)).toEqual([home]);
  });

  it("keeps every label the overlay holds through a read that leaves them out", () => {
    const overlay = createCatalogLabelOverlay();
    const labels = [catalog(HOME, "Home"), catalog(LATER, "Later", { archivedAt: instant })];
    const result = overlay.apply([], labels, shell);
    // A read of the active labels returns Home alone; merged, Later stays shown.
    const merged = mergeLabelsById(result, [shown(labels[0]!)], ({ id }) => !overlay.holds(id));
    expect(overlay.apply(merged, labels, shell).map(({ id }) => id)).toEqual([HOME, LATER]);
    // The same read replacing the labels hides Later, as the page deleting it would.
    const replacing = createCatalogLabelOverlay();
    const replaced = replacing.apply([], labels, shell);
    expect(replacing.apply([shown(labels[0]!)], labels, shell).map(({ id }) => id)).toEqual([HOME]);
    expect(replaced).toHaveLength(2);
  });
});
