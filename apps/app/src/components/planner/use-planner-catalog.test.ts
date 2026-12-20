import { describe, expect, it } from "vitest";
import type { TaskLabelOption } from "@uredan/ui";

import type { CatalogList } from "@/lib/task-commands/catalog";
import type { CatalogLabel } from "@/lib/task-commands/label-catalog";

import type { TaskOrganizationList } from "./planner-core";
import {
  createPlannerLabelOverlay,
  createPlannerListOverlay,
  plannerLabelFromCatalog,
  plannerListFromCatalog
} from "./use-planner-catalog";

/**
 * Planner's List and label pickers over the replica's catalog (ADR 0055, Track B step B7): the
 * replica's items as Planner maps a server read, under the Tasks sidebar's overlay rules.
 */

const instant = "2026-12-19T08:00:00.000Z";

function catalogList(overrides: Partial<CatalogList> = {}): CatalogList {
  return {
    id: "list-work",
    name: "Work",
    icon: "briefcase",
    colorToken: "blue",
    parentListId: null,
    sortKey: 1024,
    archivedAt: null,
    version: 3,
    hasCustomIcon: false,
    createdAt: instant,
    revision: "7",
    pending: false,
    ...overrides
  };
}

function catalogLabel(overrides: Partial<CatalogLabel> = {}): CatalogLabel {
  return {
    id: "label-focus",
    listId: null,
    name: "Focus",
    normalizedName: "focus",
    icon: null,
    colorToken: "teal",
    sortKey: null,
    archivedAt: null,
    version: 2,
    hasCustomIcon: false,
    createdAt: instant,
    revision: "7",
    pending: false,
    ...overrides
  };
}

/** A List as Planner's server read maps it. */
function readList(overrides: Partial<TaskOrganizationList> = {}): TaskOrganizationList {
  return {
    id: "list-work",
    name: "Work",
    icon: "briefcase",
    colorToken: "blue",
    customIconUrl: null,
    version: 3,
    ...overrides
  };
}

const online = { offlineShell: false };

describe("plannerListFromCatalog", () => {
  it("maps a List as Planner's server read does", () => {
    expect(plannerListFromCatalog(catalogList(), undefined, online)).toEqual(readList());
  });

  it("shows a custom icon online, keeps its URL while the version holds, and not in the shell", () => {
    const list = catalogList({ hasCustomIcon: true });
    const shown = plannerListFromCatalog(list, undefined, online);
    expect(shown.customIconUrl).toMatch(/list-work/);
    const kept = plannerListFromCatalog(list, { ...shown, customIconUrl: "kept-url" }, online);
    expect(kept.customIconUrl).toBe("kept-url");
    const renamed = plannerListFromCatalog(
      { ...list, version: 4 },
      { ...shown, customIconUrl: "kept-url" },
      online
    );
    expect(renamed.customIconUrl).not.toBe("kept-url");
    expect(plannerListFromCatalog(list, shown, { offlineShell: true }).customIconUrl).toBeNull();
  });
});

describe("plannerLabelFromCatalog", () => {
  it("maps a global and a List label as Planner's server reads do", () => {
    expect(plannerLabelFromCatalog(catalogLabel(), undefined, online)).toEqual({
      id: "label-focus",
      name: "Focus",
      version: 2,
      listId: null,
      colorToken: "teal",
      icon: null,
      customIconUrl: null,
      archived: false
    });
    expect(
      plannerLabelFromCatalog(
        catalogLabel({ id: "label-client", listId: "list-work" }),
        undefined,
        {
          offlineShell: true
        }
      ).listId
    ).toBe("list-work");
  });

  it("shows a custom icon online only", () => {
    const label = catalogLabel({ hasCustomIcon: true });
    expect(plannerLabelFromCatalog(label, undefined, online).customIconUrl).toMatch(/label-focus/);
    expect(
      plannerLabelFromCatalog(label, undefined, { offlineShell: true }).customIconUrl
    ).toBeNull();
  });
});

describe("Planner's catalog overlays", () => {
  it("keeps Planner's own array when the replica shows the same items, so its effect settles", () => {
    const overlay = createPlannerListOverlay();
    // A server read carries fields the pickers do not use.
    const current = [{ ...readList(), sortKey: 1024 } as TaskOrganizationList];
    expect(overlay.apply(current, [catalogList()], online)).toBe(current);
    const labels = createPlannerLabelOverlay();
    const read: TaskLabelOption[] = [
      { id: "label-focus", name: "Focus", version: 2, colorToken: "teal", archived: false }
    ];
    expect(labels.apply(read, [catalogLabel()], online)).toBe(read);
  });

  it("shows the newer version, a queued change always, and a List only the server read holds", () => {
    const overlay = createPlannerListOverlay();
    const current = [
      readList({ name: "Work (server)", version: 5 }),
      readList({ id: "list-home", name: "Home", version: 1 }),
      readList({ id: "list-new-elsewhere", name: "From another device", version: 1 })
    ];
    const shown = overlay.apply(
      current,
      [
        catalogList({ name: "Work (replica)", version: 3 }),
        catalogList({ id: "list-home", name: "Home (replica)", version: 2 }),
        catalogList({
          id: "list-errands",
          name: "Errands",
          version: 1,
          revision: null,
          pending: true
        })
      ],
      online
    );
    expect(shown.map(({ name }) => name)).toEqual([
      "Work (server)",
      "Home (replica)",
      "Errands",
      "From another device"
    ]);
  });

  it("hides an item the replica holds archived, even at open, unless the page's copy is newer", () => {
    const archived = {
      offlineShell: false,
      hidden: (item: CatalogList) => item.archivedAt !== null
    };
    // At open: Planner shows its saved or server copy of Home, which this device archived.
    const queued = createPlannerListOverlay().apply(
      [readList(), readList({ id: "list-home", name: "Home", version: 5 })],
      [
        catalogList(),
        catalogList({
          id: "list-home",
          name: "Home",
          version: 6,
          archivedAt: instant,
          pending: true
        })
      ],
      archived
    );
    expect(queued.map(({ name }) => name)).toEqual(["Work"]);
    // Archived and synced, at the page's version or newer: hidden too.
    const synced = createPlannerListOverlay().apply(
      [readList(), readList({ id: "list-home", name: "Home", version: 5 })],
      [
        catalogList(),
        catalogList({ id: "list-home", name: "Home", version: 5, archivedAt: instant })
      ],
      archived
    );
    expect(synced.map(({ name }) => name)).toEqual(["Work"]);
    // The page's copy is newer, as when another device restored it: it shows.
    const restored = createPlannerListOverlay().apply(
      [readList(), readList({ id: "list-home", name: "Home", version: 7 })],
      [
        catalogList(),
        catalogList({ id: "list-home", name: "Home", version: 6, archivedAt: instant })
      ],
      archived
    );
    expect(restored.map(({ name }) => name)).toEqual(["Work", "Home"]);
  });
});
