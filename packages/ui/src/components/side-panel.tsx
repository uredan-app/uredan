"use client";

import { PanelLeftCloseIcon, PanelRightCloseIcon } from "lucide-react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";

export type SidePanelProps = Omit<ComponentPropsWithoutRef<"aside">, "title"> & {
  ariaLabel: string;
  side: "left" | "right";
  heading?: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  topNavigation?: ReactNode;
  headerAction?: ReactNode;
  closeLabel?: string;
  onClose?: () => void;
  showHeader?: boolean;
  surface?: "card" | "responsive";
  headerClassName?: string;
  contentId?: string;
  contentClassName?: string;
};

function SidePanel({
  ariaLabel,
  side,
  heading,
  description,
  icon,
  topNavigation,
  headerAction,
  closeLabel,
  onClose,
  showHeader = true,
  surface = "card",
  headerClassName,
  contentId,
  contentClassName,
  className,
  children,
  ...props
}: SidePanelProps) {
  const CollapseIcon = side === "left" ? PanelLeftCloseIcon : PanelRightCloseIcon;
  const actions =
    headerAction || onClose ? (
      <div data-side-panel-actions className="flex shrink-0 items-center gap-1">
        {headerAction}
        {onClose ? (
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={closeLabel ?? `Collapse ${ariaLabel}`}
            onClick={onClose}
          >
            <CollapseIcon data-side-panel-collapse-icon={side} />
          </Button>
        ) : null}
      </div>
    ) : null;

  return (
    <aside
      {...props}
      data-slot="side-panel"
      data-side={side}
      aria-label={ariaLabel}
      className={cn(
        "relative z-30 flex min-h-0 min-w-0 flex-col overflow-hidden text-foreground md:isolate",
        surface === "responsive"
          ? "w-full bg-transparent md:rounded-xl md:border md:border-border md:bg-background/80 md:shadow-lg md:backdrop-blur-xl"
          : "rounded-xl border border-border bg-background/80 shadow-lg backdrop-blur-xl",
        className
      )}
    >
      {showHeader ? (
        topNavigation
      ) : topNavigation || actions ? (
        <div
          data-slot="side-panel-top-navigation"
          className="flex shrink-0 items-start border-b border-border/80 bg-background/45 [&_[data-slot=work-source-tabs]]:border-b-0 [&_[data-slot=work-source-tabs]]:bg-transparent"
        >
          <div className="min-w-0 flex-1">{topNavigation}</div>
          {actions ? <div className="shrink-0 px-1.5">{actions}</div> : null}
        </div>
      ) : null}
      {showHeader ? (
        <header
          data-slot="side-panel-header"
          className={cn(
            "flex min-h-16 shrink-0 items-center justify-between gap-3 border-b border-border/80 px-4 py-3",
            headerClassName
          )}
        >
          <div className="flex min-w-0 items-start gap-2">
            {icon ? (
              <span
                data-side-panel-feature-icon
                aria-hidden="true"
                className="mt-0.5 grid size-4 shrink-0 place-items-center text-muted-foreground [&_svg]:size-4"
              >
                {icon}
              </span>
            ) : null}
            <div className="min-w-0">
              {heading ? <h2 className="truncate text-sm font-semibold">{heading}</h2> : null}
              {description ? (
                <p className="mt-0.5 truncate text-xs text-muted-foreground">{description}</p>
              ) : null}
            </div>
          </div>
          {actions}
        </header>
      ) : null}

      <div
        id={contentId}
        data-slot="side-panel-content"
        className={cn("flex min-h-0 flex-1 flex-col", contentClassName)}
      >
        {children}
      </div>
    </aside>
  );
}

export { SidePanel };
