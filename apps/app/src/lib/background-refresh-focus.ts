export type BackgroundRefreshFocusSnapshot = {
  itemId: string;
  orderedItemIds: string[];
};

export function resolveBackgroundRefreshFocusTarget(
  snapshot: BackgroundRefreshFocusSnapshot,
  currentItemIds: readonly string[]
): string | null {
  const current = new Set(currentItemIds);
  if (current.has(snapshot.itemId)) return snapshot.itemId;

  const previousIndex = snapshot.orderedItemIds.indexOf(snapshot.itemId);
  if (previousIndex === -1) return null;

  for (let index = previousIndex + 1; index < snapshot.orderedItemIds.length; index += 1) {
    const candidate = snapshot.orderedItemIds[index];
    if (candidate && current.has(candidate)) return candidate;
  }
  for (let index = previousIndex - 1; index >= 0; index -= 1) {
    const candidate = snapshot.orderedItemIds[index];
    if (candidate && current.has(candidate)) return candidate;
  }
  return null;
}
