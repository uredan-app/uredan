"use client";

import { Tabs } from "@base-ui/react/tabs";
import type { ReactNode } from "react";

import { cn } from "../lib/utils";
import { buttonVariants } from "./button";

export type WorkSourceTab = Readonly<{
  id: string;
  label: string;
  icon: ReactNode;
  panelId: string;
  disabled?: boolean;
  hasNewItems?: boolean;
}>;

export type WorkSourceTabsProps = Readonly<{
  value: string;
  tabs: readonly WorkSourceTab[];
  onValueChange: (value: string) => void;
  ariaLabel?: string;
  className?: string;
}>;

export function WorkSourceTabs({
  value,
  tabs,
  onValueChange,
  ariaLabel = "Work sources",
  className
}: WorkSourceTabsProps) {
  return (
    <Tabs.Root
      value={value}
      onValueChange={(nextValue) => {
        if (typeof nextValue === "string") onValueChange(nextValue);
      }}
      data-slot="work-source-tabs"
      className={cn("shrink-0 border-b border-border/80 bg-background/45", className)}
    >
      <Tabs.List
        aria-label={ariaLabel}
        activateOnFocus
        className="flex min-w-0 flex-wrap items-center gap-0.5 px-1.5"
      >
        {tabs.map((tab) => {
          const active = tab.id === value;
          const accessibleLabel = tab.hasNewItems ? `${tab.label}, new items` : tab.label;
          return (
            <Tabs.Tab
              key={tab.id}
              value={tab.id}
              disabled={tab.disabled}
              aria-label={accessibleLabel}
              aria-controls={tab.panelId}
              title={accessibleLabel}
              data-work-source-tab={tab.id}
              className={cn(
                buttonVariants({ variant: "ghost", size: active ? "xs" : "icon-xs" }),
                "group bg-transparent p-0 text-muted-foreground hover:bg-transparent"
              )}
            >
              <span
                data-work-source-visual={tab.id}
                aria-hidden="true"
                className={cn(
                  "relative inline-flex h-7 items-center justify-center gap-1 rounded-md transition-colors group-hover:bg-accent group-hover:text-accent-foreground",
                  active
                    ? "bg-accent px-2 text-accent-foreground shadow-[inset_0_0_0_1px_var(--border)]"
                    : "w-7"
                )}
              >
                <span className="grid size-3.5 place-items-center [&_svg]:size-3.5">
                  {tab.icon}
                </span>
                {active ? <span className="text-xs">{tab.label}</span> : null}
                {tab.hasNewItems ? (
                  <span
                    data-work-source-new-items={tab.id}
                    className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-info ring-1 ring-background"
                  />
                ) : null}
              </span>
            </Tabs.Tab>
          );
        })}
      </Tabs.List>
    </Tabs.Root>
  );
}
