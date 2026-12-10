"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** How long a live region stays empty before a repeated message is set again. */
const REANNOUNCE_DELAY_MS = 100;

/**
 * The text of a polite live region. `announce` empties the region first and sets the message a
 * moment later, so a screen reader announces it again even when it equals the current text, such
 * as a second identical refusal. `setAnnouncement` sets text immediately, as before.
 */
export function useLiveAnnouncement() {
  const [announcement, setText] = useState("");
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelPending = useCallback(() => {
    if (pending.current === null) return;
    clearTimeout(pending.current);
    pending.current = null;
  }, []);

  useEffect(() => cancelPending, [cancelPending]);

  const setAnnouncement = useCallback(
    (message: string) => {
      cancelPending();
      setText(message);
    },
    [cancelPending]
  );

  const announce = useCallback(
    (message: string) => {
      cancelPending();
      setText("");
      pending.current = setTimeout(() => {
        pending.current = null;
        setText(message);
      }, REANNOUNCE_DELAY_MS);
    },
    [cancelPending]
  );

  return { announcement, announce, setAnnouncement };
}
