"use client";

import {
  AlarmClockIcon,
  BookOpenIcon,
  BookmarkIcon,
  BrainIcon,
  BriefcaseIcon,
  BugIcon,
  CalendarDaysIcon,
  CameraIcon,
  ChevronDownIcon,
  Code2Icon,
  CoffeeIcon,
  DumbbellIcon,
  FlagIcon,
  Gamepad2Icon,
  GraduationCapIcon,
  HashIcon,
  HeartIcon,
  HeartPulseIcon,
  HouseIcon,
  LaptopIcon,
  LeafIcon,
  LightbulbIcon,
  MessageCircleIcon,
  MusicIcon,
  PaletteIcon,
  PlaneIcon,
  PlusIcon,
  ShoppingCartIcon,
  SparklesIcon,
  StarIcon,
  TagIcon,
  TagsIcon,
  TargetIcon,
  UsersIcon,
  UtensilsIcon,
  XIcon,
  ZapIcon,
  type LucideIcon
} from "lucide-react";
import { useEffect, type FormEvent, useId, useMemo, useRef, useState } from "react";

import { cn } from "../lib/utils";
import { AiSuggestionButton } from "./ai-suggestion-button";
import { Button, buttonVariants } from "./button";
import { Checkbox } from "./checkbox";
import { InlineError } from "./inline-error";
import { Input } from "./input";
import { Popover, PopoverContent, PopoverDescription, PopoverTrigger } from "./popover";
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

export const TASK_LABEL_ICON_NAMES = [
  "bookmark",
  "flag",
  "star",
  "heart",
  "leaf",
  "briefcase",
  "hash",
  "alarm-clock",
  "zap",
  "target",
  "sparkles",
  "lightbulb",
  "brain",
  "bug",
  "code-2",
  "laptop",
  "book-open",
  "graduation-cap",
  "palette",
  "music",
  "camera",
  "gamepad-2",
  "dumbbell",
  "heart-pulse",
  "utensils",
  "coffee",
  "shopping-cart",
  "home",
  "users",
  "message-circle",
  "plane",
  "calendar-days"
] as const;
export type TaskLabelIconName = (typeof TASK_LABEL_ICON_NAMES)[number];
export const TASK_LABEL_ICON_OPTIONS: ReadonlyArray<{
  value: TaskLabelIconName | null;
  label: string;
}> = [
  { value: null, label: "Tag" },
  { value: "bookmark", label: "Bookmark" },
  { value: "flag", label: "Flag" },
  { value: "star", label: "Star" },
  { value: "heart", label: "Heart" },
  { value: "leaf", label: "Leaf" },
  { value: "briefcase", label: "Work" },
  { value: "hash", label: "Hash" },
  { value: "alarm-clock", label: "Deadline" },
  { value: "zap", label: "Urgent" },
  { value: "target", label: "Goal" },
  { value: "sparkles", label: "Idea" },
  { value: "lightbulb", label: "Insight" },
  { value: "brain", label: "Focus" },
  { value: "bug", label: "Bug" },
  { value: "code-2", label: "Development" },
  { value: "laptop", label: "Computer" },
  { value: "book-open", label: "Learning" },
  { value: "graduation-cap", label: "Study" },
  { value: "palette", label: "Creative" },
  { value: "music", label: "Music" },
  { value: "camera", label: "Photography" },
  { value: "gamepad-2", label: "Games" },
  { value: "dumbbell", label: "Fitness" },
  { value: "heart-pulse", label: "Health" },
  { value: "utensils", label: "Food" },
  { value: "coffee", label: "Coffee" },
  { value: "shopping-cart", label: "Shopping" },
  { value: "home", label: "Home" },
  { value: "users", label: "People" },
  { value: "message-circle", label: "Conversation" },
  { value: "plane", label: "Travel" },
  { value: "calendar-days", label: "Calendar" }
];

