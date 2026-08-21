/**
 * A label only has a custom-icon URL when the server reported a stored icon. Deriving one for
 * every label would make each standard label glyph request the icon route and fall back on a 404,
 * once per rendered icon. The label version is carried in the query so a replaced icon gets a new
 * URL and the response stays cacheable.
 */
export function labelCustomIconUrl(labelId: string, version: number): string {
  return `/api/task-system/labels/${encodeURIComponent(labelId)}/custom-icon?v=${version}`;
}

/**
 * Resolves the URL for a label payload. `undefined` means the payload did not report custom-icon
 * state at all, so the caller keeps whatever it already knew — re-keyed to the reported version so
 * an unrelated rename or recolor still busts the cached image.
 */
export function resolveLabelCustomIconUrl(
  label: { id: string; version: number; hasCustomIcon?: boolean },
  previous?: string | null
): string | null {
  const hasCustomIcon = label.hasCustomIcon ?? Boolean(previous);
  return hasCustomIcon ? labelCustomIconUrl(label.id, label.version) : null;
}
