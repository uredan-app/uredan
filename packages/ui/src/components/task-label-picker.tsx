"use client";

import {
  ChevronDownIcon,
  LoaderCircleIcon,
  PlusIcon,
  SparklesIcon,
  TagIcon,
  TagsIcon,
  XIcon
} from "lucide-react";
import { type FormEvent, useId, useMemo, useRef, useState } from "react";

import { cn } from "../lib/utils";
import { Button, buttonVariants } from "./button";
import { Checkbox } from "./checkbox";
import { InlineError } from "./inline-error";
import { Input } from "./input";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";

export const TASK_LABEL_COLOR_TOKENS = [
  "stone",
  "blue",
  "teal",
  "green",
  "amber",
  "orange",
  "rose",
  "violet"
] as const;

export type TaskLabelColorToken = (typeof TASK_LABEL_COLOR_TOKENS)[number];

const colorTokenClassNames: Record<TaskLabelColorToken, string> = {
  stone: "text-[var(--uredan-label-stone)]",
  blue: "text-[var(--uredan-label-blue)]",
  teal: "text-[var(--uredan-label-teal)]",
  green: "text-[var(--uredan-label-green)]",
  amber: "text-[var(--uredan-label-amber)]",
  orange: "text-[var(--uredan-label-orange)]",
  rose: "text-[var(--uredan-label-rose)]",
  violet: "text-[var(--uredan-label-violet)]"
};

export const TASK_LABEL_COLOR_NAMES: Record<TaskLabelColorToken, string> = {
  stone: "Stone",
  blue: "Blue",
  teal: "Teal",
  green: "Green",
  amber: "Amber",
  orange: "Orange",
  rose: "Rose",
  violet: "Violet"
};

function isTaskLabelColorToken(value: string | null): value is TaskLabelColorToken {
  return TASK_LABEL_COLOR_TOKENS.some((token) => token === value);
}

function LabelColorIcon({
  colorToken,
  className
}: {
  colorToken: TaskLabelColorToken;
  className?: string;
}) {
  return (
    <TagIcon
      aria-hidden="true"
      data-label-color={colorToken}
      data-label-indicator="tag"
      strokeWidth={2.5}
      className={cn("size-3 shrink-0", colorTokenClassNames[colorToken], className)}
    />
  );
}

export type TaskLabelOption = {
  id: string;
  name: string;
  version: number;
  colorToken?: TaskLabelColorToken;
  archived?: boolean;
};

export type TaskLabelPickerProps = {
  labels: readonly TaskLabelOption[];
  selectedIds: readonly string[];
  loading?: boolean;
  pending?: boolean;
  readOnly?: boolean;
  offline?: boolean;
  error?: string | null;
  onToggle: (label: TaskLabelOption, selected: boolean) => void | Promise<void>;
  onSuggest?: () => Promise<readonly string[]>;
  onCreate?: (name: string, colorToken: TaskLabelColorToken) => void | Promise<void>;
  allowCreate?: boolean;
  className?: string;
};

