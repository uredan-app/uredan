import type { PlannerTask } from "@/lib/planner";
import type {
  TaskLabelColorToken,
  TaskLibraryActionSurface,
  TaskListColorToken,
  TaskListIconName
} from "@uredan/ui";
import { useState } from "react";

import type { ListUndo, TaskLibraryLabel, TaskLibraryList } from "./task-library-core";

export function useTaskLibraryManagement() {
  const [listComposerSurface, setListComposerSurface] = useState<TaskLibraryActionSurface | null>(
    null
  );
  const [listName, setListName] = useState("");
  const [listIcon, setListIcon] = useState<TaskListIconName | null>(null);
  const [listColorToken, setListColorToken] = useState<TaskListColorToken | null>(null);
  const [listSaving, setListSaving] = useState(false);
  const [listRenameOpen, setListRenameOpen] = useState(false);
  const [listRename, setListRename] = useState("");
  const [listRenameIcon, setListRenameIcon] = useState<TaskListIconName | null>(null);
  const [listRenameColorToken, setListRenameColorToken] = useState<TaskListColorToken | null>(null);
  const [listUndo, setListUndo] = useState<ListUndo | null>(null);
  const [listLabelManagerOpen, setListLabelManagerOpen] = useState(false);
  const [listLabelManagerLoading, setListLabelManagerLoading] = useState(false);
  const [listLabelManagerError, setListLabelManagerError] = useState<string | null>(null);
  const [listLabelSaving, setListLabelSaving] = useState(false);
  const [listRemovalIntent, setListRemovalIntent] = useState<{
    list: TaskLibraryList;
    expectedTaskVersions: Record<string, number>;
    taskCount: number;
  } | null>(null);
  const [listRemovalConfirmation, setListRemovalConfirmation] = useState("");

  const [labelComposerSurface, setLabelComposerSurface] = useState<TaskLibraryActionSurface | null>(
    null
  );
  const [labelName, setLabelName] = useState("");
  const [labelColorToken, setLabelColorToken] = useState<TaskLabelColorToken>("stone");
  const [labelRenameOpen, setLabelRenameOpen] = useState(false);
  const [labelRename, setLabelRename] = useState("");
  const [labelColorOpen, setLabelColorOpen] = useState(false);
  const [labelRecolorToken, setLabelRecolorToken] = useState<TaskLabelColorToken>("stone");
  const [labelSaving, setLabelSaving] = useState(false);
  const [labelUndo, setLabelUndo] = useState<TaskLibraryLabel | null>(null);
  const [labelRemovalIntent, setLabelRemovalIntent] = useState<TaskLibraryLabel | null>(null);
  const [labelRemovalConfirmation, setLabelRemovalConfirmation] = useState("");
  const [retainArchivedLabelsHeading, setRetainArchivedLabelsHeading] = useState(false);

  const [savedViewComposerOpen, setSavedViewComposerOpen] = useState(false);
  const [savedViewName, setSavedViewName] = useState("");
  const [savedViewRenameOpen, setSavedViewRenameOpen] = useState(false);
  const [savedViewRename, setSavedViewRename] = useState("");
  const [savedViewSaving, setSavedViewSaving] = useState(false);
  const [managementError, setManagementError] = useState<string | null>(null);
  const [permanentDeleteTask, setPermanentDeleteTask] = useState<PlannerTask | null>(null);
  const [permanentDeleteConfirmation, setPermanentDeleteConfirmation] = useState("");

  return {
    labelColorOpen,
    labelColorToken,
    labelComposerSurface,
    labelName,
    labelRecolorToken,
    labelRemovalConfirmation,
    labelRemovalIntent,
    labelRename,
    labelRenameOpen,
    labelSaving,
    labelUndo,
    listColorToken,
    listComposerSurface,
    listIcon,
    listLabelManagerError,
    listLabelManagerLoading,
    listLabelManagerOpen,
    listLabelSaving,
    listName,
    listRemovalConfirmation,
    listRemovalIntent,
    listRename,
    listRenameColorToken,
    listRenameIcon,
    listRenameOpen,
    listSaving,
    listUndo,
    managementError,
    permanentDeleteConfirmation,
    permanentDeleteTask,
    retainArchivedLabelsHeading,
    savedViewComposerOpen,
    savedViewName,
    savedViewRename,
    savedViewRenameOpen,
    savedViewSaving,
    setLabelColorOpen,
    setLabelColorToken,
    setLabelComposerSurface,
    setLabelName,
    setLabelRecolorToken,
    setLabelRemovalConfirmation,
    setLabelRemovalIntent,
    setLabelRename,
    setLabelRenameOpen,
    setLabelSaving,
    setLabelUndo,
    setListColorToken,
    setListComposerSurface,
    setListIcon,
    setListLabelManagerError,
    setListLabelManagerLoading,
    setListLabelManagerOpen,
    setListLabelSaving,
    setListName,
    setListRemovalConfirmation,
    setListRemovalIntent,
    setListRename,
    setListRenameColorToken,
    setListRenameIcon,
    setListRenameOpen,
    setListSaving,
    setListUndo,
    setManagementError,
    setPermanentDeleteConfirmation,
    setPermanentDeleteTask,
    setRetainArchivedLabelsHeading,
    setSavedViewComposerOpen,
    setSavedViewName,
    setSavedViewRename,
    setSavedViewRenameOpen,
    setSavedViewSaving
  };
}
