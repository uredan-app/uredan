import { completedTimelineDropCorrection } from "@/lib/completed-plan-order";
import { BRAINDUMP_GROUP, taskGroup, type PlannerTask } from "@/lib/planner";
import type { PlannerReorderList } from "@/lib/planner-mutations";
import { resetTaskCardInsertionRectangles } from "@/lib/planner-drag-collision";
import type { DragEndEvent, DragOverEvent, DragStartEvent } from "@dnd-kit/react";
import { formatTimelineTime } from "@uredan/ui";

import {
  addEmptyDateGroups,
  findTask,
  findTaskGroup,
  moveTaskGroupBlock,
  normalizeMovedGroups,
  taskDragData,
  taskDragDimensionForOperation,
  taskGroupLabel,
  timelineDropData,
  toReorderLists,
  type TaskGroups
} from "./planner-core";

type PlannerRef<T> = { current: T };

type PersistReorder = (
  lists: PlannerReorderList[],
  successMessage: string,
  failureDescription: string,
  options?: {
    optimistic?: boolean;
    lockHeld?: boolean;
    taskId?: string;
    taskIds?: readonly string[];
    announceSuccess?: boolean;
    notifyFailure?: boolean;
  }
) => Promise<boolean>;

type CreatePlannerDragHandlersOptions = {
  dates: string[];
  dragSnapshotRef: PlannerRef<TaskGroups | null>;
  groupsRef: PlannerRef<TaskGroups>;
  persistOrganizationReorder: (
    orderedTasks: PlannerTask[],
    successMessage: string,
    failureMessage: string
  ) => Promise<boolean>;
  persistReorder: PersistReorder;
  placementPendingRef: PlannerRef<boolean>;
  plannerRangePlacementBlocked: boolean;
  readOnly: boolean;
  scheduleTaskOnTimeline: (
    taskId: string,
    date: string,
    plannedStartMinutes: number
  ) => Promise<boolean>;
  setDragAnnouncement: (message: string) => void;
  setDragGroups: (groups: TaskGroups | null) => void;
  setKeyboardDragActive: (active: boolean) => void;
  correctCompletedTimeline: (
    taskId: string,
    plannedStartMinutes: number,
    plannedMinutes: number,
    date?: string
  ) => Promise<void>;
};

