import type { ReactNode } from "react";
import { createPortal } from "react-dom";

// Test-only surroundings. Hosts, drag intent, source controls and transport
// parsers remain real; no production route or authentication adapter uses this.
export const AUTHENTICATED_PRODUCT_IDENTITY_ID = "synthetic-product-identity";
export const ProductShellActions = ({ children }: { children: ReactNode }) =>
  createPortal(children, document.getElementById("synthetic-shell-actions")!);
export const ProductShellCenter = ({ children }: { children: ReactNode }) =>
  createPortal(children, document.getElementById("synthetic-shell-center")!);
export const useProductShellAccount = () => undefined;
export const useProductShellQuickAdd = () => undefined;
export const useAuthenticatedProductShell = () => ({
  braindumpCollapsed: false,
  mobilePlannerView: "braindump",
  initializeMobilePlannerView: () => undefined,
  focusBraindumpToggle: () => undefined,
  setBraindumpCollapsed: () => undefined,
  setMobileNavigationHidden: () => undefined,
  setMobilePlannerView: () => undefined
});
