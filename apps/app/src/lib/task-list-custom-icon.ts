/**
 * A List only has a custom-icon URL when the server reported a stored icon. Deriving one for
 * every List would make each standard List icon request the icon route and fall back on a 404,
 * once per rendered icon. The List version is carried in the query so a replaced icon gets a
 * new URL and the response stays cacheable.
 */
export function listCustomIconUrl(listId: string, version: number): string {
  return `/api/task-system/lists/${encodeURIComponent(listId)}/custom-icon?v=${version}`;
}

/**
 * Resolves the URL for a List payload. `undefined` means the payload did not report
 * custom-icon state at all, so the caller keeps whatever it already knew.
 */
export function resolveListCustomIconUrl(
  list: { id: string; version: number; hasCustomIcon?: boolean },
  previous?: string | null
): string | null | undefined {
  if (list.hasCustomIcon === undefined) return previous;
  return list.hasCustomIcon ? listCustomIconUrl(list.id, list.version) : null;
}