function TaskLabelPicker({
  labels,
  selectedIds,
  loading = false,
  pending = false,
  readOnly = false,
  offline = false,
  error,
  onToggle,
  onSuggest,
  onCreate,
  allowCreate = true,
  className
}: TaskLabelPickerProps) {
  const headingId = useId();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [colorToken, setColorToken] = useState<TaskLabelColorToken>("stone");
  const [query, setQuery] = useState("");
  const [suggesting, setSuggesting] = useState(false);
  const [suggestedIds, setSuggestedIds] = useState<readonly string[]>([]);
  const [suggestionMessage, setSuggestionMessage] = useState<string | null>(null);
  const [suggestionError, setSuggestionError] = useState<string | null>(null);
  const suggestionRevision = useRef(0);
  const disabled = pending || readOnly || offline;
  const selected = new Set(selectedIds);
  const normalizedQuery = query.trim().toLocaleLowerCase("en");
  const activeLabels = labels.filter((label) => !label.archived);
  const visibleLabels =
    normalizedQuery.length === 0
      ? activeLabels
      : activeLabels.filter((label) =>
          label.name.toLocaleLowerCase("en").includes(normalizedQuery)
        );

  async function createLabel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextName = name.trim();
    if (!nextName || disabled || !onCreate) return;
    try {
      await onCreate(nextName, colorToken);
      setName("");
      setColorToken("stone");
      setCreating(false);
    } catch {
      // Preserve the attempted name while the controlled error surface explains the failure.
    }
  }

  async function suggestLabels() {
    if (!onSuggest || disabled || suggesting) return;
    const revision = suggestionRevision.current;
    setSuggesting(true);
    setSuggestionMessage(null);
    setSuggestionError(null);
    try {
      const labelIds = await onSuggest();
      if (suggestionRevision.current !== revision) return;
      const activeIds = new Set(activeLabels.map(({ id }) => id));
      const nextSuggestedIds = [...new Set(labelIds)].filter((id) => activeIds.has(id)).slice(0, 3);
      setSuggestedIds(nextSuggestedIds);
      setSuggestionMessage(
        nextSuggestedIds.length === 0
          ? "No matching labels were suggested."
          : "Suggested labels are marked below. Review and apply them yourself."
      );
    } catch {
      setSuggestionError("Label suggestions are unavailable. Try again.");
    } finally {
      setSuggesting(false);
    }
  }

  return (
    <section aria-labelledby={headingId} className={cn("space-y-2", className)}>
      <div className="flex min-h-8 items-center justify-between gap-3">
        <div>
          <h3 id={headingId} className="text-sm font-medium">
            Labels
          </h3>
          <p className="text-xs text-muted-foreground">
            {loading
              ? "Loading labels…"
              : selected.size === 0
                ? "No labels"
                : `${selected.size} ${selected.size === 1 ? "label" : "labels"} applied`}
          </p>
        </div>
        <div className="flex items-center gap-1">
          {onSuggest && activeLabels.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled || suggesting}
              onClick={() => void suggestLabels()}
            >
              {suggesting ? (
                <LoaderCircleIcon
                  className="animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
              ) : (
                <SparklesIcon aria-hidden="true" />
              )}
              {suggesting ? "Suggesting…" : "Suggest"}
            </Button>
          ) : null}
          {allowCreate ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled || labels.length >= 500}
              aria-expanded={creating}
              onClick={() => setCreating(true)}
            >
              <PlusIcon />
              Create
            </Button>
          ) : null}
        </div>
      </div>

      {suggestionMessage ? (
        <p role="status" className="text-xs text-muted-foreground">
          {suggestionMessage}
        </p>
      ) : null}
      {suggestionError ? <InlineError>{suggestionError}</InlineError> : null}

      {!loading && activeLabels.length > 0 ? (
        <label className="grid gap-1 text-xs font-medium">
          Search labels
          <Input
            type="search"
            value={query}
            maxLength={200}
            disabled={pending}
            placeholder="Find a label"
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              event.stopPropagation();
            }}
          />
        </label>
      ) : null}

      {loading ? (
        <div
          role="status"
          className="flex min-h-11 items-center gap-2 text-sm text-muted-foreground"
        >
          <TagsIcon aria-hidden="true" />
          Loading…
        </div>
      ) : activeLabels.length > 0 && visibleLabels.length > 0 ? (
        <fieldset disabled={disabled} className="grid gap-1">
          <legend className="sr-only">Apply labels</legend>
          {visibleLabels.map((label) => (
            <label
              key={label.id}
              className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-1.5 text-sm hover:bg-muted has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
            >
              <Checkbox
                checked={selected.has(label.id)}
                onCheckedChange={(checked) => {
                  suggestionRevision.current += 1;
                  setSuggestedIds((current) => current.filter((id) => id !== label.id));
                  setSuggestionMessage(null);
                  void Promise.resolve(onToggle(label, checked)).catch(() => undefined);
                }}
              />
              <LabelColorIcon colorToken={label.colorToken ?? "stone"} />
              <span className="min-w-0 truncate">
                <span className="sr-only">Apply </span>
                {label.name}
              </span>
              {suggestedIds.includes(label.id) ? (
                <span className="ml-auto text-xs text-muted-foreground">Suggested</span>
              ) : null}
            </label>
          ))}
        </fieldset>
      ) : activeLabels.length > 0 ? (
        <p className="text-xs leading-5 text-muted-foreground">
          No labels match “{query.trim()}”. Clear the search to see every active label.
        </p>
      ) : (
        <p className="text-xs leading-5 text-muted-foreground">
          {allowCreate
            ? "Create a label to group related tasks without changing their List or planned date."
            : "No active labels are available."}
        </p>
      )}

      {allowCreate && creating ? (
        <form onSubmit={createLabel} className="grid gap-2 rounded-md border p-2">
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-end gap-2">
            <div className="grid gap-1 text-xs font-medium">
              <span>Label color</span>
              <Select
                value={colorToken}
                disabled={disabled}
                onValueChange={(value) => {
                  if (isTaskLabelColorToken(value)) setColorToken(value);
                }}
              >
                <SelectTrigger aria-label="Label color" className="min-w-9 px-2">
                  <SelectValue className="inline-flex items-center">
                    <LabelColorIcon colorToken={colorToken} />
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="start">
                  {TASK_LABEL_COLOR_TOKENS.map((token) => (
                    <SelectItem key={token} value={token}>
                      <span className="flex items-center gap-2">
                        <LabelColorIcon colorToken={token} />
                        {TASK_LABEL_COLOR_NAMES[token]}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <label className="grid min-w-0 gap-1 text-xs font-medium">
              Label name
              <Input
                autoFocus
                value={name}
                maxLength={200}
                disabled={disabled}
                onChange={(event) => setName(event.currentTarget.value)}
              />
            </label>
          </div>
          <div className="flex items-center justify-end gap-2">
            <Button type="submit" size="sm" disabled={disabled || !name.trim()}>
              Create and apply
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={pending}
              aria-label="Cancel label creation"
              onClick={() => {
                setName("");
                setColorToken("stone");
                setCreating(false);
              }}
            >
              <XIcon />
            </Button>
          </div>
        </form>
      ) : null}

      {offline ? (
        <p className="text-xs text-muted-foreground">
          Connect to the internet to create or apply labels.
        </p>
      ) : null}
      {error ? <InlineError>{error}</InlineError> : null}
    </section>
  );
}

export type TaskLabelPickerPopoverProps = TaskLabelPickerProps & {
  taskTitle: string;
  trigger?: "compact" | "field";
};

function TaskLabelPickerPopover({
  taskTitle,
  labels,
  selectedIds,
  loading = false,
  pending = false,
  readOnly = false,
  offline = false,
  error,
  onToggle,
  onSuggest,
  onCreate,
  allowCreate = false,
  trigger = "compact",
  className
}: TaskLabelPickerPopoverProps) {
  const [open, setOpen] = useState(false);
  const [actionPending, setActionPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const labelsById = useMemo(() => new Map(labels.map((label) => [label.id, label])), [labels]);
  const selectedLabels = selectedIds.flatMap((labelId) => {
    const label = labelsById.get(labelId);
    return label ? [label] : [];
  });
  const selectedNames = selectedLabels.map(({ name }) => name);
  const triggerLabel = `Labels for ${taskTitle}: ${
    selectedNames.length > 0 ? selectedNames.join(", ") : "No labels"
  }`;
  const unavailable = loading || readOnly || offline;

  async function toggleLabel(label: TaskLabelOption, selected: boolean) {
    setActionPending(true);
    setActionError(null);
    try {
      await onToggle(label, selected);
    } catch {
      setActionError("Labels could not be changed. Try again.");
      throw new Error("Label assignment failed");
    } finally {
      setActionPending(false);
    }
  }

  async function createLabel(name: string, colorToken: TaskLabelColorToken) {
    if (!onCreate) return;
    setActionPending(true);
    setActionError(null);
    try {
      await onCreate(name, colorToken);
    } catch {
      setActionError("The label could not be created and applied. Try again.");
      throw new Error("Label creation failed");
    } finally {
      setActionPending(false);
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (actionPending) return;
        setOpen(nextOpen);
        if (!nextOpen) setActionError(null);
      }}
    >
      {trigger === "field" ? (
        <PopoverTrigger
          disabled={unavailable}
          aria-label={triggerLabel}
          data-task-label-trigger
          className={cn(
            buttonVariants({ variant: "outline", size: "default" }),
            "w-full min-w-0 justify-between px-3 font-normal",
            className
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            {loading || selectedLabels.length === 0 ? (
              <TagIcon aria-hidden="true" className="text-muted-foreground" />
            ) : (
              <span className="flex shrink-0 items-center gap-0.5" aria-hidden="true">
                {selectedLabels.slice(0, 2).map((label) => (
                  <LabelColorIcon key={label.id} colorToken={label.colorToken ?? "stone"} />
                ))}
              </span>
            )}
            <span className="truncate">
              {loading
                ? "Loading labels…"
                : selectedNames.length > 0
                  ? selectedNames.join(", ")
                  : "No labels"}
            </span>
          </span>
          <ChevronDownIcon aria-hidden="true" className="text-muted-foreground" />
        </PopoverTrigger>
      ) : (
        <PopoverTrigger
          disabled={unavailable}
          aria-label={triggerLabel}
          data-task-label-trigger
          className={cn(
            buttonVariants({
              variant: "ghost",
              size: selectedLabels.length > 0 ? "sm" : "icon-sm"
            }),
            "min-w-0 gap-1 px-2 text-muted-foreground",
            className
          )}
        >
          {selectedLabels.length === 0 ? (
            <TagIcon aria-hidden="true" />
          ) : (
            <>
              {selectedLabels.slice(0, 2).map((label) => (
                <span key={label.id} className="inline-flex min-w-0 items-center gap-1">
                  <LabelColorIcon colorToken={label.colorToken ?? "stone"} />
                  <span className="max-w-20 truncate text-[0.6875rem]">{label.name}</span>
                </span>
              ))}
              {selectedLabels.length > 2 ? (
                <span className="text-[0.6875rem]">+{selectedLabels.length - 2}</span>
              ) : null}
            </>
          )}
        </PopoverTrigger>
      )}
      <PopoverContent
        align="start"
        aria-label={`Labels for ${taskTitle}`}
        className="w-[min(20rem,calc(100vw-2rem))] p-3"
      >
        <TaskLabelPicker
          labels={labels}
          selectedIds={selectedIds}
          loading={loading}
          pending={pending || actionPending}
          readOnly={readOnly}
          offline={offline}
          error={actionError ?? error}
          onToggle={toggleLabel}
          onSuggest={onSuggest}
          onCreate={onCreate ? createLabel : undefined}
          allowCreate={allowCreate}
        />
      </PopoverContent>
    </Popover>
  );
}

export { LabelColorIcon, TaskLabelPicker, TaskLabelPickerPopover };
