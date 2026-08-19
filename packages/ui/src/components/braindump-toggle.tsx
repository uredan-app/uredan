"use client";

import { InboxIcon } from "lucide-react";
import { forwardRef } from "react";

import { cn } from "../lib/utils";
import { Button, type ButtonProps } from "./button";

export type BraindumpToggleProps = Omit<
  ButtonProps,
  "aria-controls" | "aria-expanded" | "children" | "size" | "title" | "variant"
> & {
  count?: number;
  expanded: boolean;
  panelId: string;
};

const BraindumpToggle = forwardRef<HTMLButtonElement, BraindumpToggleProps>(
  ({ className, count = 0, expanded, panelId, ...props }, ref) => {
    const action = expanded ? "Hide Braindump" : "Show Braindump";
    const normalizedCount = Math.max(0, Math.floor(count));
    const accessibleAction =
      normalizedCount > 0
        ? `${action}, ${normalizedCount} ${normalizedCount === 1 ? "task" : "tasks"}`
        : action;

    return (
      <Button
        {...props}
        ref={ref}
        type="button"
        variant={expanded ? "secondary" : "ghost"}
        size="icon-sm"
        data-slot="braindump-toggle"
        data-state={expanded ? "expanded" : "collapsed"}
        aria-controls={panelId}
        aria-expanded={expanded}
        title={accessibleAction}
        className={cn("shrink-0", className)}
      >
        <span
          data-braindump-toggle-icon
          className="relative grid size-8 shrink-0 place-items-center rounded-md"
          aria-hidden="true"
        >
          <InboxIcon className="!size-4" />
          {normalizedCount > 0 ? (
            <span
              data-braindump-toggle-count
              className="absolute -right-1.5 -top-1 grid min-w-4 place-content-center rounded-full bg-primary px-1 text-[0.625rem] font-medium leading-4 text-primary-foreground"
            >
              {normalizedCount > 99 ? "99+" : normalizedCount}
            </span>
          ) : null}
        </span>
        <span className="sr-only">{accessibleAction}</span>
      </Button>
    );
  }
);

BraindumpToggle.displayName = "BraindumpToggle";

export { BraindumpToggle };
