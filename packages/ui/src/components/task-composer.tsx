"use client";

import { PaperclipIcon, PlusIcon } from "lucide-react";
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
import { InlineError } from "./inline-error";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";
import { taskCardSurfaceClassName, type TaskPriority } from "./task-card";
import { TaskDayPicker, type TaskDayOption } from "./task-day-picker";
import {
  taskLabelIdsForList,
  TaskLabelPickerPopover,
  type TaskLabelOption
} from "./task-label-picker";
import { TaskListIcon, type TaskListColorToken, type TaskListIconName } from "./task-list-icon";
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
import { TaskDurationPicker, TaskPriorityPicker } from "./task-property-controls";
import { TaskSmartTitleInput } from "./task-smart-title-input";

export type TaskComposerListOption = {
  id: string;
  name: string;
  icon: TaskListIconName | null;
  colorToken?: TaskListColorToken | null;
  customIconUrl?: string | null;
};

export type TaskComposerOperationKeys = {
  createMutationId: string;
  labelAssignmentIdempotencyKey: string;
};

export type TaskComposerFollowUp = {
  id: string;
  message: string;
  retry: () => Promise<void>;
};

export type TaskComposerSubmitResult = void | {
  followUp: TaskComposerFollowUp;
};

export type TaskComposerSubmitOptions = {
  openDetails: boolean;
  priority: TaskPriority;
  plannedMinutes: number | null;
  listId: string | null;
  dueDate: string | null;
  labelIds: string[];
  attachments: TaskAttachmentDraft[];
};

export type TaskComposerDraftValue = Omit<
  TaskComposerSubmitOptions,
  "openDetails" | "attachments"
> & {
  title: string;
};

export const EMPTY_TASK_COMPOSER_DRAFT: TaskComposerDraftValue = {
  title: "",
  priority: "none",
  plannedMinutes: null,
  listId: null,
  dueDate: null,
  labelIds: []
};

export type { TaskAttachmentDraft } from "./task-attachment-drafts";

export type TaskComposerProps = {
  destinationId: string;
  destinationLabel: string;
  onSubmit: (
    title: string,
    options: TaskComposerSubmitOptions,
    operationKeys: TaskComposerOperationKeys
  ) => TaskComposerSubmitResult | Promise<TaskComposerSubmitResult>;
  placeholder?: string;
  submitErrorMessage?: string;
  dueOptions?: TaskDayOption[];
  listOptions?: TaskComposerListOption[];
  labelOptions?: TaskLabelOption[];
  labelsLoading?: boolean;
  metadataOffline?: boolean;
  listLabelsOffline?: boolean;
  /** The device is offline for attachments, the same input as Quick Add's `offline`. */
  attachmentsOffline?: boolean;
  /**
   * Offline attachments are enabled (ADR 0056): set it whenever the feature is advertised, online
   * or not. While `attachmentsOffline` is also set, files are kept on this device and upload when
   * the connection returns: they stay attachable, each staged file says it uploads when online,
   * and an image URL stays ordinary text because the server fetches it. Online, nothing changes.
   * Without it, attachments are unavailable offline.
   */
  attachmentsSavedOnDevice?: boolean;
  readOnly?: boolean;
  value?: TaskComposerDraftValue;
  onDraftChange?: (value: TaskComposerDraftValue) => void;
  operation?: TaskComposerDraftOperation | null;
  onOperationChange?: (operation: TaskComposerDraftOperation | null) => void;
  draftStorageError?: string | null;
  className?: string;
  inputClassName?: string;
};

export type TaskComposerDraftOperation = {
  fingerprint: string;
  keys: TaskComposerOperationKeys;
};

function createOperationId(): string {
  return globalThis.crypto.randomUUID();
}

function operationFingerprint(title: string, options: TaskComposerSubmitOptions): string {
  return JSON.stringify({
    title: title.trim(),
    priority: options.priority,
    plannedMinutes: options.plannedMinutes,
    listId: options.listId,
    dueDate: options.dueDate,
    labelIds: [...options.labelIds].sort(),
    attachmentIds: options.attachments.map(({ id }) => id).sort()
  });
}

