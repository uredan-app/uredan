"use client";

import { CalendarPlusIcon } from "lucide-react";
import { type PointerEvent, type ReactNode, useRef } from "react";

import { cn } from "../lib/utils";
import { EmptyState } from "./empty-state";
import { TaskCard, type TaskCardTask } from "./task-card";
import { TaskComposer, type TaskComposerSubmitOptions } from "./task-composer";

export type DayColumnProps = {
  dateLabel: string;
  dateAccessibleLabel?: string;
  destinationId?: string;
  tasks: TaskCardTask[];
  renderTask?: (task: TaskCardTask, index: number) => ReactNode;
  children?: ReactNode;
  onAddTask?: (title: string, options: TaskComposerSubmitOptions) => void | Promise<void>;
  emptyTitle?: string;
  emptyDescription?: string;
  readOnly?: boolean;
  isToday?: boolean;
  onSwipePrevious?: () => void;
  onSwipeNext?: () => void;
  className?: string;
};

type SwipeOrigin = {
  pointerId: number;
  x: number;
  y: number;
};

const DAY_SWIPE_DISTANCE = 56;
const DAY_SWIPE_INTERACTIVE_SELECTOR =
  'a, button, input, textarea, select, [role="button"], [data-task-id], [data-slot="task-card"], [data-slot="task-composer"], [data-no-day-swipe]';

function calculateRemainingMinutes(tasks: TaskCardTask[]): number {
  return tasks.reduce(
    (total, task) => (task.completed ? total : total + (task.plannedMinutes ?? 0)),
    0
  );
}

function DayColumn({
  dateLabel,
  dateAccessibleLabel = dateLabel,
  destinationId = dateLabel,
  tasks,
  renderTask,
  children,
  onAddTask,
  emptyTitle = "A clear day",
  emptyDescription = "Add a task or move one here from your Braindump.",
  readOnly = false,
  isToday = false,
  onSwipePrevious,
  onSwipeNext,
  className
}: DayColumnProps) {
  const swipeOriginRef = useRef<SwipeOrigin | null>(null);
  const swipeEnabled = Boolean(onSwipePrevious || onSwipeNext);
  const taskContent =
    children ??
    tasks.map((task, index) =>
      renderTask ? renderTask(task, index) : <TaskCard key={task.id} task={task} readOnly />
    );

  function handlePointerDown(event: PointerEvent<HTMLElement>) {
    const target = event.target instanceof Element ? event.target : null;
    if (
      !swipeEnabled ||
      event.pointerType !== "touch" ||
      !event.isPrimary ||
      target?.closest(DAY_SWIPE_INTERACTIVE_SELECTOR)
    ) {
      swipeOriginRef.current = null;
      return;
    }

    swipeOriginRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY
    };
  }

  function handlePointerUp(event: PointerEvent<HTMLElement>) {
    const origin = swipeOriginRef.current;
    swipeOriginRef.current = null;
    if (!origin || origin.pointerId !== event.pointerId) return;

    const horizontalDistance = event.clientX - origin.x;
    const verticalDistance = event.clientY - origin.y;
    if (
      Math.abs(horizontalDistance) < DAY_SWIPE_DISTANCE ||
      Math.abs(horizontalDistance) <= Math.abs(verticalDistance)
    ) {
      return;
    }

    if (horizontalDistance < 0) {
      onSwipeNext?.();
    } else {
      onSwipePrevious?.();
    }
  }

  return (
    <section
      data-slot="day-column"
      data-today={isToday || undefined}
      data-swipe-navigation={swipeEnabled || undefined}
      aria-label={`${dateAccessibleLabel} tasks`}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        swipeOriginRef.current = null;
      }}
      className={cn(
        "flex min-h-[30rem] w-full min-w-0 flex-col bg-transparent sm:min-w-72",
        swipeEnabled && "touch-pan-y",
        className
      )}
    >
      <header className="hidden min-h-12 items-center px-1 py-2 md:flex">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold">{dateLabel}</h2>
        </div>
      </header>

      {onAddTask ? (
        <TaskComposer
          destinationId={destinationId}
          destinationLabel={dateAccessibleLabel}
          onSubmit={onAddTask}
          readOnly={readOnly}
          className="py-2"
        />
      ) : null}

      <div className="flex flex-1 flex-col gap-3 py-2">
        {tasks.length === 0 && !children ? (
          <EmptyState
            compact
            icon={<CalendarPlusIcon />}
            title={emptyTitle}
            description={emptyDescription}
            className="my-auto"
          />
        ) : (
          taskContent
        )}
      </div>
    </section>
  );
}

export { DayColumn, calculateRemainingMinutes };
