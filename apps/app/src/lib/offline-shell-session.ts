/**
 * Session check for the cached Planner and Tasks shells.
 *
 * The worker serves a shell when the network fails, and for `/planner*` also when
 * it does not answer within four seconds. In the second case, and whenever the
 * browser reports itself online, the server may still be reachable, and the account
 * that owns the device-local replica may have signed out or changed. Before showing
 * replica data, the shell therefore asks the server, with a short bound, who is
 * signed in. A check that cannot complete behaves as offline.
 */
export const OFFLINE_SHELL_SESSION_PATH = "/offline/session";
export const OFFLINE_SHELL_SESSION_TIMEOUT_MS = 3_000;
export const OFFLINE_SHELL_SIGN_IN_PATH = "/sign-in";

export type OfflineShellSessionResult =
  /** The signed-in account owns the replica. */
  | "verified"
  /** Offline, timed out, or the server failed: show the replica as offline. */
  | "unavailable"
  /** No session, or a different account: go to sign-in instead of the replica. */
  | "signed-out";

export type OfflineShellSessionOptions = {
  online?: boolean;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
};

export async function checkOfflineShellSession(
  ownerId: string,
  options: OfflineShellSessionOptions = {}
): Promise<OfflineShellSessionResult> {
  const online = options.online ?? (typeof navigator === "undefined" || navigator.onLine !== false);
  const fetcher = options.fetch ?? globalThis.fetch;
  if (!online || !fetcher) return "unavailable";

  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? OFFLINE_SHELL_SESSION_TIMEOUT_MS
  );
  try {
    const response = await fetcher(OFFLINE_SHELL_SESSION_PATH, {
      cache: "no-store",
      credentials: "same-origin",
      headers: { accept: "application/json" },
      signal: controller.signal
    });
    if (response.status === 401 || response.status === 403) return "signed-out";
    if (!response.ok) return "unavailable";
    const payload = (await response.json()) as { ownerId?: unknown };
    return payload.ownerId === ownerId ? "verified" : "signed-out";
  } catch {
    return "unavailable";
  } finally {
    clearTimeout(timeoutId);
  }
}