function TaskComposer({
  destinationId,
  destinationLabel,
  onSubmit,
  placeholder = "Add",
  submitErrorMessage = "Task could not be added. Try again.",
  dueOptions = [],
  listOptions = [],
  labelOptions = [],
  labelsLoading = false,
  metadataOffline = false,
  listLabelsOffline = false,
  attachmentsOffline = false,
  attachmentsSavedOnDevice = false,
  readOnly = false,
  value: controlledValue,
  onDraftChange,
  operation: controlledOperation,
  onOperationChange,
  draftStorageError,
  className,
  inputClassName
}: TaskComposerProps) {
  const inputId = useId();
  const errorId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  const draftChangedDuringSubmitRef = useRef(false);
  const operationRef = useRef<TaskComposerDraftOperation | null>(null);
  const [internalValue, setInternalValue] = useState<TaskComposerDraftValue>(() => ({
    ...EMPTY_TASK_COMPOSER_DRAFT,
    ...controlledValue,
    labelIds: controlledValue?.labelIds ?? []
  }));
  const value = internalValue;
  const { title, priority, plannedMinutes, listId, dueDate, labelIds } = value;
  const [error, setError] = useState<string | null>(null);
  const [followUps, setFollowUps] = useState<TaskComposerFollowUp[]>([]);
  // A refused task the user had already moved on from; typing in the next one does not clear it.
  const [notAdded, setNotAdded] = useState<string | null>(null);
  const [retryingFollowUpId, setRetryingFollowUpId] = useState<string | null>(null);
  const { announcement, announce, setAnnouncement } = useLiveAnnouncement();
  const selectedList = listOptions.find((list) => list.id === listId);
  const [attachments, setAttachments] = useState<TaskAttachmentDraft[]>([]);
  const [attachmentErrors, setAttachmentErrors] = useState<Record<string, string>>({});
  const [imageUrlKeptAsText, setImageUrlKeptAsText] = useState(false);
  const [imageUrlsWaiting, setImageUrlsWaiting] = useState(false);
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;
  const attachButtonRef = useRef<HTMLButtonElement>(null);
  // The same semantics as Quick Add: the prop enables the feature, the offline input applies it.
  const savedOnDevice = attachmentsOffline && attachmentsSavedOnDevice;
  const attachmentsBlocked = attachmentsOffline && !attachmentsSavedOnDevice;
  const attachmentsUnavailable = readOnly || attachmentsBlocked;
  // The hint lasts only while an image link is still in the title.
  const showImageUrlHint = savedOnDevice && imageUrlKeptAsText && containsHttpsUrl(title);
  // An image link's "reconnect" error lasts only while offline and only for links still attached.
  const displayedAttachmentErrors =
    savedOnDevice && imageUrlsWaiting
      ? { ...attachmentErrors, ...imageUrlDraftErrors(attachments) }
      : attachmentErrors;
  const hasSerializableDraft =
    title.trim().length > 0 ||
    priority !== "none" ||
    plannedMinutes !== null ||
    listId !== null ||
    dueDate !== null ||
    labelIds.length > 0;
  const showActions =
    hasSerializableDraft || attachments.length > 0 || error !== null || Boolean(draftStorageError);

  function updateDraft(
    update: TaskComposerDraftValue | ((current: TaskComposerDraftValue) => TaskComposerDraftValue)
  ) {
    const next = typeof update === "function" ? update(value) : update;
    if (submittingRef.current) draftChangedDuringSubmitRef.current = true;
    setInternalValue(next);
    onDraftChange?.(next);
  }

  function updateDisplayedDraft(value: TaskComposerDraftValue) {
    setInternalValue(value);
  }

  function updateOperation(operation: TaskComposerDraftOperation | null) {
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

  /** After the last chip is removed, focus the attach button, or the title when it is gone. */
  function focusAfterLastChip() {
    requestAnimationFrame(() => {
      const attach = attachButtonRef.current;
      if (attach && !attach.disabled) attach.focus();
      else inputRef.current?.focus();
    });
  }

  function clearAttachments() {
    setAttachments((current) => {
      for (const draft of current) releaseAttachmentDraft(draft);
      return [];
    });
    setAttachmentErrors({});
    setImageUrlsWaiting(false);
  }

  /** Offline, an image URL is pasted as text; the hint says when images from links are added. */
  function keepImageUrlAsText() {
    setImageUrlKeptAsText(true);
    announce(TASK_ATTACHMENT_IMAGE_URL_OFFLINE_MESSAGE);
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
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    if (title.length === 0) {
      input.style.height = "44px";
      input.style.overflowY = "hidden";
      return;
    }
    input.style.height = "auto";
    const nextHeight = Math.min(input.scrollHeight, 160);
    input.style.height = `${nextHeight}px`;
    input.style.overflowY = input.scrollHeight > 160 ? "auto" : "hidden";
  }, [title]);

  function resetDraft() {
    updateOperation(null);
    updateDraft({ ...EMPTY_TASK_COMPOSER_DRAFT, labelIds: [] });
    clearAttachments();
    setImageUrlKeptAsText(false);
    setError(null);
  }

  async function submit(openDetails: boolean, restoreFocusAfterSubmit = false) {
    const trimmedTitle = title.trim();
    if (!trimmedTitle || readOnly || submittingRef.current) return;
    if (attachmentsBlocked && attachments.length > 0) {
      setError("Reconnect to upload or remove attachments before adding this task.");
      return;
    }
    // Offline, an image URL is never queued for a later server fetch (ADR 0056): it waits.
    if (savedOnDevice && Object.keys(imageUrlDraftErrors(attachments)).length > 0) {
      setImageUrlsWaiting(true);
      announce(TASK_ATTACHMENT_IMAGE_URL_RECONNECT_MESSAGE);
      return;
    }
    const options: TaskComposerSubmitOptions = {
      openDetails,
      priority,
      plannedMinutes,
      listId,
      dueDate,
      labelIds: [...labelIds].sort(),
      attachments: [...attachments]
    };
    const fingerprint = operationFingerprint(trimmedTitle, options);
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
      updateOperation(activeOperation);
    }

    const form = formRef.current;
    let focusMovedOutside = false;
    function markOutsideInteraction(event: Event) {
      const target = event.target;
      if (target instanceof Node && target !== document.body && !form?.contains(target)) {
        focusMovedOutside = true;
      }
    }

    if (restoreFocusAfterSubmit) {
      document.addEventListener("focusin", markOutsideInteraction);
      document.addEventListener("pointerdown", markOutsideInteraction, true);
    }

    submittingRef.current = true;
    draftChangedDuringSubmitRef.current = false;
    setError(null);
    setNotAdded(null);
    setAttachmentErrors({});
    setImageUrlsWaiting(false);
    const submittedDraft: TaskComposerDraftValue = {
      title: trimmedTitle,
      priority: options.priority,
      plannedMinutes: options.plannedMinutes,
      listId: options.listId,
      dueDate: options.dueDate,
      labelIds: options.labelIds
    };
    updateDisplayedDraft({ ...EMPTY_TASK_COMPOSER_DRAFT, labelIds: [] });
    setAttachments([]);

    try {
      const result = await onSubmit(trimmedTitle, options, activeOperation.keys);
      if (result?.followUp) {
        setFollowUps((current) => [
          ...current.filter(({ id }) => id !== result.followUp.id),
          result.followUp
        ]);
      }
      updateOperation(null);
      if (!draftChangedDuringSubmitRef.current) {
        onDraftChange?.({ ...EMPTY_TASK_COMPOSER_DRAFT, labelIds: [] });
      }
      for (const draft of options.attachments) releaseAttachmentDraft(draft);
      setImageUrlKeptAsText(false);
      if (restoreFocusAfterSubmit && !focusMovedOutside) {
        requestAnimationFrame(() => {
          const activeElement = document.activeElement;
          if (
            !focusMovedOutside &&
            (activeElement === document.body || formRef.current?.contains(activeElement))
          ) {
            inputRef.current?.focus();
          }
        });
      }
    } catch (submitError) {
      if (draftChangedDuringSubmitRef.current) {
        // The user has started the next task, so it stays and the alert names the refused one.
        for (const draft of options.attachments) releaseAttachmentDraft(draft);
        setNotAdded(taskNotAddedMessage(trimmedTitle, submitError));
        return;
      }
      updateDisplayedDraft(submittedDraft);
      setAttachments(options.attachments);
      onDraftChange?.(submittedDraft);
      // A refusal of particular files is shown on those files; the task text stays.
      const fileErrors = isTaskAttachmentDraftError(submitError)
        ? taskAttachmentDraftErrors(submitError, options.attachments)
        : {};
      if (Object.keys(fileErrors).length > 0) {
        setAttachmentErrors(fileErrors);
        announce((submitError as Error).message);
      } else {
        setError(
          isTaskAttachmentDraftError(submitError) ? submitError.message : submitErrorMessage
        );
      }
    } finally {
      if (restoreFocusAfterSubmit) {
        document.removeEventListener("focusin", markOutsideInteraction);
        document.removeEventListener("pointerdown", markOutsideInteraction, true);
      }
      submittingRef.current = false;
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit(false, true);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      if (submittingRef.current) return;
      resetDraft();
      event.currentTarget.blur();
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      const openDetails = event.metaKey || event.ctrlKey;
      void submit(openDetails, !openDetails);
    }
  }

  async function retryFollowUp(followUp: TaskComposerFollowUp) {
    if (retryingFollowUpId) return;
    setRetryingFollowUpId(followUp.id);
    try {
      await followUp.retry();
      setFollowUps((current) => current.filter(({ id }) => id !== followUp.id));
      setAnnouncement("Labels applied.");
    } catch {
      setAnnouncement("Labels still could not be applied.");
    } finally {
      setRetryingFollowUpId(null);
    }
  }

  return (
    <div data-slot="task-composer" className={cn("min-w-0", className)}>
      <form
        ref={formRef}
        data-task-composer={destinationId}
        data-actions-visible={showActions || undefined}
        onSubmit={handleSubmit}
        className={cn(
          taskCardSurfaceClassName,
          "focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background"
        )}
      >
        <label htmlFor={inputId} className="sr-only">
          Add task to {destinationLabel}
        </label>
        <TaskSmartTitleInput
          ref={inputRef}
          id={inputId}
          data-task-composer-title
          rows={1}
          value={title}
          maxLength={TASK_TITLE_MAX_LENGTH}
          placeholder={placeholder}
          disabled={readOnly}
          directivesDisabled={readOnly}
          acceptsRichClipboard={!attachmentsUnavailable}
          listOptions={metadataOffline ? [] : listOptions}
          labelOptions={
            metadataOffline || labelsLoading
              ? []
              : listLabelsOffline
                ? labelOptions.filter((label) => !label.listId)
                : labelOptions
          }
          selectedListId={listId}
          aria-describedby={error || draftStorageError ? errorId : undefined}
          aria-keyshortcuts="Enter Control+Enter Meta+Enter Escape"
          autoComplete="off"
          onValueChange={(title) => {
            updateDraft((current) => ({ ...current, title }));
            setError(null);
          }}
          onDirectiveApply={(selection, title) => {
            updateDraft((current) => {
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
          onKeyDown={handleKeyDown}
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
          className={cn(
            "min-h-11 max-h-40 resize-none border-0 bg-transparent px-1 py-3 text-[0.9375rem] font-semibold leading-5 shadow-none focus-visible:border-transparent focus-visible:bg-transparent focus-visible:ring-0",
            inputClassName
          )}
        />

        <TaskAttachmentDraftList
          drafts={attachments}
          disabled={attachmentsUnavailable}
          savedOnDevice={savedOnDevice}
          errors={displayedAttachmentErrors}
          onRemove={removeAttachment}
          focusAfterLastChip={focusAfterLastChip}
        />

        {showActions ? (
          <div
            data-slot="task-composer-actions"
            className="flex min-h-11 w-full min-w-0 items-center gap-0.5"
          >
            <TaskPriorityPicker
              value={priority}
              disabled={readOnly}
              onSelect={(priority) => updateDraft((current) => ({ ...current, priority }))}
            />
            <TaskDurationPicker
              value={plannedMinutes}
              disabled={readOnly}
              onSelect={(plannedMinutes) =>
                updateDraft((current) => ({ ...current, plannedMinutes }))
              }
            />
            <Select
              value={listId ?? "none"}
              disabled={readOnly || metadataOffline}
              onValueChange={(value) => {
                if (value) {
                  const nextListId = value === "none" ? null : value;
                  updateDraft((current) => ({
                    ...current,
                    listId: nextListId,
                    labelIds: taskLabelIdsForList(labelOptions, current.labelIds, nextListId)
                  }));
                }
              }}
            >
              <SelectTrigger
                size="sm"
                showChevron={false}
                aria-label={`List for new task: ${selectedList?.name ?? "No list"}`}
                className="h-8 w-auto min-w-0 gap-1 border-0 bg-transparent px-2 text-muted-foreground shadow-none hover:bg-accent"
              >
                <SelectValue>
                  <span className="flex min-w-0 items-center gap-1">
                    <TaskListIcon
                      icon={selectedList?.icon}
                      colorToken={selectedList?.colorToken}
                      customIconUrl={selectedList?.customIconUrl}
                      className={!selectedList ? "text-current" : undefined}
                    />
                    {selectedList ? (
                      <span className="max-w-20 truncate text-[0.6875rem]">
                        {selectedList.name}
                      </span>
                    ) : null}
                  </span>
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
            <TaskDayPicker
              value={dueDate}
              options={dueOptions}
              trigger="icon"
              triggerLabel={`Due date for new task: ${dueDate ?? "Not set"}`}
              title="Due date"
              customDateLabel="Choose a due date"
              disabled={readOnly}
              onSelect={(dueDate) => updateDraft((current) => ({ ...current, dueDate }))}
              className="text-muted-foreground"
            />
            <TaskLabelPickerPopover
              taskTitle="new task"
              labels={labelOptions}
              list={selectedList ? { id: selectedList.id, name: selectedList.name } : null}
              selectedIds={labelIds}
              loading={labelsLoading}
              pending={false}
              readOnly={readOnly}
              offline={metadataOffline}
              listLabelsOffline={listLabelsOffline}
              allowCreate={false}
              onToggle={(label, selected) => {
                updateDraft((current) => ({
                  ...current,
                  labelIds: selected
                    ? [...new Set([...current.labelIds, label.id])]
                    : current.labelIds.filter((labelId) => labelId !== label.id)
                }));
              }}
            />
            <input
              ref={fileInputRef}
              type="file"
              multiple
              tabIndex={-1}
              className="sr-only"
              disabled={attachmentsUnavailable}
              aria-label="Choose files to attach"
              onChange={(event) => {
                addAttachments(draftsForFiles(Array.from(event.currentTarget.files ?? [])));
                event.currentTarget.value = "";
              }}
            />
            <Button
              ref={attachButtonRef}
              type="button"
              size="icon-sm"
              variant="ghost"
              disabled={attachmentsUnavailable || attachments.length >= 20}
              aria-label="Attach files"
              className="text-muted-foreground"
              onClick={() => fileInputRef.current?.click()}
            >
              <PaperclipIcon aria-hidden="true" />
            </Button>
            <Button
              type="submit"
              size="icon-sm"
              variant="ghost"
              disabled={readOnly || !title.trim()}
              aria-label={`Add task to ${destinationLabel}`}
              className="ml-auto text-foreground"
            >
              <PlusIcon />
            </Button>
          </div>
        ) : null}
      </form>
      {error || (draftStorageError && hasSerializableDraft) ? (
        <InlineError id={errorId} className="mt-2 px-2.5 py-1.5 text-xs">
          {error ?? draftStorageError}
        </InlineError>
      ) : null}
      {notAdded ? (
        <InlineError className="mt-2 px-2.5 py-1.5 text-xs">{notAdded}</InlineError>
      ) : null}
      {showImageUrlHint ? (
        <p className="mt-2 px-2.5 text-xs leading-5 text-muted-foreground">
          {TASK_ATTACHMENT_IMAGE_URL_OFFLINE_MESSAGE}
        </p>
      ) : null}
      {followUps.map((followUp) => (
        <div
          key={followUp.id}
          role="alert"
          className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning-border bg-warning-surface px-2.5 py-1.5 text-xs text-warning-foreground"
        >
          <span>{followUp.message}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={retryingFollowUpId !== null}
            onClick={() => void retryFollowUp(followUp)}
          >
            {retryingFollowUpId === followUp.id ? "Retrying…" : "Retry labels"}
          </Button>
        </div>
      ))}
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}

export { TaskComposer };
