"use client";

import { InboxIcon } from "lucide-react";
import { forwardRef, type ReactNode } from "react";

import { cn } from "../lib/utils";
import { Button, type ButtonProps } from "./button";

export type BraindumpToggleProps = Omit<
  ButtonProps,
  "aria-controls" | "aria-expanded" | "children" | "size" | "title" | "variant"
> & {
  expanded: boolean;
  identity: ReactNode;
  panelId: string;
};

const BraindumpToggle = forwardRef<HTMLButtonElement, BraindumpToggleProps>(
  ({ className, expanded, identity, panelId, ...props }, ref) => {
    const action = expanded ? "Hide Braindump" : "Show Braindump";

    return (
      <Button
        {...props}
        ref={ref}
        type="button"
        variant="ghost"
        size="sm"
        data-slot="braindump-toggle"
        data-state={expanded ? "expanded" : "collapsed"}
        aria-controls={panelId}
        aria-expanded={expanded}
        title={action}
        className={cn("h-9 min-h-9 min-w-0 gap-2 px-1.5", className)}
      >
        <span
          data-braindump-toggle-identity
          className="grid size-[30px] shrink-0 place-items-center [&_svg]:!size-[30px]"
        >
          {identity}
        </span>
        <span
          data-braindump-toggle-icon
          className={cn(
            "grid size-6 shrink-0 place-items-center rounded-md border border-border bg-background text-muted-foreground transition-colors",
            expanded && "bg-accent text-accent-foreground"
          )}
          aria-hidden="true"
        >
          <InboxIcon className="!size-3.5" />
        </span>
        <span className="sr-only">{action}</span>
      </Button>
    );
  }
);

BraindumpToggle.displayName = "BraindumpToggle";

export { BraindumpToggle };