const labelIconByName: Record<TaskLabelIconName, LucideIcon> = {
  bookmark: BookmarkIcon,
  flag: FlagIcon,
  star: StarIcon,
  heart: HeartIcon,
  leaf: LeafIcon,
  briefcase: BriefcaseIcon,
  hash: HashIcon,
  "alarm-clock": AlarmClockIcon,
  zap: ZapIcon,
  target: TargetIcon,
  sparkles: SparklesIcon,
  lightbulb: LightbulbIcon,
  brain: BrainIcon,
  bug: BugIcon,
  "code-2": Code2Icon,
  laptop: LaptopIcon,
  "book-open": BookOpenIcon,
  "graduation-cap": GraduationCapIcon,
  palette: PaletteIcon,
  music: MusicIcon,
  camera: CameraIcon,
  "gamepad-2": Gamepad2Icon,
  dumbbell: DumbbellIcon,
  "heart-pulse": HeartPulseIcon,
  utensils: UtensilsIcon,
  coffee: CoffeeIcon,
  "shopping-cart": ShoppingCartIcon,
  home: HouseIcon,
  users: UsersIcon,
  "message-circle": MessageCircleIcon,
  plane: PlaneIcon,
  "calendar-days": CalendarDaysIcon
};

export const TASK_LABEL_COLOR_CLASS_NAMES: Record<TaskLabelColorToken, string> = {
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
  icon = null,
  customIconUrl = null,
  className
}: {
  colorToken: TaskLabelColorToken;
  icon?: TaskLabelIconName | null;
  customIconUrl?: string | null;
  className?: string;
}) {
  // A private uploaded image is recognition only: a failed request falls back to the preset glyph
  // rather than leaving a broken image where the label indicator belongs.
  const [customIconAvailable, setCustomIconAvailable] = useState(Boolean(customIconUrl));
  useEffect(() => setCustomIconAvailable(Boolean(customIconUrl)), [customIconUrl]);
  if (customIconUrl && customIconAvailable) {
    return (
      <img
        src={customIconUrl}
        alt=""
        aria-hidden="true"
        data-label-color={colorToken}
        data-label-indicator="custom"
        className={cn("size-3 shrink-0 rounded-[0.1875rem] object-cover", className)}
        onError={() => setCustomIconAvailable(false)}
      />
    );
  }
  const Icon = icon ? labelIconByName[icon] : TagIcon;
  return (
    <Icon
      aria-hidden="true"
      data-label-color={colorToken}
      data-label-indicator={icon ?? "tag"}
      strokeWidth={2.5}
      className={cn("size-3 shrink-0", TASK_LABEL_COLOR_CLASS_NAMES[colorToken], className)}
    />
  );
}

export type TaskLabelOption = {
  id: string;
  name: string;
  version: number;
  listId?: string | null;
  colorToken?: TaskLabelColorToken;
  icon?: TaskLabelIconName | null;
  customIconUrl?: string | null;
  archived?: boolean;
};

export function taskLabelIdsForList(
  labels: readonly TaskLabelOption[],
  selectedIds: readonly string[],
  listId: string | null
): string[] {
  const labelsById = new Map(labels.map((label) => [label.id, label]));
  return selectedIds.filter((labelId) => {
    const label = labelsById.get(labelId);
    return !label || !label.listId || label.listId === listId;
  });
}

export type TaskLabelPickerProps = {
  labels: readonly TaskLabelOption[];
  selectedIds: readonly string[];
  loading?: boolean;
  pending?: boolean;
  readOnly?: boolean;
  offline?: boolean;
  listLabelsOffline?: boolean;
  error?: string | null;
  onToggle: (label: TaskLabelOption, selected: boolean) => void | Promise<void>;
  onSuggest?: () => Promise<readonly string[]>;
  onCreate?: (
    name: string,
    colorToken: TaskLabelColorToken,
    listId: string | null
  ) => void | Promise<void>;
  list?: { id: string; name: string } | null;
  allowCreate?: boolean;
  className?: string;
};

/** Why a task's List labels cannot change now, while its global labels still can. */
function listLabelsOfflineReason(listName: string): string {
  return `Connect to the internet to change ${listName} labels. Global labels remain available offline.`;
}

function TaskLabelPicker(props: TaskLabelPickerProps) {
  return <TaskLabelPickerContent {...props} />;
}

