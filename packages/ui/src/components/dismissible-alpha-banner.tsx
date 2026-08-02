"use client";

import { XIcon } from "lucide-react";
import { type MouseEvent, useSyncExternalStore } from "react";

import { ALPHA_NOTICE_STORAGE_KEY, AlphaBanner, type AlphaBannerProps } from "./alpha-banner";
import { Button } from "./button";

const ALPHA_NOTICE_CHANGE_EVENT = "uredan-alpha-notice-change";

export type DismissibleAlphaBannerProps = Omit<AlphaBannerProps, "dismissAction"> & {
  focusTargetId?: string;
};

function subscribeToDismissal(onStoreChange: () => void) {
  const handleStorage = (event: StorageEvent) => {
    if (event.key === ALPHA_NOTICE_STORAGE_KEY) onStoreChange();
  };
  window.addEventListener("storage", handleStorage);
  window.addEventListener(ALPHA_NOTICE_CHANGE_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", handleStorage);
    window.removeEventListener(ALPHA_NOTICE_CHANGE_EVENT, onStoreChange);
  };
}

function getDismissedSnapshot() {
  if (document.documentElement.dataset.alphaNoticeDismissed === "true") return true;
  try {
    return window.localStorage.getItem(ALPHA_NOTICE_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function getServerDismissedSnapshot() {
  return false;
}

function DismissibleAlphaBanner({ focusTargetId, ...props }: DismissibleAlphaBannerProps) {
  const dismissed = useSyncExternalStore(
    subscribeToDismissal,
    getDismissedSnapshot,
    getServerDismissedSnapshot
  );

  function dismiss(event: MouseEvent<HTMLButtonElement>) {
    const shouldReturnFocus = event.detail === 0;
    const focusTarget = focusTargetId ? document.getElementById(focusTargetId) : null;

    try {
      window.localStorage.setItem(ALPHA_NOTICE_STORAGE_KEY, "true");
    } catch {
      // Keep the current interaction successful without claiming persistence.
    }
    document.documentElement.dataset.alphaNoticeDismissed = "true";
    window.dispatchEvent(new Event(ALPHA_NOTICE_CHANGE_EVENT));

    if (shouldReturnFocus && focusTarget) {
      requestAnimationFrame(() => focusTarget.focus({ preventScroll: true }));
    }
  }

  if (dismissed) return null;

  return (
    <AlphaBanner
      {...props}
      dismissAction={
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Dismiss alpha notice"
          title="Dismiss alpha notice"
          onClick={dismiss}
        >
          <XIcon />
        </Button>
      }
    />
  );
}

export { DismissibleAlphaBanner };
