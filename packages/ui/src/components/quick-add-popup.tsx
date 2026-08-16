"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { XIcon } from "lucide-react";
import { useLayoutEffect, useState, type ReactNode, type RefObject } from "react";

import { cn } from "../lib/utils";
import { buttonVariants } from "./button";

export type QuickAddPopupProps = {
  children: ReactNode;
  className?: string;
  onOpenChange: (open: boolean) => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
};

function QuickAddPopup({ children, className, onOpenChange, returnFocusRef }: QuickAddPopupProps) {
  const [desktopPosition, setDesktopPosition] = useState<{
    top: number;
    right: number;
  } | null>(null);

  useLayoutEffect(() => {
    function updatePosition() {
      if (window.innerWidth < 768) {
        setDesktopPosition(null);
        return;
      }
      const trigger = returnFocusRef?.current;
      if (!trigger || trigger.getClientRects().length === 0) {
        setDesktopPosition(null);
        return;
      }
      const bounds = trigger.getBoundingClientRect();
      setDesktopPosition({
        top: Math.max(12, Math.min(bounds.bottom + 8, window.innerHeight - 64)),
        right: Math.max(12, window.innerWidth - bounds.right)
      });
    }

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [returnFocusRef]);

  return (
    <DialogPrimitive.Root
      open
      modal={false}
      onOpenChange={(open, eventDetails) => {
        if (open) return;
        if (eventDetails.reason === "focus-out") {
          eventDetails.cancel();
          return;
        }
        onOpenChange(false);
        if (eventDetails.reason === "escape-key" || eventDetails.reason === "close-press") {
          requestAnimationFrame(() => returnFocusRef?.current?.focus());
        }
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop
          data-slot="quick-add-popup-backdrop"
          className="fixed inset-0 z-40 bg-transparent"
        />
        <DialogPrimitive.Popup
          aria-label="Quick Add"
          data-slot="quick-add-popup"
          initialFocus={false}
          finalFocus={false}
          style={desktopPosition ?? undefined}
          className={cn(
            "fixed inset-x-3 bottom-[var(--uredan-mobile-navigation-clearance,calc(5rem+env(safe-area-inset-bottom)))] z-50 mx-auto max-w-xl outline-none md:inset-x-auto md:bottom-auto md:right-5 md:top-28 md:w-[28rem]",
            className
          )}
        >
          <DialogPrimitive.Close
            aria-label="Close Quick Add"
            title="Close Quick Add"
            className={cn(
              buttonVariants({ variant: "ghost", size: "icon-xs" }),
              "absolute right-2 top-2 z-10"
            )}
          >
            <XIcon aria-hidden="true" />
          </DialogPrimitive.Close>
          {children}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export { QuickAddPopup };
