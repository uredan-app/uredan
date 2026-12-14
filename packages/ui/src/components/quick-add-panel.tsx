"use client";

import {
  ChevronDownIcon,
  CircleDotIcon,
  GitPullRequestIcon,
  MessagesSquareIcon,
  PaperclipIcon,
  PlusIcon,
  XIcon
} from "lucide-react";
import {
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState
} from "react";

import { TASK_TITLE_MAX_LENGTH } from "../lib/task-content-limits";
import { useLiveAnnouncement } from "../lib/use-live-announcement";
import { cn } from "../lib/utils";
import { Button } from "./button";
import type { AvailableWorkItem } from "./available-work-panel";
import { GitHubIcon } from "./github-icon";
import { InlineError } from "./inline-error";
import { Input } from "./input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";
import {
  appendAttachmentDrafts,
  containsHttpsUrl,
  draftForImageUrl,
  draftsFromDataTransfer,
  draftsForFiles,
  exactHttpsUrl,
  imageUrlDraftErrors,
  imageUrlFromDataTransfer,
  isTaskAttachmentDraftError,
  releaseAttachmentDraft,
  TASK_ATTACHMENT_IMAGE_URL_OFFLINE_MESSAGE,
  TASK_ATTACHMENT_IMAGE_URL_RECONNECT_MESSAGE,
  TaskAttachmentDraftList,
  taskAttachmentDraftErrors,
  taskNotAddedMessage,
  type TaskAttachmentDraft
} from "./task-attachment-drafts";
import { TaskDayPicker, type TaskDayOption } from "./task-day-picker";
import { taskLabelIdsForList, TaskLabelPicker, type TaskLabelOption } from "./task-label-picker";
import { TaskListIcon, type TaskListColorToken, type TaskListIconName } from "./task-list-icon";
import { TaskDurationPicker } from "./task-property-controls";
import { TaskSmartTitleInput } from "./task-smart-title-input";

export type QuickAddListOption = {
  id: string;
  name: string;
  icon: TaskListIconName | null;
  colorToken?: TaskListColorToken | null;
  customIconUrl?: string | null;
};

export type QuickAddValue = {
  title: string;
  listId: string | null;
  plannedDestination: string | null;
  dueDate: string | null;
  dueTime: string | null;
  priority: "none" | "low" | "medium" | "high";
  plannedMinutes: number | null;
  labelIds: string[];
};

export const EMPTY_QUICK_ADD_VALUE: QuickAddValue = {
  title: "",
  listId: null,
  plannedDestination: null,
  dueDate: null,
  dueTime: null,
  priority: "none",
  plannedMinutes: null,
  labelIds: []
};

export type QuickAddOperationKeys = {
  createMutationId: string;
  labelAssignmentIdempotencyKey: string;
};

export type QuickAddDraftOperation = {
  fingerprint: string;
  keys: QuickAddOperationKeys;
};

export type QuickAddFollowUp = {
  id: string;
  message: string;
  retry: () => Promise<void>;
};

export type QuickAddSubmitResult = void | {
  followUp: QuickAddFollowUp;
};

export type QuickAddPanelProps = {
  listOptions?: QuickAddListOption[];
  labelOptions?: TaskLabelOption[];
  labelsLoading?: boolean;
  planningOptions: TaskDayOption[];
  dueOptions: TaskDayOption[];
  onSubmit: (
    value: QuickAddValue,
    operationKeys: QuickAddOperationKeys,
    attachments: TaskAttachmentDraft[],
    source: AvailableWorkItem | null
  ) => QuickAddSubmitResult | Promise<QuickAddSubmitResult>;
  resolveSourceSuggestion?: (exactTitle: string) => Promise<AvailableWorkItem | null>;
  value?: QuickAddValue;
  initialDraft?: QuickAddValue;
  onDraftChange?: (value: QuickAddValue) => void;
  operation?: QuickAddDraftOperation | null;
  initialOperation?: QuickAddDraftOperation | null;
  onOperationChange?: (operation: QuickAddDraftOperation | null) => void;
  initialFollowUps?: QuickAddFollowUp[];
  onFollowUpsChange?: (followUps: QuickAddFollowUp[]) => void;
  readOnly?: boolean;
  offline?: boolean;
  /**
   * Offline attachments are enabled (ADR 0056): set it whenever the feature is advertised, online
   * or not. While `offline` is also set, files are kept on this device and upload when the
   * connection returns, so they stay attachable; an image URL stays ordinary text. Online,
   * nothing changes. Without it, attachments are unavailable offline.
   */
  attachmentsSavedOnDevice?: boolean;
  listLabelsOffline?: boolean;
  draftStorageError?: string | null;
  className?: string;
};

