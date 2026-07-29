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
  signingOut: boolean;
  error: string | null;
  onOpenChange: (open: boolean) => void;
  onDiscardAndSignOut: () => void;
};

export function PlannerSignOutDialog({
  open,
  pendingCount,
  conflictCount,
  signingOut,
  error,
  onOpenChange,
  onDiscardAndSignOut
}: PlannerSignOutDialogProps) {
  const changeCount = pendingCount + conflictCount;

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
            {changeCount === 1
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
