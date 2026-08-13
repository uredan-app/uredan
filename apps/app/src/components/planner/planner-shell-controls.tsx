"use client";

import { ProductShellActions, ProductShellCenter } from "@/components/authenticated-product-shell";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  OfflineCaptureStatus
} from "@uredan/ui";
import {
  CalendarClockIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CreditCardIcon,
  LogOutIcon,
  PlusIcon,
  SettingsIcon
} from "lucide-react";
import type { ComponentProps, RefObject } from "react";

import type { PlannerUser } from "../planner-types";
import type { PlannerMode } from "./planner-core";

type PlannerShellControlsProps = {
  offlineCaptureEnabled: boolean;
  offlineItems: ComponentProps<typeof OfflineCaptureStatus>["items"];
  offlineOnline: boolean;
  onCopyOfflineItem: (title: string) => void;
  onDeleteOfflineItem: (itemId: string) => void;
  onNextWeek: () => void;
  onOpenPricing: () => void;
  onOpenQuickAdd: () => void;
  onOpenSettings: () => void;
  onPreviousWeek: () => void;
  onRetryOfflineItem: (itemId: string) => void;
  onReturnToToday: () => void;
  onSignOut: () => void;
  onToggleTimeline: () => void;
  plannerMode: PlannerMode;
  quickAddReadOnly: boolean;
  quickAddTriggerRef: RefObject<HTMLButtonElement | null>;
  timelinePanelOpen: boolean;
  timelinePanelToggleRef: RefObject<HTMLButtonElement | null>;
  user: PlannerUser;
  userInitials: string;
  weekLabel: string;
};

export function PlannerShellControls({
  offlineCaptureEnabled,
  offlineItems,
  offlineOnline,
  onCopyOfflineItem,
  onDeleteOfflineItem,
  onNextWeek,
  onOpenPricing,
  onOpenQuickAdd,
  onOpenSettings,
  onPreviousWeek,
  onRetryOfflineItem,
  onReturnToToday,
  onSignOut,
  onToggleTimeline,
  plannerMode,
  quickAddReadOnly,
  quickAddTriggerRef,
  timelinePanelOpen,
  timelinePanelToggleRef,
  user,
  userInitials,
  weekLabel
}: PlannerShellControlsProps) {
  return (
    <>
      <ProductShellCenter>
        <>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Go to previous week"
            onClick={onPreviousWeek}
          >
            <ChevronLeftIcon />
          </Button>
          <button
            data-planner-range-control
            type="button"
            onClick={onReturnToToday}
            title="Return to this week and Today"
            className="min-w-0 rounded-md px-3 py-2 text-center outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring sm:min-w-36"
          >
            <span className="block truncate text-sm font-semibold">{weekLabel}</span>
          </button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Go to next week"
            onClick={onNextWeek}
          >
            <ChevronRightIcon />
          </Button>
        </>
      </ProductShellCenter>

      <ProductShellActions>
        <>
          {offlineCaptureEnabled ? (
            <OfflineCaptureStatus
              items={offlineItems}
              online={offlineOnline}
              onRetry={onRetryOfflineItem}
              onCopy={onCopyOfflineItem}
              onDelete={onDeleteOfflineItem}
              className="max-w-32 shrink-0 overflow-hidden px-2 max-sm:text-[0px] sm:max-w-none"
            />
          ) : null}

          {plannerMode === "tasks" ? (
            <Button
              ref={timelinePanelToggleRef}
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Timeline"
              aria-expanded={timelinePanelOpen}
              aria-controls="planner-timeline-panel"
              title="Timeline"
              className="hidden md:inline-flex"
              onClick={onToggleTimeline}
            >
              <CalendarClockIcon aria-hidden="true" />
            </Button>
          ) : null}

          <Button
            ref={quickAddTriggerRef}
            data-quick-add-trigger
            type="button"
            size="sm"
            onClick={onOpenQuickAdd}
            disabled={quickAddReadOnly}
            className="hidden sm:inline-flex"
          >
            <PlusIcon />
            New task
            <span className="text-[0.625rem] opacity-70">Q</span>
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger
              className="grid size-9 place-content-center rounded-full border border-border bg-muted text-xs font-semibold outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={`Open account menu for ${user.email}`}
            >
              {userInitials}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>
                <span className="block max-w-52 truncate text-foreground">
                  {user.name || "Your account"}
                </span>
                <span className="block max-w-52 truncate font-normal">{user.email}</span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={onOpenPricing}>
                <CreditCardIcon />
                Plans and billing
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onOpenSettings}>
                <SettingsIcon />
                Settings
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={onSignOut}>
                <LogOutIcon />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      </ProductShellActions>
    </>
  );
}
