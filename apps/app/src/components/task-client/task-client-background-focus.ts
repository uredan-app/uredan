import {
  resolveBackgroundRefreshFocusTarget,
  type BackgroundRefreshFocusSnapshot
} from "@/lib/background-refresh-focus";

type TaskClientFocusCollection = {
  itemSelector: string;
  itemDataAttribute: string;
  groupSelector?: string;
};

type TaskClientFocusRestore = TaskClientFocusCollection & {
  fallbackSelector?: string;
  controlSelector?: string;
};

function itemId(element: HTMLElement, dataAttribute: string): string | undefined {
  return element.dataset[dataAttribute];
}

export function captureTaskClientBackgroundFocus(
  collection: TaskClientFocusCollection,
  element: HTMLElement | null = document.activeElement instanceof HTMLElement
    ? document.activeElement
    : null
): BackgroundRefreshFocusSnapshot | null {
  if (!element) return null;
  const item = element.closest<HTMLElement>(collection.itemSelector);
  const activeItemId = item ? itemId(item, collection.itemDataAttribute) : undefined;
  if (!activeItemId) return null;
  const scope = collection.groupSelector
    ? element.closest<HTMLElement>(collection.groupSelector)
    : document;

  return {
    itemId: activeItemId,
    orderedItemIds: Array.from(scope?.querySelectorAll<HTMLElement>(collection.itemSelector) ?? [])
      .map((candidate) => itemId(candidate, collection.itemDataAttribute))
      .filter((candidate): candidate is string => Boolean(candidate))
  };
}

export function captureTaskClientItemFocus(
  item: HTMLElement | null,
  collection: TaskClientFocusCollection
): BackgroundRefreshFocusSnapshot | null {
  return item ? captureTaskClientBackgroundFocus(collection, item) : null;
}

export function hasStableTaskClientFocus(): boolean {
  const activeElement = document.activeElement;
  return Boolean(
    activeElement instanceof HTMLElement &&
    activeElement !== document.body &&
    activeElement !== document.documentElement &&
    document.contains(activeElement)
  );
}

export function findTaskClientBackgroundFocusTarget(
  snapshot: BackgroundRefreshFocusSnapshot,
  collection: TaskClientFocusCollection,
  scope: ParentNode = document
): HTMLElement | null {
  const items = Array.from(scope.querySelectorAll<HTMLElement>(collection.itemSelector));
  const targetId = resolveBackgroundRefreshFocusTarget(
    snapshot,
    items
      .map((candidate) => itemId(candidate, collection.itemDataAttribute))
      .filter((candidate): candidate is string => Boolean(candidate))
  );
  return targetId
    ? (items.find((candidate) => itemId(candidate, collection.itemDataAttribute) === targetId) ??
        null)
    : null;
}

function scheduleTaskClientFocusRestore(
  snapshot: BackgroundRefreshFocusSnapshot,
  restore: TaskClientFocusRestore,
  preserveStableFocus: boolean
): void {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (preserveStableFocus && hasStableTaskClientFocus()) return;
      const target = findTaskClientBackgroundFocusTarget(snapshot, restore);
      const control = target?.querySelector<HTMLElement>(
        restore.controlSelector ??
          'button[aria-label^="View details"]:not([disabled]), button:not([disabled]), input:not([disabled])'
      );
      if (control?.getClientRects().length) {
        control.focus();
        return;
      }
      if (restore.fallbackSelector) {
        document.querySelector<HTMLElement>(restore.fallbackSelector)?.focus();
      }
    });
  });
}

export function restoreTaskClientBackgroundFocus(
  snapshot: BackgroundRefreshFocusSnapshot,
  restore: TaskClientFocusRestore
): void {
  scheduleTaskClientFocusRestore(snapshot, restore, true);
}

export function restoreTaskClientCapturedFocus(
  snapshot: BackgroundRefreshFocusSnapshot,
  restore: TaskClientFocusRestore
): void {
  scheduleTaskClientFocusRestore(snapshot, restore, false);
}

export function focusTaskClientItem(
  itemIdValue: string,
  options: {
    itemSelector: string;
    itemDataAttribute: string;
    controlSelector: string;
  }
): void {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const item = Array.from(document.querySelectorAll<HTMLElement>(options.itemSelector)).find(
        (candidate) => itemId(candidate, options.itemDataAttribute) === itemIdValue
      );
      item?.querySelector<HTMLElement>(options.controlSelector)?.focus();
    });
  });
}
