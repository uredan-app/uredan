import type {
  TaskLibraryDueFilter,
  TaskLibraryPlacementFilter,
  TaskLibraryPriorityFilter,
  TaskLibrarySort,
  TaskLibraryView
} from "@/lib/task-library-views";
import { useRouter } from "next/navigation";
import { useState, type MutableRefObject } from "react";

import {
  taskLibraryUrl,
  type TaskLibraryCompletionFilter,
  type TaskLibraryDateCriterion,
  type TaskLibraryPriority,
  type TaskLibraryUrlState
} from "./task-library-core";

type InitialTaskLibraryNavigation = {
  view: TaskLibraryView;
  query: string;
  priorities: TaskLibraryPriority[];
  listIds: string[];
  includeDescendants: boolean;
  placement: TaskLibraryPlacementFilter;
  due: TaskLibraryDueFilter;
  plannedDate: TaskLibraryDateCriterion | null;
  dueDate: TaskLibraryDateCriterion | null;
  completion: TaskLibraryCompletionFilter;
  labelIds: string[];
  labelMatch: "any" | "all";
  sort: TaskLibrarySort;
  savedViewId?: string;
};

export function useTaskLibraryNavigation({
  initial,
  loadedPageCountRef,
  mode,
  requestedPageCountRef
}: {
  initial: InitialTaskLibraryNavigation;
  loadedPageCountRef: MutableRefObject<number>;
  mode: "live" | "mock";
  requestedPageCountRef: MutableRefObject<number>;
}) {
  const router = useRouter();
  const [selectedView, setSelectedView] = useState<TaskLibraryView>(initial.view);
  const [queryDraft, setQueryDraft] = useState(initial.query);
  const [query, setQuery] = useState(initial.query);
  const [priorityFilters, setPriorityFilters] = useState<TaskLibraryPriority[]>(initial.priorities);
  const [listFilterIds, setListFilterIds] = useState(initial.listIds);
  const [includeDescendants, setIncludeDescendants] = useState(initial.includeDescendants);
  const [placementFilter, setPlacementFilter] = useState<TaskLibraryPlacementFilter>(
    initial.placement
  );
  const [dueFilter, setDueFilter] = useState<TaskLibraryDueFilter>(initial.due);
  const [plannedDateFilter, setPlannedDateFilter] = useState<TaskLibraryDateCriterion | null>(
    initial.plannedDate
  );
  const [dueDateFilter, setDueDateFilter] = useState<TaskLibraryDateCriterion | null>(
    initial.dueDate
  );
  const [completionFilter, setCompletionFilter] = useState<TaskLibraryCompletionFilter>(
    initial.completion
  );
  const [labelIds, setLabelIds] = useState(initial.labelIds);
  const [labelMatch, setLabelMatch] = useState<"any" | "all">(initial.labelMatch);
  const [sort, setSort] = useState<TaskLibrarySort>(initial.sort);
  const [activeSavedViewId, setActiveSavedViewId] = useState<string | null>(
    initial.savedViewId ?? null
  );
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(
    initial.query.trim().length > 0 ||
      initial.priorities.length > 0 ||
      initial.listIds.length > 0 ||
      initial.includeDescendants ||
      initial.placement !== "any" ||
      initial.due !== "any" ||
      initial.plannedDate !== null ||
      initial.dueDate !== null ||
      initial.completion !== "any" ||
      initial.labelIds.length > 0 ||
      initial.sort !== "default"
  );
  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(
    initial.listIds.length > 0 ||
      initial.priorities.length > 1 ||
      initial.plannedDate !== null ||
      initial.dueDate !== null ||
      initial.completion !== "any"
  );

  function currentUrlState(overrides: Partial<TaskLibraryUrlState> = {}): TaskLibraryUrlState {
    return {
      query,
      priorities: priorityFilters,
      listIds: listFilterIds,
      includeDescendants,
      placement: placementFilter,
      due: dueFilter,
      plannedDate: plannedDateFilter,
      dueDate: dueDateFilter,
      completion: completionFilter,
      labelIds,
      labelMatch,
      sort,
      savedViewId: activeSavedViewId,
      ...overrides
    };
  }

  function resetTaskPageWindow() {
    requestedPageCountRef.current = 1;
    loadedPageCountRef.current = 1;
    setNextCursor(null);
  }

  function pushLibraryUrl(url: string) {
    if (mode === "mock") window.history.pushState({}, "", url);
    else router.push(url);
  }

  function replaceLibraryUrl(url: string) {
    if (mode === "mock") window.history.replaceState({}, "", url);
    else router.replace(url);
  }

  function submitSearch(nextQuery: string) {
    setQuery(nextQuery);
    setActiveSavedViewId(null);
    resetTaskPageWindow();
    replaceLibraryUrl(
      taskLibraryUrl(selectedView, currentUrlState({ query: nextQuery, savedViewId: null }))
    );
  }

  function changePriority(nextPriority: TaskLibraryPriorityFilter) {
    const priorities = nextPriority === "any" ? [] : [nextPriority];
    setPriorityFilters(priorities);
    setActiveSavedViewId(null);
    resetTaskPageWindow();
    replaceLibraryUrl(
      taskLibraryUrl(selectedView, currentUrlState({ priorities, savedViewId: null }))
    );
  }

  function changeStructuredFilters(
    changes: Pick<
      TaskLibraryUrlState,
      "priorities" | "listIds" | "includeDescendants" | "plannedDate" | "dueDate" | "completion"
    >
  ) {
    setPriorityFilters(changes.priorities);
    setListFilterIds(changes.listIds);
    if (changes.includeDescendants !== undefined) {
      setIncludeDescendants(changes.includeDescendants);
    }
    setPlannedDateFilter(changes.plannedDate);
    setDueDateFilter(changes.dueDate);
    setCompletionFilter(changes.completion);
    setActiveSavedViewId(null);
    resetTaskPageWindow();
    replaceLibraryUrl(
      taskLibraryUrl(selectedView, currentUrlState({ ...changes, savedViewId: null }))
    );
  }

  function changePlacement(nextPlacement: TaskLibraryPlacementFilter) {
    setPlacementFilter(nextPlacement);
    setActiveSavedViewId(null);
    resetTaskPageWindow();
    replaceLibraryUrl(
      taskLibraryUrl(selectedView, currentUrlState({ placement: nextPlacement, savedViewId: null }))
    );
  }

  function changeDue(nextDue: TaskLibraryDueFilter) {
    setDueFilter(nextDue);
    setActiveSavedViewId(null);
    resetTaskPageWindow();
    replaceLibraryUrl(
      taskLibraryUrl(selectedView, currentUrlState({ due: nextDue, savedViewId: null }))
    );
  }

  function changeLabelCriteria(nextLabelIds: string[], nextLabelMatch: "any" | "all") {
    setLabelIds(nextLabelIds);
    setLabelMatch(nextLabelMatch);
    setActiveSavedViewId(null);
    resetTaskPageWindow();
    replaceLibraryUrl(
      taskLibraryUrl(
        selectedView,
        currentUrlState({
          labelIds: nextLabelIds,
          labelMatch: nextLabelMatch,
          savedViewId: null
        })
      )
    );
  }

  function changeLabels(nextLabelIds: string[]) {
    changeLabelCriteria(nextLabelIds, "any");
  }

  function changeSort(nextSort: TaskLibrarySort) {
    setSort(nextSort);
    setActiveSavedViewId(null);
    resetTaskPageWindow();
    replaceLibraryUrl(
      taskLibraryUrl(selectedView, currentUrlState({ sort: nextSort, savedViewId: null }))
    );
  }

  function clearFilters() {
    setQueryDraft("");
    setQuery("");
    setPriorityFilters([]);
    setListFilterIds([]);
    setIncludeDescendants(false);
    setPlacementFilter("any");
    setDueFilter("any");
    setPlannedDateFilter(null);
    setDueDateFilter(null);
    setCompletionFilter("any");
    setLabelIds([]);
    setLabelMatch("any");
    setSort("default");
    setActiveSavedViewId(null);
    resetTaskPageWindow();
    replaceLibraryUrl(
      taskLibraryUrl(selectedView, {
        query: "",
        priorities: [],
        listIds: [],
        includeDescendants: false,
        placement: "any",
        due: "any",
        plannedDate: null,
        dueDate: null,
        completion: "any",
        labelIds: [],
        labelMatch: "any",
        sort: "default",
        savedViewId: null
      })
    );
  }

  function changeIncludeDescendants(nextIncludeDescendants: boolean) {
    setIncludeDescendants(nextIncludeDescendants);
    setActiveSavedViewId(null);
    resetTaskPageWindow();
    replaceLibraryUrl(
      taskLibraryUrl(
        selectedView,
        currentUrlState({ includeDescendants: nextIncludeDescendants, savedViewId: null })
      )
    );
  }

  return {
    activeSavedViewId,
    advancedFiltersOpen,
    changeDue,
    changeIncludeDescendants,
    changeLabelCriteria,
    changeLabels,
    changePlacement,
    changePriority,
    changeSort,
    changeStructuredFilters,
    clearFilters,
    completionFilter,
    currentUrlState,
    dueDateFilter,
    dueFilter,
    filtersOpen,
    includeDescendants,
    labelIds,
    labelMatch,
    listFilterIds,
    nextCursor,
    placementFilter,
    plannedDateFilter,
    priorityFilters,
    pushLibraryUrl,
    query,
    queryDraft,
    replaceLibraryUrl,
    resetTaskPageWindow,
    selectedView,
    setActiveSavedViewId,
    setAdvancedFiltersOpen,
    setCompletionFilter,
    setDueDateFilter,
    setDueFilter,
    setFiltersOpen,
    setIncludeDescendants,
    setLabelIds,
    setLabelMatch,
    setListFilterIds,
    setNextCursor,
    setPlacementFilter,
    setPlannedDateFilter,
    setPriorityFilters,
    setQuery,
    setQueryDraft,
    setSelectedView,
    setSort,
    sort,
    submitSearch
  };
}
