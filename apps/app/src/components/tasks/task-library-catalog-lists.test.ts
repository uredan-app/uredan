import { describe, expect, it } from "vitest";

import type { CatalogList } from "@/lib/task-commands/catalog";
import { createCatalogListOverlay, libraryListFromCatalog } from "./task-library-catalog-lists";
import type { TaskLibraryList } from "./task-library-core";

const instant = "2026-12-13T08:00:00.000Z";
const shell = { offlineShell: false };

function catalog(id: string, overrides: Partial<CatalogList> = {}): CatalogList {
  return {
    id,
    name: id,
    icon: null,
    colorToken: null,
    parentListId: null,
    sortKey: 1024,
    archivedAt: null,
    version: 1,
    hasCustomIcon: false,
    createdAt: instant,
    revision: "3",
    pending: false,
    ...overrides
  };
}

const shown = (list: CatalogList, overrides: Partial<TaskLibraryList> = {}): TaskLibraryList => ({
  ...libraryListFromCatalog(list, undefined, shell),
  ...overrides
});

const names = (lists: readonly TaskLibraryList[]) => lists.map(({ id, name }) => `${id}:${name}`);

describe("createCatalogListOverlay", () => {
  it("shows the replica's Lists, and returns the shown Lists themselves when they match", () => {
    const overlay = createCatalogListOverlay();
    const work = catalog("work", { name: "Work" });
    const first = overlay.apply([], [work, catalog("home")], shell);
    expect(names(first)).toEqual(["work:Work", "home:home"]);
    expect(overlay.apply(first, [work, catalog("home")], shell)).toBe(first);
  });

  it("keeps a newer version the page shows, but always a change queued on this device", () => {
    const overlay = createCatalogListOverlay();
    const work = catalog("work", { name: "Work" });
    const start = overlay.apply([], [work], shell);
    // An online custom icon change returned version 2; the replica still has version 1.
    const page = [shown(work, { name: "Work", version: 2, hasCustomIcon: true })];
    expect(overlay.apply(page, [work], shell)).toBe(page);
    expect(start).not.toBe(page);

    const renamed = catalog("work", { name: "Office", pending: true });
    expect(names(overlay.apply(page, [renamed], shell))).toEqual(["work:Office"]);
  });

  it("keeps a List the page removed until the replica's record for it changes", () => {
    const overlay = createCatalogListOverlay();
    const lists = [catalog("work"), catalog("home")];
    const start = overlay.apply([], lists, shell);
    // An online Delete removes Home; the replica holds it until it syncs.
    const page = start.filter(({ id }) => id !== "home");
    expect(overlay.apply(page, lists, shell)).toBe(page);
    expect(overlay.apply(page, [...lists], shell)).toBe(page);
    // The sync brings the delete.
    expect(overlay.apply(page, [catalog("work")], shell)).toBe(page);
  });

  it("shows a List the page removed again once another change to it syncs", () => {
    const overlay = createCatalogListOverlay();
    const start = overlay.apply([], [catalog("work"), catalog("home")], shell);
    const page = start.filter(({ id }) => id !== "home");
    overlay.apply(page, [catalog("work"), catalog("home")], shell);
    const later = overlay.apply(
      page,
      [catalog("work"), catalog("home", { revision: "9", version: 2, name: "Home again" })],
      shell
    );
    expect(names(later)).toEqual(["work:work", "home:Home again"]);
  });

  it("keeps a List the page restores after the replica dropped it, until the replica holds it", () => {
    const overlay = createCatalogListOverlay();
    const start = overlay.apply([], [catalog("work"), catalog("home")], shell);
    const deleted = start.filter(({ id }) => id !== "home");
    overlay.apply(deleted, [catalog("work"), catalog("home")], shell);
    overlay.apply(deleted, [catalog("work")], shell);
    // Undo re-creates Home online with the same id.
    const restored = [...deleted, shown(catalog("home"), { name: "Home", version: 1 })];
    expect(overlay.apply(restored, [catalog("work")], shell)).toBe(restored);
  });

  it("drops a List the replica held and dropped, and keeps one it never held", () => {
    const overlay = createCatalogListOverlay();
    const errands = catalog("errands", { revision: null, pending: true });
    const start = overlay.apply([], [catalog("work"), errands], shell);
    // A server read brings a List created elsewhere, which the replica has not synced yet.
    const page = [...start, shown(catalog("travel"))];
    expect(names(overlay.apply(page, [catalog("work"), errands], shell))).toEqual([
      "work:work",
      "errands:errands",
      "travel:travel"
    ]);
    // Review discards the queued create.
    expect(names(overlay.apply(page, [catalog("work")], shell))).toEqual([
      "work:work",
      "travel:travel"
    ]);
  });

  it("gives the same answer when a state updater runs twice", () => {
    const overlay = createCatalogListOverlay();
    const start = overlay.apply([], [catalog("work")], shell);
    const page = [...start, shown(catalog("travel"))];
    const lists = [catalog("work"), catalog("home")];
    const first = overlay.apply(page, lists, shell);
    const second = overlay.apply(page, lists, shell);
    expect(names(second)).toEqual(names(first));
    expect(names(second)).toEqual(["work:work", "home:home", "travel:travel"]);
  });

  it("shows the built-in icon in the offline shell, and keeps a custom icon at the same version", () => {
    const list = catalog("work", { hasCustomIcon: true, version: 4 });
    expect(
      libraryListFromCatalog(list, undefined, { offlineShell: true }).customIconUrl
    ).toBeNull();
    const fresh = libraryListFromCatalog(list, undefined, shell).customIconUrl;
    expect(fresh).toContain("work");
    const previous = shown(list, { customIconUrl: "blob:kept" });
    expect(libraryListFromCatalog(list, previous, shell).customIconUrl).toBe("blob:kept");
    expect(libraryListFromCatalog({ ...list, version: 5 }, previous, shell).customIconUrl).not.toBe(
      "blob:kept"
    );
  });
});
