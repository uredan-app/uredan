"use client";

import { InboxIcon } from "lucide-react";
import { forwardRef } from "react";

import { cn } from "../lib/utils";
import { Button, type ButtonProps } from "./button";

export type BraindumpToggleProps = Omit<
  ButtonProps,
  "aria-controls" | "aria-expanded" | "children" | "size" | "title" | "variant"
> & {
  expanded: boolean;
  panelId: string;
};

const BraindumpToggle = forwardRef<HTMLButtonElement, BraindumpToggleProps>(
  ({ className, expanded, panelId, ...props }, ref) => {
    const action = expanded ? "Hide Braindump" : "Show Braindump";

    return (
      <Button
        {...props}
        ref={ref}
        type="button"
        variant="ghost"
        size="icon"
        data-slot="braindump-toggle"
        data-state={expanded ? "expanded" : "collapsed"}
        aria-controls={panelId}
        aria-expanded={expanded}
        title={action}
        className={cn("shrink-0", className)}
      >
        <span
          data-braindump-toggle-icon
          className={cn(
            "grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors",
            expanded && "bg-accent text-accent-foreground"
          )}
          aria-hidden="true"
        >
          <InboxIcon className="!size-4" />
        </span>
        <span className="sr-only">{action}</span>
      </Button>
    );
  }
);

BraindumpToggle.displayName = "BraindumpToggle";

export { BraindumpToggle };
