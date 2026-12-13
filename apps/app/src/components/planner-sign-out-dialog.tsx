"use client";

import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  InlineError,
  buttonVariants
} from "@uredan/ui";
import { LogOutIcon } from "lucide-react";

type PlannerSignOutDialogProps = {
  open: boolean;
  pendingCount: number;
  conflictCount: number;
  /**
   * How many of those changes are files still on this device (ADR 0056, `unsyncedFileCounts`):
   * the question counts them apart.
   */
  fileCount?: number;
  signingOut: boolean;
  error: string | null;
  onOpenChange: (open: boolean) => void;
  onDiscardAndSignOut: () => void;
};

/** "3 planner changes and 2 files have not reached the server." */
function unsyncedWorkSentence(changes: number, files: number): string {
  const fileLabel = files === 1 ? "one file" : `${files} files`;
  if (changes === 0) {
    return files === 1
      ? "One file has not reached the server."
      : `${files} files have not reached the server.`;
  }
  const changeLabel = changes === 1 ? "One planner change" : `${changes} planner changes`;
  return `${changeLabel} and ${fileLabel} have not reached the server.`;
}

export function PlannerSignOutDialog({
  open,
  pendingCount,
  conflictCount,
  fileCount = 0,
  signingOut,
  error,
  onOpenChange,
  onDiscardAndSignOut
}: PlannerSignOutDialogProps) {
  const changeCount = pendingCount + conflictCount;
  const files = Math.min(Math.max(fileCount, 0), changeCount);

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!signingOut) onOpenChange(nextOpen);
      }}
      dismissible={!signingOut}
    >
      <DialogContent closeButtonDisabled={signingOut}>
        <DialogHeader>
          <DialogTitle>Unsynced changes are still on this device</DialogTitle>
          <DialogDescription>
            {files > 0
              ? unsyncedWorkSentence(changeCount - files, files)
              : changeCount === 1
                ? "One planner change has not reached the server."
                : `${changeCount} planner changes have not reached the server.`}{" "}
            Stay signed in to keep them, or discard them and sign out.
          </DialogDescription>
        </DialogHeader>
        {error ? <InlineError>{error}</InlineError> : null}
        <DialogFooter>
          <DialogClose disabled={signingOut} className={buttonVariants({ variant: "outline" })}>
            Keep me signed in
          </DialogClose>
          <Button
            type="button"
            variant="destructive"
            disabled={signingOut}
            onClick={onDiscardAndSignOut}
          >
            <LogOutIcon />
            {signingOut ? "Signing out…" : "Discard and sign out"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