function TaskLabelPickerContent({
  labels,
  selectedIds,
  loading = false,
  pending = false,
  readOnly = false,
  offline = false,
  listLabelsOffline = false,
  error,
  onToggle,
  onSuggest,
  onCreate,
  list = null,
  allowCreate = true,
  describesPopover = false,
  className
}: TaskLabelPickerProps & {
  /** In `TaskLabelPickerPopover`, the List-labels note is the popover's description. */
  describesPopover?: boolean;
}) {
  const headingId = useId();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [colorToken, setColorToken] = useState<TaskLabelColorToken>("stone");
  const [creationScope, setCreationScope] = useState<"global" | "list">("global");
  const [query, setQuery] = useState("");
  const [suggesting, setSuggesting] = useState(false);
  const [suggestedIds, setSuggestedIds] = useState<readonly string[]>([]);
  const [suggestionMessage, setSuggestionMessage] = useState<string | null>(null);
  const [suggestionError, setSuggestionError] = useState<string | null>(null);
  const suggestionRevision = useRef(0);
  const createButtonRef = useRef<HTMLButtonElement>(null);
  const listLabelsNoteId = useId();
  // After a label is created, focus returns to **Create** and the status names the label.
  const [returnFocusToCreate, setReturnFocusToCreate] = useState(false);
  const [createdMessage, setCreatedMessage] = useState("");
  const disabled = readOnly || offline;
  // While only the List's labels need a connection, a new label can still be global: "Only in
  // {List}" stays in the menu, disabled and described by the same reason as the List's labels.
  const listScopeOffline = Boolean(list) && listLabelsOffline && !offline;
  const listScopeUnavailable = listScopeOffline && creationScope === "list";
  const selected = new Set(selectedIds);
  const labelsById = new Map(labels.map((label) => [label.id, label]));
  const applicableSelectedCount = selectedIds.filter((labelId) => {
    const label = labelsById.get(labelId);
    return !label?.listId || label.listId === list?.id;
  }).length;
  const normalizedQuery = query.trim().toLocaleLowerCase("en");
  const activeLabels = labels.filter(
    (label) => !label.archived && (!label.listId || label.listId === list?.id)
  );
  const globalLabelCount = labels.filter((label) => !label.listId).length;
  const listLabelCount = list ? labels.filter((label) => label.listId === list.id).length : 0;
  const creationLimitReached = list
    ? globalLabelCount >= 500 && listLabelCount >= 500
    : globalLabelCount >= 500;
  const visibleLabels =
    normalizedQuery.length === 0
      ? activeLabels
      : activeLabels.filter((label) =>
          label.name.toLocaleLowerCase("en").includes(normalizedQuery)
        );

  async function createLabel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextName = name.trim();
    if (!nextName || disabled || listScopeUnavailable || !onCreate) return;
    try {
      await onCreate(nextName, colorToken, creationScope === "list" && list ? list.id : null);
      setName("");
      setColorToken("stone");
      setCreationScope("global");
      setCreating(false);
      setCreatedMessage(`Created and applied “${nextName}”.`);
      setReturnFocusToCreate(true);
    } catch {
      // Preserve the attempted name while the controlled error surface explains the failure.
    }
  }

  useEffect(() => {
    if (!returnFocusToCreate || creating) return;
    setReturnFocusToCreate(false);
    createButtonRef.current?.focus();
  }, [creating, returnFocusToCreate]);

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
              : applicableSelectedCount === 0
                ? "No labels"
                : `${applicableSelectedCount} ${applicableSelectedCount === 1 ? "label" : "labels"} applied`}
          </p>
        </div>
        <div className="flex items-center gap-1">
          {onSuggest && activeLabels.length > 0 ? (
            <AiSuggestionButton
              label="Suggest labels"
              loadingLabel="Suggesting labels..."
              loading={suggesting}
              disabled={disabled}
              onClick={() => void suggestLabels()}
            />
          ) : null}
          {allowCreate ? (
            <Button
              ref={createButtonRef}
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled || pending || creationLimitReached}
              aria-expanded={creating}
              onClick={() => {
                setCreatedMessage("");
                setCreating(true);
              }}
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
        <div className="grid gap-2">
          {(
            [
              {
                key: "global",
                name: "Global labels",
                labels: visibleLabels.filter((label) => !label.listId)
              },
              ...(list
                ? [
                    {
                      key: "list",
                      name: `${list.name} labels`,
                      labels: visibleLabels.filter((label) => label.listId === list.id)
                    }
                  ]
                : [])
            ] as const
          ).map((group) =>
            group.labels.length > 0 ? (
              <fieldset key={group.key} disabled={disabled} className="grid gap-1">
                <legend
                  className={list ? "px-1.5 text-xs font-medium text-muted-foreground" : "sr-only"}
                >
                  {list ? group.name : "Apply labels"}
                </legend>
                {group.labels.map((label) => (
                  <label
                    key={label.id}
                    className={cn(
                      "flex min-h-11 items-center gap-2 rounded-md px-1.5 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring md:min-h-8",
                      listLabelsOffline && label.listId
                        ? "cursor-not-allowed opacity-60"
                        : "cursor-pointer hover:bg-muted"
                    )}
                  >
                    <Checkbox
                      checked={selected.has(label.id)}
                      disabled={listLabelsOffline && Boolean(label.listId)}
                      onCheckedChange={(checked) => {
                        if (listLabelsOffline && label.listId) return;
                        suggestionRevision.current += 1;
                        setSuggestedIds((current) => current.filter((id) => id !== label.id));
                        setSuggestionMessage(null);
                        void Promise.resolve(onToggle(label, checked)).catch(() => undefined);
                      }}
                    />
                    <LabelColorIcon
                      colorToken={label.colorToken ?? "stone"}
                      icon={label.icon}
                      customIconUrl={label.customIconUrl}
                    />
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
            ) : null
          )}
        </div>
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
                disabled={disabled || pending}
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
                disabled={disabled || pending}
                onChange={(event) => setName(event.currentTarget.value)}
              />
            </label>
          </div>
          {list ? (
            <label className="grid gap-1 text-xs font-medium">
              Label scope
              <Select
                value={creationScope}
                disabled={disabled || pending}
                onValueChange={(value) => {
                  if (value === "global" || value === "list") setCreationScope(value);
                }}
              >
                <SelectTrigger
                  className="w-full"
                  aria-label="Label scope"
                  aria-describedby={listScopeOffline ? listLabelsNoteId : undefined}
                >
                  <SelectValue>
                    {creationScope === "list" ? `Only in ${list.name}` : "Available everywhere"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="start">
                  <SelectItem value="global">Available everywhere</SelectItem>
                  <SelectItem
                    value="list"
                    disabled={listScopeOffline}
                    aria-describedby={listScopeOffline ? listLabelsNoteId : undefined}
                  >
                    Only in {list.name}
                  </SelectItem>
                </SelectContent>
              </Select>
            </label>
          ) : null}
          <div className="flex items-center justify-end gap-2">
            <Button
              type="submit"
              size="sm"
              // Focus stays on it while the label saves and after a refusal, which the error
              // below announces.
              focusableWhenDisabled
              disabled={disabled || pending || !name.trim() || listScopeUnavailable}
              aria-describedby={listScopeUnavailable ? listLabelsNoteId : undefined}
            >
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
                setCreationScope("global");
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
      {!offline && list && listLabelsOffline ? (
        describesPopover ? (
          // The popover's description, so opening it announces why the List's labels are disabled.
          <PopoverDescription id={listLabelsNoteId}>
            {listLabelsOfflineReason(list.name)}
          </PopoverDescription>
        ) : (
          <p id={listLabelsNoteId} className="text-xs text-muted-foreground">
            {listLabelsOfflineReason(list.name)}
          </p>
        )
      ) : null}
      {allowCreate ? (
        <p role="status" className="sr-only">
          {createdMessage}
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
  listLabelsOffline = false,
  error,
  onToggle,
  onSuggest,
  onCreate,
  list = null,
  allowCreate = false,
  trigger = "compact",
  className
}: TaskLabelPickerPopoverProps) {
  const [open, setOpen] = useState(false);
  const [creationPending, setCreationPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  // A failed create shows the caller's `error`, such as why a name is refused, else a general one.
  const [createFailed, setCreateFailed] = useState(false);
  const labelsById = useMemo(() => new Map(labels.map((label) => [label.id, label])), [labels]);
  const selectedLabels = selectedIds.flatMap((labelId) => {
    const label = labelsById.get(labelId);
    return label && (!label.listId || label.listId === list?.id) ? [label] : [];
  });
  const selectedNames = selectedLabels.map(({ name }) => name);
  const triggerLabel = `Labels for ${taskTitle}: ${
    selectedNames.length > 0 ? selectedNames.join(", ") : "No labels"
  }`;
  const unavailable = loading || readOnly || offline;
  // Only the List's labels need a connection: the trigger stays available for the global labels,
  // and is described by the reason, as the popover is once it opens.
  const listLabelsReasonId = useId();
  const listLabelsReason =
    !unavailable && list && listLabelsOffline ? listLabelsOfflineReason(list.name) : null;

  async function toggleLabel(label: TaskLabelOption, selected: boolean) {
    setActionError(null);
    setCreateFailed(false);
    try {
      await onToggle(label, selected);
    } catch {
      setActionError("Labels could not be changed. Try again.");
      throw new Error("Label assignment failed");
    }
  }

  async function createLabel(name: string, colorToken: TaskLabelColorToken, listId: string | null) {
    if (!onCreate) return;
    setCreationPending(true);
    setActionError(null);
    setCreateFailed(false);
    try {
      await onCreate(name, colorToken, listId);
    } catch {
      setCreateFailed(true);
      throw new Error("Label creation failed");
    } finally {
      setCreationPending(false);
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (creationPending) return;
        setOpen(nextOpen);
        if (!nextOpen) {
          setActionError(null);
          setCreateFailed(false);
        }
      }}
    >
      {trigger === "field" ? (
        <PopoverTrigger
          disabled={unavailable}
          aria-label={triggerLabel}
          aria-describedby={listLabelsReason ? listLabelsReasonId : undefined}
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
                  <LabelColorIcon
                    key={label.id}
                    colorToken={label.colorToken ?? "stone"}
                    icon={label.icon}
                    customIconUrl={label.customIconUrl}
                  />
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
          aria-describedby={listLabelsReason ? listLabelsReasonId : undefined}
          data-task-label-trigger
          className={cn(
            buttonVariants({
              variant: "ghost",
              size: selectedLabels.length > 0 ? "sm" : "icon-sm"
            }),
            "uredan-task-card-expandable-action min-w-0 gap-1 px-2 text-muted-foreground",
            className
          )}
        >
          {selectedLabels.length === 0 ? (
            <>
              <TagIcon aria-hidden="true" />
              <span className="uredan-task-card-action-text hidden text-[0.6875rem]">
                No labels
              </span>
            </>
          ) : (
            <>
              {selectedLabels.slice(0, 2).map((label) => (
                <span key={label.id} className="inline-flex min-w-0 items-center gap-1">
                  <LabelColorIcon
                    colorToken={label.colorToken ?? "stone"}
                    icon={label.icon}
                    customIconUrl={label.customIconUrl}
                  />
                  <span className="uredan-task-card-action-text max-w-20 truncate text-[0.6875rem]">
                    {label.name}
                  </span>
                </span>
              ))}
              {selectedLabels.length > 2 ? (
                <span className="uredan-task-card-action-text text-[0.6875rem]">
                  +{selectedLabels.length - 2}
                </span>
              ) : null}
            </>
          )}
        </PopoverTrigger>
      )}
      {listLabelsReason ? (
        <span id={listLabelsReasonId} className="sr-only">
          {listLabelsReason}
        </span>
      ) : null}
      <PopoverContent
        align="start"
        aria-label={`Labels for ${taskTitle}`}
        className="w-[min(20rem,calc(100vw-2rem))] p-3"
      >
        <TaskLabelPickerContent
          describesPopover
          labels={labels}
          selectedIds={selectedIds}
          loading={loading}
          pending={pending || creationPending}
          readOnly={readOnly}
          offline={offline}
          listLabelsOffline={listLabelsOffline}
          error={
            actionError ??
            (createFailed
              ? (error ?? "The label could not be created and applied. Try again.")
              : error)
          }
          onToggle={toggleLabel}
          onSuggest={onSuggest}
          onCreate={onCreate ? createLabel : undefined}
          list={list}
          allowCreate={allowCreate}
        />
      </PopoverContent>
    </Popover>
  );
}

export { LabelColorIcon, TaskLabelPicker, TaskLabelPickerPopover };
