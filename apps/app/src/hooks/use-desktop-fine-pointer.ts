"use client";

import { useEffect, useState } from "react";

const DESKTOP_FINE_POINTER_QUERY = "(min-width: 768px) and (hover: hover) and (pointer: fine)";

export function useDesktopFinePointer() {
  const [matches, setMatches] = useState(false);

  useEffect(() => {
    const media = window.matchMedia(DESKTOP_FINE_POINTER_QUERY);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  return matches;
}
