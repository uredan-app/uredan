/**
 * Notices for a failed refresh of the List and label catalogs that Planner and Tasks keep in the
 * replica. A cached catalog keeps those controls usable, so a refresh that fails while offline
 * is not reported, and an online failure says the device's saved catalog is still in use.
 */
export type CatalogRefreshFailureInput = {
  /** Whether a catalog saved on this device is available. */
  cached: boolean;
  /** Whether the failure came from being offline or unreachable. */
  offline: boolean;
  /** The message for a failure with no saved catalog. */
  uncachedMessage: string;
  /** The plural noun for the refreshed entity, for example "Lists" or "Labels". */
  subject: string;
};

export function catalogRefreshFailureNotice({
  cached,
  offline,
  uncachedMessage,
  subject
}: CatalogRefreshFailureInput): string | null {
  if (!cached) return uncachedMessage;
  if (offline) return null;
  return `${subject} could not be refreshed. Showing the ${subject.toLocaleLowerCase("en")} saved on this device.`;
}

/** A network failure (`fetch` rejects with a TypeError) or a browser that reports offline. */
export function isOfflineCatalogFailure(error: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return error instanceof TypeError;
}
