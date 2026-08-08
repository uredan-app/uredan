"use client";

import { ChevronDownIcon, LoaderCircleIcon, PaperclipIcon, PlusIcon } from "lucide-react";
import { type ClipboardEvent, type FormEvent, useEffect, useId, useRef, useState } from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { InlineError } from "./inline-error";
import { Input } from "./input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";
import {
  appendAttachmentDrafts,
  draftForImageUrl,
  draftsForFiles,
  releaseAttachmentDraft,
  TaskAttachmentDraftList,
  type TaskAttachmentDraft
} from "./task-attachment-drafts";
import { TaskDayPicker, type TaskDayOption } from "./task-day-picker";
import { TaskLabelPicker, type TaskLabelOption } from "./task-label-picker";
import { TaskListIcon, type TaskListIconName } from "./task-list-icon";
import { TaskDurationPicker } from "./task-property-controls";

export type QuickAddListOption = {
  id: string;
  name: string;
  icon: TaskListIconName | null;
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
    attachments: TaskAttachmentDraft[]
  ) => QuickAddSubmitResult | Promise<QuickAddSubmitResult>;
  initialDraft?: QuickAddValue;
  onDraftChange?: (value: QuickAddValue) => void;
  initialOperation?: QuickAddDraftOperation | null;
  onOperationChange?: (operation: QuickAddDraftOperation | null) => void;
  initialFollowUps?: QuickAddFollowUp[];
  onFollowUpsChange?: (followUps: QuickAddFollowUp[]) => void;
  readOnly?: boolean;
  offline?: boolean;
  className?: string;
};

const emptyValue: QuickAddValue = {
  title: "",
  listId: null,
  plannedDestination: null,
  dueDate: null,
  dueTime: null,
  priority: "none",
  plannedMinutes: null,
  labelIds: []
};

