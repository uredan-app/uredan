import { changeTaskSelection, selectionForContextMenu, visibleTaskIds } from "@/lib/task-selection";
import { useCallback, useRef, useState } from "react";

export function useTaskClientSelection<TScope extends HTMLElement = HTMLDivElement>() {
  const selectionScopeRef = useRef<TScope>(null);
  const selectionAnchorRef = useRef<string | null>(null);
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(() => new Set());

  const clearSelection = useCallback(() => {
    selectionAnchorRef.current = null;
    setSelectedTaskIds(new Set());
  }, []);

  const activateTaskSelection = useCallback(
    (taskId: string, modifiers: { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean }) => {
      const next = changeTaskSelection(
        selectedTaskIds,
        taskId,
        visibleTaskIds(selectionScopeRef.current),
        selectionAnchorRef.current,
        modifiers
      );
      selectionAnchorRef.current = next.anchorId;
      setSelectedTaskIds(next.selectedIds);
      return next.selectedIds;
    },
    [selectedTaskIds]
  );

  const selectTaskForContextMenu = useCallback(
    (taskId: string) => {
      const next = selectionForContextMenu(selectedTaskIds, taskId);
      selectionAnchorRef.current = next.anchorId;
      setSelectedTaskIds(next.selectedIds);
      return next.selectedIds;
    },
    [selectedTaskIds]
  );

  return {
    activateTaskSelection,
    clearSelection,
    selectedTaskIds,
    selectionAnchorRef,
    selectionScopeRef,
    selectTaskForContextMenu,
    setSelectedTaskIds
  };
}