function quickAddFingerprint(value: QuickAddValue, sourceId: string | null): string {
  return JSON.stringify({
    ...value,
    title: value.title.trim(),
    labelIds: [...value.labelIds].sort(),
    sourceId
  });
}

function createOperationId(): string {
  return globalThis.crypto.randomUUID();
}

function QuickAddPanel({
  listOptions = [],
  labelOptions = [],
  labelsLoading = false,
  planningOptions,
  dueOptions,
  onSubmit,
  resolveSourceSuggestion,
  value: controlledValue,
  initialDraft,
  onDraftChange,
  operation: controlledOperation,
  initialOperation,
  onOperationChange,
  initialFollowUps = [],
  onFollowUpsChange,
  readOnly = false,
  offline = false,
  attachmentsSavedOnDevice = false,
  listLabelsOffline = false,
  draftStorageError,
  className
}: QuickAddPanelProps) {
  const titleId = useId();
  const errorId = useId();
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  const draftChangedDuringSubmitRef = useRef(false);
  const operationRef = useRef<QuickAddDraftOperation | null>(initialOperation ?? null);
  const followUpsRef = useRef<QuickAddFollowUp[]>(initialFollowUps);
  const [internalValue, setInternalValue] = useState<QuickAddValue>(() => ({
    ...EMPTY_QUICK_ADD_VALUE,
    ...initialDraft,
    ...controlledValue,
    labelIds: controlledValue?.labelIds ?? initialDraft?.labelIds ?? []
  }));
  const value = internalValue;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A refused task the user had already moved on from; typing in the next one does not clear it.
  const [notAdded, setNotAdded] = useState<string | null>(null);
  const { announcement, announce, setAnnouncement } = useLiveAnnouncement();
  const attachButtonRef = useRef<HTMLButtonElement>(null);
  const [followUps, setFollowUps] = useState<QuickAddFollowUp[]>(initialFollowUps);
  const [retryingFollowUpId, setRetryingFollowUpId] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<TaskAttachmentDraft[]>([]);
  const [attachmentErrors, setAttachmentErrors] = useState<Record<string, string>>({});
  const [imageUrlKeptAsText, setImageUrlKeptAsText] = useState(false);
  const [imageUrlsWaiting, setImageUrlsWaiting] = useState(false);
  const savedOnDevice = offline && attachmentsSavedOnDevice;
  const attachmentsUnavailable = readOnly || (offline && !attachmentsSavedOnDevice);
  // The hint lasts only while an image link is still in the title.
  const showImageUrlHint = savedOnDevice && imageUrlKeptAsText && containsHttpsUrl(value.title);
  // An image link's "reconnect" error lasts only while offline and only for links still attached.
  const displayedAttachmentErrors =
    savedOnDevice && imageUrlsWaiting
      ? { ...attachmentErrors, ...imageUrlDraftErrors(attachments) }
      : attachmentErrors;
  const [sourceSuggestion, setSourceSuggestion] = useState<AvailableWorkItem | null>(null);
  const [acceptedSource, setAcceptedSource] = useState<AvailableWorkItem | null>(null);
  const [dismissedSourceTitle, setDismissedSourceTitle] = useState<string | null>(null);
  const [sourceLoading, setSourceLoading] = useState(false);
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;
  const selectedList = listOptions.find(({ id }) => id === value.listId);
  const hasDraft =
    value.title.trim().length > 0 ||
    value.listId !== null ||
    value.plannedDestination !== null ||
    value.dueDate !== null ||
    value.dueTime !== null ||
    value.priority !== "none" ||
    value.plannedMinutes !== null ||
    value.labelIds.length > 0 ||
    attachments.length > 0;

  function setValue(update: QuickAddValue | ((current: QuickAddValue) => QuickAddValue)) {
    const next = typeof update === "function" ? update(value) : update;
    if (submittingRef.current) draftChangedDuringSubmitRef.current = true;
    setInternalValue(next);
    onDraftChange?.(next);
  }

  function setDisplayedValue(value: QuickAddValue) {
    setInternalValue(value);
  }

  function setOperation(operation: QuickAddDraftOperation | null) {
    operationRef.current = operation;
    onOperationChange?.(operation);
  }

  useEffect(
    () => () => {
      for (const draft of attachmentsRef.current) releaseAttachmentDraft(draft);
    },
    []
  );

  useEffect(() => {
    if (controlledValue === undefined || submittingRef.current) return;
    setInternalValue(controlledValue);
  }, [controlledValue]);

  useEffect(() => {
    if (
      value.listId !== null ||
      value.plannedDestination !== null ||
      value.dueDate !== null ||
      value.dueTime !== null ||
      value.priority !== "none" ||
      value.plannedMinutes !== null ||
      value.labelIds.length > 0
    ) {
      setDetailsOpen(true);
    }
  }, [value]);

  useEffect(() => {
    const title = value.title.trim();
    if (acceptedSource) {
      if (title === acceptedSource.title) {
        setSourceSuggestion(null);
        setSourceLoading(false);
        return;
      }
      setAcceptedSource(null);
    }
    if (
      !resolveSourceSuggestion ||
      readOnly ||
      offline ||
      dismissedSourceTitle === title ||
      !title.startsWith("https://github.com/")
    ) {
      setSourceSuggestion(null);
      setSourceLoading(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setSourceLoading(true);
      void resolveSourceSuggestion(title)
        .then((item) => {
          if (!cancelled) setSourceSuggestion(item);
        })
        .catch(() => {
          if (!cancelled) setSourceSuggestion(null);
        })
        .finally(() => {
          if (!cancelled) setSourceLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    acceptedSource,
    dismissedSourceTitle,
    offline,
    readOnly,
    resolveSourceSuggestion,
    value.title
  ]);

  function updateFollowUps(update: (current: QuickAddFollowUp[]) => QuickAddFollowUp[]): void {
    const next = update(followUpsRef.current);
    followUpsRef.current = next;
    setFollowUps(next);
    onFollowUpsChange?.(next);
  }

  function clearDraft() {
    if (submittingRef.current) return;
    setOperation(null);
    setValue({ ...EMPTY_QUICK_ADD_VALUE, labelIds: [] });
    setAttachments((current) => {
      for (const draft of current) releaseAttachmentDraft(draft);
      return [];
    });
    setAttachmentErrors({});
    setImageUrlsWaiting(false);
    setImageUrlKeptAsText(false);
    setDetailsOpen(false);
    setAcceptedSource(null);
    setSourceSuggestion(null);
    setDismissedSourceTitle(null);
    setError(null);
    setAnnouncement("Quick Add draft cleared.");
    requestAnimationFrame(() => titleRef.current?.focus());
  }

  function addAttachments(next: TaskAttachmentDraft[]) {
    if (next.length === 0) return;
    if (submittingRef.current) draftChangedDuringSubmitRef.current = true;
    setAttachments((current) => appendAttachmentDrafts(current, next));
    setError(null);
  }

  function removeAttachment(id: string) {
    setAttachments((current) => {
      const draft = current.find((item) => item.id === id);
      if (draft) releaseAttachmentDraft(draft);
      return current.filter((item) => item.id !== id);
    });
    setAttachmentErrors((current) => {
      if (!(id in current)) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  }

  /** Offline, an image URL is pasted as text; the hint says when images from links are added. */
  function keepImageUrlAsText() {
    setImageUrlKeptAsText(true);
    announce(TASK_ATTACHMENT_IMAGE_URL_OFFLINE_MESSAGE);
  }

  /** After the last chip is removed, focus Attach files, or the title when it is disabled. */
  function focusAfterLastChip() {
    requestAnimationFrame(() => {
      const attach = attachButtonRef.current;
      if (attach && !attach.disabled) attach.focus();
      else titleRef.current?.focus();
    });
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (attachmentsUnavailable || submittingRef.current) return;
    const files = Array.from(event.clipboardData.files);
    if (files.length > 0) {
      event.preventDefault();
      addAttachments(draftsForFiles(files));
      return;
    }
    const text = event.clipboardData.getData("text/plain");
    if (savedOnDevice) {
      if (exactHttpsUrl(text)) keepImageUrlAsText();
      return;
    }
    const draft = draftForImageUrl(text);
    if (!draft) return;
    event.preventDefault();
    addAttachments([draft]);
  }

  function handleDrop(event: DragEvent<HTMLTextAreaElement>) {
    if (attachmentsUnavailable || submittingRef.current) return;
    const drafts = draftsFromDataTransfer(event.dataTransfer, { imageUrls: !savedOnDevice });
    if (drafts.length === 0) {
      if (savedOnDevice && imageUrlFromDataTransfer(event.dataTransfer)) keepImageUrlAsText();
      return;
    }
    event.preventDefault();
    addAttachments(drafts);
    requestAnimationFrame(() => titleRef.current?.focus());
  }

  useLayoutEffect(() => {
    const input = titleRef.current;
    if (!input) return;
    if (value.title.length === 0) {
      input.style.height = "44px";
      input.style.overflowY = "hidden";
      return;
    }
    input.style.height = "auto";
    const nextHeight = Math.min(input.scrollHeight, 160);
    input.style.height = `${nextHeight}px`;
    input.style.overflowY = input.scrollHeight > 160 ? "auto" : "hidden";
  }, [value.title]);

  function handleTitleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Escape" && sourceSuggestion) {
      event.preventDefault();
      event.stopPropagation();
      setDismissedSourceTitle(value.title.trim());
      setSourceSuggestion(null);
      setAnnouncement("GitHub source suggestion closed.");
      return;
    }
    if (event.key !== "Enter") return;
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = value.title.trim();
    if (!title || readOnly || submittingRef.current) return;
    if (attachmentsUnavailable && !readOnly && attachments.length > 0) {
      setError("Reconnect to upload or remove attachments before queueing this task.");
      return;
    }
    // Offline, an image URL is never queued for a later server fetch (ADR 0056): it waits.
    if (savedOnDevice && Object.keys(imageUrlDraftErrors(attachments)).length > 0) {
      setImageUrlsWaiting(true);
      announce(TASK_ATTACHMENT_IMAGE_URL_RECONNECT_MESSAGE);
      return;
    }

    submittingRef.current = true;
    draftChangedDuringSubmitRef.current = false;
    setError(null);
    setNotAdded(null);
    setAttachmentErrors({});
    setImageUrlsWaiting(false);
    const submittedValue = { ...value, title, labelIds: [...value.labelIds].sort() };
    const submittedSource = acceptedSource;
    const fingerprint = quickAddFingerprint(submittedValue, submittedSource?.id ?? null);
    let activeOperation =
      controlledOperation === undefined ? operationRef.current : controlledOperation;
    if (activeOperation?.fingerprint !== fingerprint) {
      activeOperation = {
        fingerprint,
        keys: {
          createMutationId: createOperationId(),
          labelAssignmentIdempotencyKey: createOperationId()
        }
      };
      setOperation(activeOperation);
    }
    const submittedAttachments = [...attachments];
    setDisplayedValue({ ...EMPTY_QUICK_ADD_VALUE, labelIds: [] });
    setAttachments([]);
    setDetailsOpen(false);
    try {
      const result = await onSubmit(
        submittedValue,
        activeOperation.keys,
        submittedAttachments,
        submittedSource
      );
      if (result?.followUp) {
        updateFollowUps((current) => [
          ...current.filter(({ id }) => id !== result.followUp.id),
          result.followUp
        ]);
      }
      setOperation(null);
      setAcceptedSource(null);
      setSourceSuggestion(null);
      setDismissedSourceTitle(null);
      if (!draftChangedDuringSubmitRef.current) {
        onDraftChange?.({ ...EMPTY_QUICK_ADD_VALUE, labelIds: [] });
      }
      for (const draft of submittedAttachments) releaseAttachmentDraft(draft);
      setImageUrlKeptAsText(false);
      setAnnouncement(
        result?.followUp
          ? `Created ${title}. ${result.followUp.message}`
          : offline
            ? `Queued ${title}.`
            : `Created ${title}.`
      );
      requestAnimationFrame(() => titleRef.current?.focus());
    } catch (submitError) {
      if (draftChangedDuringSubmitRef.current) {
        // The user has started the next task, so it stays and the alert names the refused one.
        for (const draft of submittedAttachments) releaseAttachmentDraft(draft);
        setNotAdded(taskNotAddedMessage(title, submitError));
        return;
      }
      setDisplayedValue(submittedValue);
      setAttachments(submittedAttachments);
      onDraftChange?.(submittedValue);
      setDetailsOpen(hasDraft);
      // A refusal of particular files is shown on those files; the task text stays.
      const fileErrors = isTaskAttachmentDraftError(submitError)
        ? taskAttachmentDraftErrors(submitError, submittedAttachments)
        : {};
      if (Object.keys(fileErrors).length > 0) {
        setAttachmentErrors(fileErrors);
        announce((submitError as Error).message);
      } else {
        setError(
          isTaskAttachmentDraftError(submitError)
            ? submitError.message
            : offline
              ? "This task could not be queued. Your draft is still here."
              : "This task could not be created. Your draft is still here."
        );
      }
    } finally {
      submittingRef.current = false;
    }
  }

  async function retryFollowUp(followUp: QuickAddFollowUp) {
    if (retryingFollowUpId) return;
    setRetryingFollowUpId(followUp.id);
    try {
      await followUp.retry();
      updateFollowUps((current) => current.filter(({ id }) => id !== followUp.id));
      setAnnouncement("Task details applied.");
    } catch {
      setAnnouncement("Task details still could not be applied.");
    } finally {
      setRetryingFollowUpId(null);
    }
  }

  return (
    <section
      aria-labelledby={`${titleId}-heading`}
      data-slot="quick-add-panel"
      className={cn(
        "w-full rounded-xl border border-border bg-background p-4 text-foreground shadow-lg",
        className
      )}
    >
      <div className="mb-3">
        <h2 id={`${titleId}-heading`} className="text-sm font-semibold">
          Quick Add
        </h2>
        <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
          New tasks start in Braindump with no planned day.
        </p>
      </div>

      <form onSubmit={submit} className="grid gap-3">
        <div>
          <label htmlFor={titleId} className="sr-only">
            Task title
          </label>
          <TaskSmartTitleInput
            ref={titleRef}
            id={titleId}
            data-quick-add-title
            rows={1}
            autoFocus
            autoComplete="off"
            maxLength={TASK_TITLE_MAX_LENGTH}
            placeholder="What do you want to remember?"
            value={value.title}
            disabled={readOnly}
            directivesDisabled={readOnly || offline}
            acceptsRichClipboard={!attachmentsUnavailable}
            listOptions={offline ? [] : listOptions}
            labelOptions={
              offline || labelsLoading
                ? []
                : listLabelsOffline
                  ? labelOptions.filter((label) => !label.listId)
                  : labelOptions
            }
            selectedListId={value.listId}
            aria-describedby={error ? errorId : undefined}
            onValueChange={(title) => {
              setValue((current) => ({ ...current, title }));
              setError(null);
            }}
            onDirectiveApply={(selection, title) => {
              setValue((current) => {
                if (selection.kind === "priority") {
                  return { ...current, title, priority: selection.priority };
                }
                if (selection.kind === "list") {
                  return {
                    ...current,
                    title,
                    listId: selection.list.id,
                    labelIds: taskLabelIdsForList(labelOptions, current.labelIds, selection.list.id)
                  };
                }
                return {
                  ...current,
                  title,
                  labelIds: [...new Set([...current.labelIds, selection.label.id])]
                };
              });
              setError(null);
            }}
            onPaste={handlePaste}
            onDragOver={(event) => {
              if (
                !attachmentsUnavailable &&
                !submittingRef.current &&
                Array.from(event.dataTransfer.types).some((type) =>
                  ["Files", "text/uri-list"].includes(type)
                )
              ) {
                event.preventDefault();
                event.dataTransfer.dropEffect = "copy";
              }
            }}
            onDrop={handleDrop}
            onKeyDown={handleTitleKeyDown}
            className="min-h-11 max-h-40 resize-none py-3 leading-5"
          />
          {sourceLoading ? (
            <p className="mt-2 text-xs text-muted-foreground" role="status">
              Checking connected GitHub work…
            </p>
          ) : sourceSuggestion ? (
            <div
              className="mt-2 rounded-lg border bg-muted/30 p-3"
              role="group"
              aria-label="GitHub source suggestion"
            >
              <div className="flex min-w-0 items-start gap-2">
                {sourceSuggestion.itemKind === "issue" ? (
                  <CircleDotIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                ) : sourceSuggestion.itemKind === "pull_request" ? (
                  <GitPullRequestIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                ) : (
                  <MessagesSquareIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{sourceSuggestion.title}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {sourceSuggestion.repository.owner}/{sourceSuggestion.repository.name}#
                    {sourceSuggestion.repository.number}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setDismissedSourceTitle(value.title.trim());
                    setSourceSuggestion(null);
                    setAnnouncement("GitHub source suggestion ignored.");
                    requestAnimationFrame(() => titleRef.current?.focus());
                  }}
                >
                  Keep as text
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setAcceptedSource(sourceSuggestion);
                    setSourceSuggestion(null);
                    setDismissedSourceTitle(null);
                    setValue((current) => ({ ...current, title: sourceSuggestion.title }));
                    setAnnouncement("GitHub source accepted.");
                    requestAnimationFrame(() => titleRef.current?.focus());
                  }}
                >
                  Use GitHub item
                </Button>
              </div>
            </div>
          ) : acceptedSource ? (
            <div className="mt-2 flex min-h-11 items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-xs">
              <GitHubIcon className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">
                {acceptedSource.repository.owner}/{acceptedSource.repository.name}#
                {acceptedSource.repository.number}
              </span>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="Remove GitHub source"
                onClick={() => {
                  setAcceptedSource(null);
                  setAnnouncement("GitHub source removed from the draft.");
                  requestAnimationFrame(() => titleRef.current?.focus());
                }}
              >
                <XIcon aria-hidden="true" />
              </Button>
            </div>
          ) : null}
        </div>

        <TaskAttachmentDraftList
          drafts={attachments}
          disabled={attachmentsUnavailable}
          savedOnDevice={savedOnDevice}
          errors={displayedAttachmentErrors}
          onRemove={removeAttachment}
          focusAfterLastChip={focusAfterLastChip}
        />

        {detailsOpen ? (
          <div className="grid gap-3 rounded-lg bg-stone-50 p-3 sm:grid-cols-2">
            <label className="grid gap-1.5 text-xs font-medium">
              List
              <Select
                value={value.listId ?? "none"}
                disabled={readOnly}
                onValueChange={(nextValue) => {
                  const nextListId = nextValue === "none" ? null : nextValue;
                  setValue((current) => ({
                    ...current,
                    listId: nextListId,
                    labelIds: taskLabelIdsForList(labelOptions, current.labelIds, nextListId)
                  }));
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue>
                    {selectedList ? (
                      <span className="flex min-w-0 items-center gap-2">
                        <TaskListIcon
                          icon={selectedList.icon}
                          colorToken={selectedList.colorToken}
                          customIconUrl={selectedList.customIconUrl}
                        />
                        <span className="truncate">{selectedList.name}</span>
                      </span>
                    ) : (
                      "No list"
                    )}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="start">
                  <SelectItem value="none">
                    <span className="flex items-center gap-2">
                      <TaskListIcon variant="none" />
                      No list
                    </span>
                  </SelectItem>
                  {listOptions.map((list) => (
                    <SelectItem key={list.id} value={list.id}>
                      <span className="flex items-center gap-2">
                        <TaskListIcon
                          icon={list.icon}
                          colorToken={list.colorToken}
                          customIconUrl={list.customIconUrl}
                        />
                        {list.name}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>

            <label className="grid gap-1.5 text-xs font-medium">
              Priority
              <Select
                value={value.priority}
                disabled={readOnly}
                onValueChange={(priority) =>
                  setValue((current) => ({
                    ...current,
                    priority: priority as QuickAddValue["priority"]
                  }))
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="start">
                  <SelectItem value="none">No priority</SelectItem>
                  <SelectItem value="low">Low</SelectItem>
                  <SelectItem value="medium">Medium</SelectItem>
                  <SelectItem value="high">High</SelectItem>
                </SelectContent>
              </Select>
            </label>

            <div className="grid gap-1.5 text-xs font-medium">
              Planned
              <TaskDayPicker
                value={value.plannedDestination}
                options={planningOptions}
                triggerLabel="Choose planned placement"
                title="Plan task"
                customDateLabel="Choose a planned date"
                disabled={readOnly}
                onSelect={(plannedDestination) =>
                  setValue((current) => ({ ...current, plannedDestination }))
                }
              />
            </div>

            <div className="grid gap-1.5 text-xs font-medium">
              Due
              <TaskDayPicker
                value={value.dueDate}
                options={dueOptions}
                triggerLabel="Choose due date"
                title="Set due date"
                customDateLabel="Choose a due date"
                disabled={readOnly}
                onSelect={(dueDate) =>
                  setValue((current) => ({
                    ...current,
                    dueDate,
                    dueTime: dueDate ? current.dueTime : null
                  }))
                }
              />
            </div>

            {value.dueDate ? (
              <label className="grid gap-1.5 text-xs font-medium">
                Due time
                <Input
                  type="time"
                  value={value.dueTime ?? ""}
                  disabled={readOnly}
                  onChange={(event) => {
                    const dueTime = event.currentTarget.value || null;
                    setValue((current) => ({
                      ...current,
                      dueTime
                    }));
                  }}
                />
              </label>
            ) : null}

            <div className="grid gap-1.5 text-xs font-medium">
              Planned time
              <TaskDurationPicker
                trigger="field"
                value={value.plannedMinutes}
                disabled={readOnly}
                onSelect={(plannedMinutes) =>
                  setValue((current) => ({ ...current, plannedMinutes }))
                }
              />
            </div>

            <TaskLabelPicker
              className="rounded-md border border-border bg-background p-2 sm:col-span-2"
              labels={labelOptions}
              list={selectedList ? { id: selectedList.id, name: selectedList.name } : null}
              selectedIds={value.labelIds}
              loading={labelsLoading}
              pending={false}
              readOnly={readOnly}
              listLabelsOffline={listLabelsOffline}
              allowCreate={false}
              onToggle={(label, selected) =>
                setValue((current) => ({
                  ...current,
                  labelIds: selected
                    ? [...new Set([...current.labelIds, label.id])]
                    : current.labelIds.filter((labelId) => labelId !== label.id)
                }))
              }
            />
          </div>
        ) : null}

        {followUps.map((followUp) => (
          <div
            key={followUp.id}
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-stone-700"
          >
            <span>{followUp.message}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={retryingFollowUpId !== null}
              onClick={() => void retryFollowUp(followUp)}
            >
              {retryingFollowUpId === followUp.id ? "Retrying…" : "Retry"}
            </Button>
          </div>
        ))}

        {error || (draftStorageError && hasDraft) ? (
          <InlineError id={errorId} className="text-xs">
            {error ?? draftStorageError}
          </InlineError>
        ) : null}

        {notAdded ? <InlineError className="text-xs">{notAdded}</InlineError> : null}

        {readOnly ? (
          <p className="text-xs leading-5 text-muted-foreground">
            Quick Add is unavailable while your planner is read-only.
          </p>
        ) : offline && savedOnDevice ? (
          <p className="text-xs leading-5 text-muted-foreground">
            You are offline. Task details and files are saved on this device and synchronized when
            you reconnect.
            {showImageUrlHint ? ` ${TASK_ATTACHMENT_IMAGE_URL_OFFLINE_MESSAGE}` : null}
          </p>
        ) : offline ? (
          <p className="text-xs leading-5 text-muted-foreground">
            You are offline. Task details are saved on this device and synchronized when you
            reconnect. Attachments still require a connection.
          </p>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              tabIndex={-1}
              className="sr-only"
              aria-label="Choose files to attach"
              onChange={(event) => {
                addAttachments(draftsForFiles(Array.from(event.currentTarget.files ?? [])));
                event.currentTarget.value = "";
              }}
            />
            <Button
              ref={attachButtonRef}
              type="button"
              variant="ghost"
              size="sm"
              disabled={attachmentsUnavailable || attachments.length >= 20}
              onClick={() => fileInputRef.current?.click()}
            >
              <PaperclipIcon aria-hidden="true" />
              Attach files
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={readOnly}
              aria-expanded={detailsOpen}
              onClick={() => setDetailsOpen((current) => !current)}
            >
              <ChevronDownIcon
                className={cn("transition-transform", detailsOpen && "rotate-180")}
                aria-hidden="true"
              />
              {detailsOpen ? "Fewer details" : "Add details"}
            </Button>
            {hasDraft ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={readOnly}
                onClick={clearDraft}
              >
                Clear draft
              </Button>
            ) : null}
          </div>
          <Button type="submit" size="sm" disabled={readOnly || !value.title.trim()}>
            <PlusIcon aria-hidden="true" />
            {offline ? "Queue task" : "Add task"}
          </Button>
        </div>
      </form>

      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
    </section>
  );
}

export { QuickAddPanel };