function quickAddFingerprint(value: QuickAddValue): string {
  return JSON.stringify({
    ...value,
    title: value.title.trim(),
    labelIds: [...value.labelIds].sort()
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
  initialDraft,
  onDraftChange,
  initialOperation,
  onOperationChange,
  initialFollowUps = [],
  onFollowUpsChange,
  readOnly = false,
  offline = false,
  className
}: QuickAddPanelProps) {
  const titleId = useId();
  const errorId = useId();
  const titleRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  const operationRef = useRef<QuickAddDraftOperation | null>(initialOperation ?? null);
  const followUpsRef = useRef<QuickAddFollowUp[]>(initialFollowUps);
  const [value, setValue] = useState<QuickAddValue>(() => ({
    ...emptyValue,
    ...initialDraft,
    labelIds: initialDraft?.labelIds ?? []
  }));
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [followUps, setFollowUps] = useState<QuickAddFollowUp[]>(initialFollowUps);
  const [retryingFollowUpId, setRetryingFollowUpId] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<TaskAttachmentDraft[]>([]);
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;
  const selectedList = listOptions.find(({ id }) => id === value.listId);
  const hasDraft =
    value.title.length > 0 ||
    value.listId !== null ||
    value.plannedDestination !== null ||
    value.dueDate !== null ||
    value.dueTime !== null ||
    value.priority !== "none" ||
    value.plannedMinutes !== null ||
    value.labelIds.length > 0 ||
    attachments.length > 0;

  useEffect(
    () => () => {
      for (const draft of attachmentsRef.current) releaseAttachmentDraft(draft);
    },
    []
  );

  useEffect(() => {
    onDraftChange?.(value);
  }, [onDraftChange, value]);

  function updateFollowUps(update: (current: QuickAddFollowUp[]) => QuickAddFollowUp[]): void {
    const next = update(followUpsRef.current);
    followUpsRef.current = next;
    setFollowUps(next);
    onFollowUpsChange?.(next);
  }

  function clearDraft() {
    if (submitting) return;
    operationRef.current = null;
    onOperationChange?.(null);
    setValue(emptyValue);
    setAttachments((current) => {
      for (const draft of current) releaseAttachmentDraft(draft);
      return [];
    });
    onDraftChange?.(emptyValue);
    setDetailsOpen(false);
    setError(null);
    setAnnouncement("Quick Add draft cleared.");
    requestAnimationFrame(() => titleRef.current?.focus());
  }

  function addAttachments(next: TaskAttachmentDraft[]) {
    if (next.length === 0) return;
    setAttachments((current) => appendAttachmentDrafts(current, next));
    setError(null);
  }

  function removeAttachment(id: string) {
    setAttachments((current) => {
      const draft = current.find((item) => item.id === id);
      if (draft) releaseAttachmentDraft(draft);
      return current.filter((item) => item.id !== id);
    });
  }

  function handlePaste(event: ClipboardEvent<HTMLInputElement>) {
    if (readOnly || offline || submittingRef.current) return;
    const files = Array.from(event.clipboardData.files);
    if (files.length > 0) {
      event.preventDefault();
      addAttachments(draftsForFiles(files));
      return;
    }
    const draft = draftForImageUrl(event.clipboardData.getData("text/plain"));
    if (!draft) return;
    event.preventDefault();
    addAttachments([draft]);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = value.title.trim();
    if (!title || readOnly || submittingRef.current) return;

    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const submittedValue = offline
        ? {
            ...emptyValue,
            title
          }
        : { ...value, title, labelIds: [...value.labelIds].sort() };
      const fingerprint = quickAddFingerprint(submittedValue);
      if (operationRef.current?.fingerprint !== fingerprint) {
        operationRef.current = {
          fingerprint,
          keys: {
            createMutationId: createOperationId(),
            labelAssignmentIdempotencyKey: createOperationId()
          }
        };
        onOperationChange?.(operationRef.current);
      }
      const result = await onSubmit(submittedValue, operationRef.current.keys, [...attachments]);
      if (result?.followUp) {
        updateFollowUps((current) => [
          ...current.filter(({ id }) => id !== result.followUp.id),
          result.followUp
        ]);
      }
      operationRef.current = null;
      onOperationChange?.(null);
      setValue(emptyValue);
      setAttachments((current) => {
        for (const draft of current) releaseAttachmentDraft(draft);
        return [];
      });
      onDraftChange?.(emptyValue);
      setDetailsOpen(false);
      setAnnouncement(
        result?.followUp
          ? `Created ${title}. ${result.followUp.message}`
          : offline
            ? `Queued ${title}.`
            : `Created ${title}.`
      );
      requestAnimationFrame(() => titleRef.current?.focus());
    } catch {
      setError(
        offline
          ? "This task could not be queued. Your draft is still here."
          : "This task could not be created. Your draft is still here."
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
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

      <form aria-busy={submitting || undefined} onSubmit={submit} className="grid gap-3">
        <div>
          <label htmlFor={titleId} className="sr-only">
            Task title
          </label>
          <Input
            ref={titleRef}
            id={titleId}
            autoFocus
            autoComplete="off"
            maxLength={240}
            placeholder="What do you want to remember?"
            value={value.title}
            disabled={readOnly}
            readOnly={submitting}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => {
              const title = event.currentTarget.value;
              setValue((current) => ({ ...current, title }));
              setError(null);
            }}
            onPaste={handlePaste}
          />
        </div>

        <TaskAttachmentDraftList
          drafts={attachments}
          disabled={readOnly || offline || submitting}
          onRemove={removeAttachment}
        />

        {detailsOpen && !offline ? (
          <div className="grid gap-3 rounded-lg bg-stone-50 p-3 sm:grid-cols-2">
            <label className="grid gap-1.5 text-xs font-medium">
              List
              <Select
                value={value.listId ?? "none"}
                disabled={readOnly || submitting}
                onValueChange={(nextValue) =>
                  setValue((current) => ({
                    ...current,
                    listId: nextValue === "none" ? null : nextValue
                  }))
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue>
                    {selectedList ? (
                      <span className="flex min-w-0 items-center gap-2">
                        <TaskListIcon icon={selectedList.icon} />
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
                        <TaskListIcon icon={list.icon} />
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
                disabled={readOnly || submitting}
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
                disabled={readOnly || submitting}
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
                disabled={readOnly || submitting}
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
                  disabled={readOnly || submitting}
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
                disabled={readOnly || submitting}
                onSelect={(plannedMinutes) =>
                  setValue((current) => ({ ...current, plannedMinutes }))
                }
              />
            </div>

            <TaskLabelPicker
              className="rounded-md border border-border bg-background p-2 sm:col-span-2"
              labels={labelOptions}
              selectedIds={value.labelIds}
              loading={labelsLoading}
              pending={submitting}
              readOnly={readOnly}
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

        {error ? (
          <InlineError id={errorId} className="text-xs">
            {error}
          </InlineError>
        ) : null}

        {readOnly ? (
          <p className="text-xs leading-5 text-muted-foreground">
            Quick Add is unavailable while your planner is read-only.
          </p>
        ) : offline ? (
          <p className="text-xs leading-5 text-muted-foreground">
            You are offline. This task will be queued on this device and synchronized when you
            reconnect.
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
              type="button"
              variant="ghost"
              size="sm"
              disabled={readOnly || submitting || offline || attachments.length >= 20}
              onClick={() => fileInputRef.current?.click()}
            >
              <PaperclipIcon aria-hidden="true" />
              Attach files
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={readOnly || submitting || offline}
              aria-expanded={detailsOpen}
              onClick={() => setDetailsOpen((current) => !current)}
            >
              <ChevronDownIcon
                className={cn("transition-transform", detailsOpen && "rotate-180")}
                aria-hidden="true"
              />
              {offline ? "Details available online" : detailsOpen ? "Fewer details" : "Add details"}
            </Button>
            {hasDraft ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={readOnly || submitting}
                onClick={clearDraft}
              >
                Clear draft
              </Button>
            ) : null}
          </div>
          <Button type="submit" size="sm" disabled={readOnly || submitting || !value.title.trim()}>
            {submitting ? (
              <LoaderCircleIcon
                className="animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
            ) : (
              <PlusIcon aria-hidden="true" />
            )}
            {submitting ? (offline ? "Queueing…" : "Adding…") : offline ? "Queue task" : "Add task"}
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
