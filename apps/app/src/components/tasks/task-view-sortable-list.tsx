"use client";

import type { PlannerTask } from "@/lib/planner";
import { TASK_DRAG_INTERACTIVE_SELECTOR } from "@/lib/task-drag";
import { TaskList, cn } from "@uredan/ui";
import type { DragEvent, ReactNode } from "react";
import { useRef, useState } from "react";

const TASK_VIEW_DRAG_TYPE = "application/x-uredan-task-view-card";

export type TaskViewSortableListProps = {
  tasks: readonly PlannerTask[];
  group: string;
  disabled: boolean;
  onMove: (sourceId: string, targetId: string) => Promise<boolean>;
  renderTask: (task: PlannerTask) => ReactNode;
};

export function TaskViewSortableList({
  tasks,
  group,
  disabled,
  onMove,
  renderTask
}: TaskViewSortableListProps) {
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [targetTaskId, setTargetTaskId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const dropHandledRef = useRef(false);

  const sortable = !disabled && tasks.length >= 2;

  function beginDrag(event: DragEvent<HTMLDivElement>, task: PlannerTask) {
    const target = event.target;
    const interactive =
      target instanceof Element ? target.closest(TASK_DRAG_INTERACTIVE_SELECTOR) : null;
    if (interactive && interactive !== event.currentTarget) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(TASK_VIEW_DRAG_TYPE, task.id);
    event.dataTransfer.setData("text/plain", task.id);
    dropHandledRef.current = false;
    setDraggedTaskId(task.id);
    setTargetTaskId(task.id);
    setAnnouncement(`Picked up ${task.title}.`);
  }

  function dragOver(event: DragEvent<HTMLDivElement>, task: PlannerTask) {
    const sourceId = draggedTaskId ?? event.dataTransfer.getData(TASK_VIEW_DRAG_TYPE);
    if (!sourceId || sourceId === task.id) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setTargetTaskId(task.id);
    const targetIndex = tasks.findIndex(({ id }) => id === task.id);
    const source = tasks.find(({ id }) => id === sourceId);
    if (source && targetIndex >= 0) {
      setAnnouncement(`${source.title}, position ${targetIndex + 1} of ${tasks.length}.`);
    }
  }

  function drop(event: DragEvent<HTMLDivElement>, targetId: string) {
    event.preventDefault();
    dropHandledRef.current = true;
    const sourceId = draggedTaskId ?? event.dataTransfer.getData(TASK_VIEW_DRAG_TYPE);
    const task = tasks.find(({ id }) => id === sourceId);
    const sourceIndex = tasks.findIndex(({ id }) => id === sourceId);
    const targetIndex = tasks.findIndex(({ id }) => id === targetId);
    setDraggedTaskId(null);
    setTargetTaskId(null);
    if (!task || sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) {
      if (task && sourceIndex >= 0) {
        setAnnouncement(`${task.title} stayed at position ${sourceIndex + 1}.`);
      }
      return;
    }
    void onMove(sourceId, targetId).then((moved) => {
      setAnnouncement(
        moved
          ? `${task.title} moved to position ${targetIndex + 1}.`
          : `Could not move ${task.title}.`
      );
    });
  }

  function cancelDrag() {
    if (draggedTaskId && !dropHandledRef.current) setAnnouncement("Task move cancelled.");
    dropHandledRef.current = false;
    setDraggedTaskId(null);
    setTargetTaskId(null);
  }

  // The reorder affordance only becomes available after the client resolves a
  // fine pointer, so the row wrapper stays mounted either way. Swapping the row
  // between a fragment and a wrapper remounts each card and leaves its context
  // menu trigger without its handlers.
  return (
    <>
      <p className="sr-only" role="status" aria-live="assertive" aria-atomic="true">
        {announcement}
      </p>
      <TaskList data-task-view-drag-group={sortable ? group : undefined}>
        {tasks.map((task) => (
          <div
            key={task.id}
            draggable={sortable || undefined}
            data-task-view-sortable={sortable ? task.id : undefined}
            data-task-view-dragging={(sortable && draggedTaskId === task.id) || undefined}
            data-task-view-dropping={(sortable && targetTaskId === task.id) || undefined}
            className={cn(
              "relative min-w-0",
              sortable &&
                "cursor-grab transition-opacity motion-reduce:transition-none [&_button]:cursor-pointer [&_[data-task-card-details]]:cursor-grab",
              sortable && draggedTaskId === task.id && "opacity-70",
              sortable &&
                targetTaskId === task.id &&
                draggedTaskId !== task.id &&
                "before:absolute before:inset-x-2 before:-top-0.5 before:z-10 before:h-0.5 before:rounded-full before:bg-ring/70"
            )}
            onDragStart={sortable ? (event) => beginDrag(event, task) : undefined}
            onDragOver={sortable ? (event) => dragOver(event, task) : undefined}
            onDrop={sortable ? (event) => drop(event, task.id) : undefined}
            onDragEnd={sortable ? cancelDrag : undefined}
          >
            {renderTask(task)}
          </div>
        ))}
      </TaskList>
    </>
  );
}
