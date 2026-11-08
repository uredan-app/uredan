/**
 * Apply-when-idle page reloads.
 *
 * A reload is safe for committed work because task changes and the outbox live in
 * IndexedDB, but it can still discard what the user is doing right now: text being
 * typed, a modal dialog, or a drag. A reload therefore waits until the page is
 * hidden or has had no input for a while, and never fires while an editable field
 * has focus or a modal dialog is open.
 *
 * Base UI Dialog, AlertDialog-style `DialogContent role="alertdialog"`, Sheet, and
 * Drawer popups render `role="dialog"` or `role="alertdialog"` without
 * `aria-modal`, so those roles count as modal. Popovers also use `role="dialog"`,
 * but every popover goes through `@uredan/ui` `PopoverContent`
 * (`data-slot="popover-content"`), and they are not a guard: hover popovers such as
 * a day's progress breakdown can stay open indefinitely, and an idle or hidden tab
 * is not using them.
 */
export const IDLE_RELOAD_INACTIVITY_MS = 60_000;
export const IDLE_RELOAD_CHECK_INTERVAL_MS = 5_000;

const ACTIVITY_EVENTS = [
  "pointerdown",
  "pointermove",
  "keydown",
  "wheel",
  "touchstart",
  "input",
  "scroll"
] as const;

const OPEN_POPUP = ":not([data-closed]):not([hidden])";
const BLOCKING_SURFACE_SELECTOR = [
  '[aria-modal="true"]',
  "dialog[open]",
  `[role="alertdialog"]${OPEN_POPUP}`,
  `[role="dialog"]${OPEN_POPUP}:not([data-slot="popover-content"])`
].join(", ");

export type IdleReloadState = {
  visibility: DocumentVisibilityState;
  online: boolean;
  editing: boolean;
  blockingSurfaceOpen: boolean;
  inactiveForMs: number;
};

export function idleReloadReady(
  state: IdleReloadState,
  inactivityMs = IDLE_RELOAD_INACTIVITY_MS
): boolean {
  // Offline, a reload would trade a working page for whatever the worker can serve.
  if (!state.online) return false;
  if (state.editing || state.blockingSurfaceOpen) return false;
  if (state.visibility === "hidden") return true;
  return state.inactiveForMs >= inactivityMs;
}

export function isEditableElement(element: Element | null | undefined): boolean {
  if (!element) return false;
  const tagName = element.tagName.toLowerCase();
  if (tagName === "textarea" || tagName === "select") return true;
  if (tagName === "input") {
    const type = (element.getAttribute("type") ?? "text").toLowerCase();
    return ![
      "button",
      "checkbox",
      "color",
      "file",
      "hidden",
      "radio",
      "range",
      "reset",
      "submit"
    ].includes(type);
  }
  return (element as HTMLElement).isContentEditable === true;
}

export function hasBlockingSurface(root: Pick<Document, "querySelector">): boolean {
  return root.querySelector(BLOCKING_SURFACE_SELECTOR) !== null;
}

export type IdleReloadOptions = {
  reload?: () => void;
  inactivityMs?: number;
  checkIntervalMs?: number;
  now?: () => number;
};

let pendingReload: { cancel(): void } | null = null;

/**
 * Reloads the current page once it is idle. Repeated calls share one pending
 * reload. The returned function cancels it.
 */
export function scheduleIdleReload(options: IdleReloadOptions = {}): () => void {
  if (typeof window === "undefined") return () => undefined;
  if (pendingReload) return pendingReload.cancel;

  const now = options.now ?? (() => Date.now());
  const inactivityMs = options.inactivityMs ?? IDLE_RELOAD_INACTIVITY_MS;
  const reload = options.reload ?? (() => window.location.reload());
  let lastActivityAt = now();
  let active = true;

  const recordActivity = () => {
    lastActivityAt = now();
  };
  const check = () => {
    if (!active) return;
    const ready = idleReloadReady(
      {
        visibility: document.visibilityState,
        online: navigator.onLine !== false,
        editing: isEditableElement(document.activeElement),
        blockingSurfaceOpen: hasBlockingSurface(document),
        inactiveForMs: now() - lastActivityAt
      },
      inactivityMs
    );
    if (!ready) return;
    cancel();
    reload();
  };
  const intervalId = window.setInterval(
    check,
    options.checkIntervalMs ?? IDLE_RELOAD_CHECK_INTERVAL_MS
  );
  const cancel = () => {
    active = false;
    window.clearInterval(intervalId);
    for (const type of ACTIVITY_EVENTS) {
      window.removeEventListener(type, recordActivity, { capture: true });
    }
    document.removeEventListener("visibilitychange", check);
    window.removeEventListener("online", check);
    if (pendingReload?.cancel === cancel) pendingReload = null;
  };

  for (const type of ACTIVITY_EVENTS) {
    window.addEventListener(type, recordActivity, { capture: true, passive: true });
  }
  document.addEventListener("visibilitychange", check);
  window.addEventListener("online", check);
  pendingReload = { cancel };
  // A page that is already hidden can reload right away.
  queueMicrotask(check);
  return cancel;
}
