"use client";

import { ProductShellActions, ProductShellCenter } from "@/components/authenticated-product-shell";
import { Button, OfflineCaptureStatus } from "@uredan/ui";
import { CalendarClockIcon, ChevronLeftIcon, ChevronRightIcon, CircleIcon } from "lucide-react";
import type { ComponentProps, RefObject } from "react";

import type { PlannerMode } from "./planner-core";

/**
 * The range the header chevrons move. A surface that shows one day at a time steps by day; the
 * ordinary multi-day rail keeps its week step.
 */
export type PlannerNavigationRange = "week" | "day";

type PlannerShellControlsProps = {
  navigationRange: PlannerNavigationRange;
  offlineCaptureEnabled: boolean;
  offlineItems: ComponentProps<typeof OfflineCaptureStatus>["items"];
  offlineOnline: boolean;
  onCopyOfflineItem: (title: string) => void;
  onDeleteOfflineItem: (itemId: string) => void;
  onNavigateNext: () => void;
  onNavigatePrevious: () => void;
  onRetryOfflineItem: (itemId: string) => void;
  onReturnToToday: () => void;
  onToggleTimeline: () => void;
  plannerMode: PlannerMode;
  timelinePanelOpen: boolean;
  timelinePanelToggleRef: RefObject<HTMLButtonElement | null>;
};

export function PlannerShellControls({
  navigationRange,
  offlineCaptureEnabled,
  offlineItems,
  offlineOnline,
  onCopyOfflineItem,
  onDeleteOfflineItem,
  onNavigateNext,
  onNavigatePrevious,
  onRetryOfflineItem,
  onReturnToToday,
  onToggleTimeline,
  plannerMode,
  timelinePanelOpen,
  timelinePanelToggleRef
}: PlannerShellControlsProps) {
  return (
    <>
      <ProductShellCenter>
        <>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`Go to previous ${navigationRange}`}
            onClick={onNavigatePrevious}
          >
            <ChevronLeftIcon />
          </Button>
          <Button
            data-planner-range-control
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Return to Today"
            onClick={onReturnToToday}
            className="rounded-full"
          >
            <CircleIcon aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`Go to next ${navigationRange}`}
            onClick={onNavigateNext}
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
        </>
      </ProductShellActions>
    </>
  );
}
