"use client";

import { ProductShellActions, ProductShellCenter } from "@/components/authenticated-product-shell";
import { Button, OfflineCaptureStatus } from "@uredan/ui";
import { CalendarClockIcon, ChevronLeftIcon, ChevronRightIcon, CircleIcon } from "lucide-react";
import type { ComponentProps, RefObject } from "react";

import type { PlannerMode } from "./planner-core";

type PlannerShellControlsProps = {
  offlineCaptureEnabled: boolean;
  offlineItems: ComponentProps<typeof OfflineCaptureStatus>["items"];
  offlineOnline: boolean;
  onCopyOfflineItem: (title: string) => void;
  onDeleteOfflineItem: (itemId: string) => void;
  onNextWeek: () => void;
  onPreviousWeek: () => void;
  onRetryOfflineItem: (itemId: string) => void;
  onReturnToToday: () => void;
  onToggleTimeline: () => void;
  plannerMode: PlannerMode;
  timelinePanelOpen: boolean;
  timelinePanelToggleRef: RefObject<HTMLButtonElement | null>;
};

export function PlannerShellControls({
  offlineCaptureEnabled,
  offlineItems,
  offlineOnline,
  onCopyOfflineItem,
  onDeleteOfflineItem,
  onNextWeek,
  onPreviousWeek,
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
            aria-label="Go to previous week"
            onClick={onPreviousWeek}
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
        </>
      </ProductShellActions>
    </>
  );
}