export function createPlannerDragHandlers({
  dates,
  dragSnapshotRef,
  groupsRef,
  persistOrganizationReorder,
  persistReorder,
  placementPendingRef,
  plannerRangePlacementBlocked,
  readOnly,
  scheduleTaskOnTimeline,
  setDragAnnouncement,
  setDragGroups,
  setKeyboardDragActive,
  correctCompletedTimeline
}: CreatePlannerDragHandlersOptions) {
  function handleDragStart(event: DragStartEvent) {
    if (readOnly || plannerRangePlacementBlocked || placementPendingRef.current) return;
    setKeyboardDragActive(
      typeof KeyboardEvent !== "undefined" &&
        event.operation.activatorEvent instanceof KeyboardEvent
    );
    resetTaskCardInsertionRectangles();
    dragSnapshotRef.current = groupsRef.current;
    setDragGroups(groupsRef.current);
    const data = taskDragData(event.operation.source?.data);
    if (data) {
      setDragAnnouncement(
        data.taskIds.length > 1
          ? `Picked up ${data.taskIds.length} selected tasks.`
          : `Picked up ${data.title}.`
      );
    }
  }

  function handleDragOver(event: DragOverEvent) {
    if (
      readOnly ||
      plannerRangePlacementBlocked ||
      placementPendingRef.current ||
      !event.operation.target
    ) {
      return;
    }
    const data = taskDragData(event.operation.source?.data);
    if (!data) return;
    const timelineTarget = timelineDropData(event.operation.target.data);
    if (timelineTarget) {
      setDragAnnouncement(
        data.taskIds.length > 1
          ? "Selected tasks can move between Planner lists, but exact Timeline scheduling remains single-task."
          : `${data.title}, schedule at ${formatTimelineTime(timelineTarget.timelineStartMinutes)}.`
      );
      return;
    }
    const dimension = taskDragDimensionForOperation(event, data);
    const next = normalizeMovedGroups(
      moveTaskGroupBlock(dragSnapshotRef.current ?? groupsRef.current, event, data),
      dimension
    );
    const task = findTask(next, data.taskId);
    if (!task) return;
    const group = findTaskGroup(next, data.taskId, dimension, data.group);
    const position = (next[group]?.findIndex((candidate) => candidate.id === task.id) ?? 0) + 1;
    setDragAnnouncement(
      data.taskIds.length > 1
        ? `${data.taskIds.length} tasks, ${taskGroupLabel(group, dimension)}, starting at position ${position}.`
        : `${task.title}, ${taskGroupLabel(group, dimension)}, position ${position} of ${next[group]?.length ?? 1}.`
    );
  }

  function handleDragEnd(event: DragEndEvent) {
    setKeyboardDragActive(false);
    resetTaskCardInsertionRectangles();
    const previous = dragSnapshotRef.current ?? groupsRef.current;
    dragSnapshotRef.current = null;

    if (
      event.canceled ||
      readOnly ||
      plannerRangePlacementBlocked ||
      placementPendingRef.current ||
      !event.operation.source
    ) {
      setDragGroups(null);
      setDragAnnouncement(event.canceled ? "Move cancelled." : "");
      return;
    }

    const data = taskDragData(event.operation.source.data);
    if (!data) {
      setDragGroups(null);
      setDragAnnouncement("");
      return;
    }

    const sourceId = data.taskId;
    const timelineTarget = timelineDropData(event.operation.target?.data);
    if (timelineTarget) {
      setDragGroups(null);
      if (data.taskIds.length > 1) {
        setDragAnnouncement(
          "Move cancelled. Exact Timeline scheduling is available for one task at a time."
        );
        return;
      }
      setDragAnnouncement("");
      // A completed block is drawn from its completion instant, so moving one needs the
      // completed-history correction. Patching `plannedStartMinutes` alone would leave the
      // block at `completedAt` minus its duration instead of the dropped time. Only a task
      // already on the target day can be completed there; anything else routes through the
      // cross-list schedule below.
      const droppedTask = (groupsRef.current[timelineTarget.timelineDate] ?? []).find(
        (candidate) => candidate.id === sourceId
      );
      if (droppedTask?.completed) {
        const correction = completedTimelineDropCorrection(
          droppedTask,
          timelineTarget.timelineStartMinutes
        );
        void correctCompletedTimeline(
          sourceId,
          correction.plannedStartMinutes,
          correction.plannedMinutes,
          timelineTarget.timelineDate
        );
        return;
      }
      void scheduleTaskOnTimeline(
        sourceId,
        timelineTarget.timelineDate,
        timelineTarget.timelineStartMinutes
      );
      return;
    }
    const dimension = taskDragDimensionForOperation(event, data);
    const finalGroups = normalizeMovedGroups(
      addEmptyDateGroups(moveTaskGroupBlock(previous, event, data), dates),
      dimension
    );
    const sourceProjection = previous[data.group]?.find((candidate) => candidate.id === sourceId);
    const sourceGroup =
      dimension === "planning" && sourceProjection ? taskGroup(sourceProjection) : data.group;
    const destinationGroup = findTaskGroup(finalGroups, sourceId, dimension, sourceGroup);
    const movedTask = finalGroups[destinationGroup]?.find((candidate) => candidate.id === sourceId);
    setDragGroups(null);
    setDragAnnouncement("");

    if (dimension === "organization") {
      const orderedTasks = finalGroups[BRAINDUMP_GROUP] ?? [];
      void persistOrganizationReorder(
        orderedTasks,
        `Reordered ${data.title} in Braindump.`,
        "The Braindump reorder failed. Newer planner changes were kept."
      );
      return;
    }

    const sourceGroups = Object.entries(previous)
      .filter(([, tasks]) => tasks.some((task) => data.taskIds.includes(task.id)))
      .map(([group]) => group);
    const lists = toReorderLists(finalGroups, [...sourceGroups, sourceGroup, destinationGroup]);
    void persistReorder(
      lists,
      data.taskIds.length > 1
        ? `Moved ${data.taskIds.length} tasks to ${taskGroupLabel(destinationGroup, dimension)}.`
        : movedTask
          ? `Moved ${movedTask.title} to ${taskGroupLabel(destinationGroup, dimension)}.`
          : "Task moved.",
      "Your latest planner changes were kept. Try again.",
      {
        taskId: sourceId,
        taskIds: data.taskIds,
        announceSuccess: true
      }
    );
  }

  return { handleDragEnd, handleDragOver, handleDragStart };
}
