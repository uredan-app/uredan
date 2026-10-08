"use client";

import { type ReactNode, useRef } from "react";

import { Dialog, DialogContent, DialogTitle } from "./dialog";

export type TaskDetailsDialogProps = {
  open: boolean;
  taskTitle: string;
  onClose: () => void;
  children: ReactNode;
};

export function TaskDetailsDialog({ open, taskTitle, onClose, children }: TaskDetailsDialogProps) {
  const contentRef = useRef<HTMLDivElement>(null);

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && open) onClose();
      }}
    >
      {open ? (
        <DialogContent
          ref={contentRef}
          data-task-details-dialog
          aria-modal="true"
          showCloseButton={false}
          initialFocus={() =>
            contentRef.current?.querySelector<HTMLButtonElement>("[data-task-inspector-close]") ??
            null
          }
          className="gap-0 overflow-hidden p-0 max-md:left-0 max-md:top-0 max-md:h-[100dvh] max-md:max-h-none max-md:w-full max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-none max-md:border-0 max-md:pb-[env(safe-area-inset-bottom)] max-md:pt-[env(safe-area-inset-top)] md:h-[min(46rem,calc(100dvh-3rem))] md:max-h-[calc(100dvh-3rem)] md:max-w-2xl"
        >
          <DialogTitle className="sr-only">Task details for {taskTitle}</DialogTitle>
          {children}
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
