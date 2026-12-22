import type { PlannerTask } from "@/lib/planner";
import type {
  TaskLabelColorToken,
  TaskLabelIconName,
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
  const [listRenameParentId, setListRenameParentId] = useState<string | null>(null);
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
  const [labelIcon, setLabelIcon] = useState<TaskLabelIconName | null>(null);
  const [labelRenameOpen, setLabelRenameOpen] = useState(false);
  const [labelRename, setLabelRename] = useState("");
  const [labelColorOpen, setLabelColorOpen] = useState(false);
  const [labelRecolorToken, setLabelRecolorToken] = useState<TaskLabelColorToken>("stone");
  const [labelIconOpen, setLabelIconOpen] = useState(false);
  const [labelReiconIcon, setLabelReiconIcon] = useState<TaskLabelIconName | null>(null);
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
  const [renameError, setRenameError] = useState<string | null>(null);
  const [managementError, setManagementError] = useState<string | null>(null);
  const [permanentDeleteTask, setPermanentDeleteTask] = useState<PlannerTask | null>(null);
  const [permanentDeleteConfirmation, setPermanentDeleteConfirmation] = useState("");

  return {
    labelColorOpen,
    labelColorToken,
    labelIcon,
    labelIconOpen,
    labelComposerSurface,
    labelName,
    labelRecolorToken,
    labelReiconIcon,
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
    listRenameParentId,
    listSaving,
    listUndo,
    managementError,
    permanentDeleteConfirmation,
    permanentDeleteTask,
    renameError,
    retainArchivedLabelsHeading,
    savedViewComposerOpen,
    savedViewName,
    savedViewRename,
    savedViewRenameOpen,
    savedViewSaving,
    setLabelColorOpen,
    setLabelColorToken,
    setLabelIcon,
    setLabelIconOpen,
    setLabelComposerSurface,
    setLabelName,
    setLabelRecolorToken,
    setLabelReiconIcon,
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
    setListRenameParentId,
    setListSaving,
    setListUndo,
    setManagementError,
    setPermanentDeleteConfirmation,
    setPermanentDeleteTask,
    setRenameError,
    setRetainArchivedLabelsHeading,
    setSavedViewComposerOpen,
    setSavedViewName,
    setSavedViewRename,
    setSavedViewRenameOpen,
    setSavedViewSaving
  };
}
