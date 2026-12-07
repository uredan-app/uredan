"use client";

import { type ReactNode, useSyncExternalStore } from "react";

const subscribe = () => () => {};
const getBrowserOrigin = () => window.location.origin;
const getServerOrigin = () => null;

/** A document's origin is fixed for the lifetime of the layout. */
export function RenderOnOrigin({ origin, children }: { origin: string; children: ReactNode }) {
  const browserOrigin = useSyncExternalStore(subscribe, getBrowserOrigin, getServerOrigin);
  return browserOrigin === origin ? children : null;
}
