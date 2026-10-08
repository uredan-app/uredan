"use client";

import type { SyncActivityTracker } from "@/lib/sync-activity";
import { PlannerSyncStatus } from "./planner-sync-status";
import { ProductShellActions, ProductShellCenter } from "@/components/authenticated-product-shell";
import { Button, OfflineCaptureStatus } from "@uredan/ui";
import {
  CalendarClockIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleIcon,
  SlidersHorizontalIcon
} from "lucide-react";
import type { ComponentProps, RefObject } from "react";

import type { PlannerMode } from "./planner-core";

/**
 * The range the header chevrons move. A surface that shows one day at a time steps by day; the
 * ordinary multi-day rail keeps its week step.
 */
export type PlannerNavigationRange = "week" | "day";

type PlannerShellControlsProps = {
  syncActivity: SyncActivityTracker;
  syncPendingCount: number;
  syncOffline: boolean;
  syncNeedsAttention: boolean;
  onReviewSync?: () => void;
  syncTriggerRef: RefObject<HTMLButtonElement | null>;
  timeZone: string;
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
  onShowMobileViews: () => void;
  onToggleTimeline: () => void;
  plannerMode: PlannerMode;
  showMobileViews: boolean;
  mobileViewsOpen: boolean;
  mobileViewsTriggerRef: RefObject<HTMLButtonElement | null>;
  timelinePanelOpen: boolean;
  timelinePanelToggleRef: RefObject<HTMLButtonElement | null>;
};

export function PlannerShellControls({
  syncActivity,
  syncPendingCount,
  syncOffline,
  syncNeedsAttention,
  onReviewSync,
  syncTriggerRef,
  timeZone,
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
  onShowMobileViews,
  onToggleTimeline,
  plannerMode,
  showMobileViews,
  mobileViewsOpen,
  mobileViewsTriggerRef,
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

          {plannerMode === "tasks" && showMobileViews ? (
            <Button
              ref={mobileViewsTriggerRef}
              aria-controls="planner-mobile-quick-links"
              aria-expanded={mobileViewsOpen}
              aria-label="Open Planner views"
              className="md:hidden"
              data-planner-mobile-views-trigger
              onClick={onShowMobileViews}
              size="icon-sm"
              type="button"
              variant="ghost"
            >
              <SlidersHorizontalIcon aria-hidden="true" />
            </Button>
          ) : null}

          <PlannerSyncStatus
            tracker={syncActivity}
            timeZone={timeZone}
            pendingCount={syncPendingCount}
            offline={syncOffline}
            needsAttention={syncNeedsAttention}
            onReview={onReviewSync}
            triggerRef={syncTriggerRef}
          />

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
