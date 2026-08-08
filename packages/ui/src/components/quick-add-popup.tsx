"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { XIcon } from "lucide-react";
import type { ReactNode, RefObject } from "react";

import { cn } from "../lib/utils";
import { buttonVariants } from "./button";

export type QuickAddPopupProps = {
  children: ReactNode;
  className?: string;
  onOpenChange: (open: boolean) => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
};

function QuickAddPopup({ children, className, onOpenChange, returnFocusRef }: QuickAddPopupProps) {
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
          className={cn(
            "fixed inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-50 mx-auto max-w-xl outline-none md:inset-x-auto md:bottom-auto md:right-5 md:top-28 md:w-[28rem]",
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
