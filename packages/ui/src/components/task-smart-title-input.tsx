"use client";

import { ListIcon, TagIcon } from "lucide-react";
import {
  type KeyboardEvent,
  type Ref,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from "react";

import { cn } from "../lib/utils";
import { LabelColorIcon, type TaskLabelOption } from "./task-label-picker";
import { TaskListIcon, type TaskListColorToken, type TaskListIconName } from "./task-list-icon";
import { TaskPriorityIndicator } from "./task-property-controls";
import { Textarea, type TextareaProps } from "./textarea";

export type TaskSmartListOption = {
  id: string;
  name: string;
  icon: TaskListIconName | null;
  colorToken?: TaskListColorToken | null;
  customIconUrl?: string | null;
};

export type TaskSmartDirectiveSelection =
  | { kind: "label"; label: TaskLabelOption }
  | { kind: "list"; list: TaskSmartListOption }
  | { kind: "priority"; priority: "none" | "low" | "medium" | "high"; name: string };

export type TaskSmartTitleInputProps = Omit<TextareaProps, "value" | "onChange"> & {
  ref?: Ref<HTMLTextAreaElement>;
  value: string;
  onValueChange: (value: string) => void;
  onDirectiveApply: (selection: TaskSmartDirectiveSelection, title: string) => void;
  listOptions?: readonly TaskSmartListOption[];
  labelOptions?: readonly TaskLabelOption[];
  selectedListId?: string | null;
  directivesDisabled?: boolean;
  acceptsRichClipboard?: boolean;
};

export type TaskDirectiveToken = {
  start: number;
  end: number;
  trigger: "@" | "#" | "!";
  query: string;
};

type TaskSmartDirectiveOption = {
  key: string;
  kindLabel: string;
  name: string;
  aliases: string[];
  selection: TaskSmartDirectiveSelection;
};

const priorityOptions: TaskSmartDirectiveOption[] = [
  {
    key: "priority-high",
    kindLabel: "Priority",
    name: "High",
    aliases: ["h", "high"],
    selection: { kind: "priority", priority: "high", name: "High" }
  },
  {
    key: "priority-medium",
    kindLabel: "Priority",
    name: "Medium",
    aliases: ["m", "medium"],
    selection: { kind: "priority", priority: "medium", name: "Medium" }
  },
  {
    key: "priority-low",
    kindLabel: "Priority",
    name: "Low",
    aliases: ["l", "low"],
    selection: { kind: "priority", priority: "low", name: "Low" }
  },
  {
    key: "priority-none",
    kindLabel: "Priority",
    name: "No priority",
    aliases: ["n", "none"],
    selection: { kind: "priority", priority: "none", name: "No priority" }
  }
];

export function taskDirectiveTokenAtCaret(value: string, caret: number): TaskDirectiveToken | null {
  const boundedCaret = Math.max(0, Math.min(value.length, caret));
  const prefix = value.slice(0, boundedCaret);
  const match = prefix.match(/(?:^|\s)([@#!])([^\s@#!]*)$/);
  if (!match || (match[1] !== "@" && match[1] !== "#" && match[1] !== "!")) return null;
  const tokenText = `${match[1]}${match[2] ?? ""}`;
  return {
    start: boundedCaret - tokenText.length,
    end: boundedCaret,
    trigger: match[1],
    query: match[2] ?? ""
  };
}

export function removeTaskDirectiveToken(
  value: string,
  token: TaskDirectiveToken
): {
  value: string;
  caret: number;
} {
  const before = value.slice(0, token.start);
  let after = value.slice(token.end);
  if (/\s$/.test(before)) after = after.replace(/^\s+/, "");
  return { value: `${before}${after}`, caret: before.length };
}

function normalizedMatch(value: string, query: string): boolean {
  return value.toLocaleLowerCase("en").includes(query.toLocaleLowerCase("en"));
}

export function TaskSmartTitleInput({
  ref,
  value,
  onValueChange,
  onDirectiveApply,
  listOptions = [],
  labelOptions = [],
  selectedListId = null,
  directivesDisabled = false,
  acceptsRichClipboard = false,
  disabled = false,
  onKeyDown,
  onSelect,
  className,
  ...textareaProps
}: TaskSmartTitleInputProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const listboxId = useId();
  const [caret, setCaret] = useState(value.length);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissedToken, setDismissedToken] = useState<string | null>(null);
  useImperativeHandle(ref, () => textareaRef.current as HTMLTextAreaElement);

  const token = directivesDisabled || disabled ? null : taskDirectiveTokenAtCaret(value, caret);
  const tokenKey = token ? `${token.start}:${token.end}:${token.trigger}:${token.query}` : null;
  const options = useMemo<TaskSmartDirectiveOption[]>(() => {
    if (!token) return [];
    if (token.trigger === "!") {
      return priorityOptions.filter((option) =>
        token.query ? option.aliases.some((alias) => normalizedMatch(alias, token.query)) : true
      );
    }
    if (token.trigger === "#") {
      return listOptions
        .filter((list) => !token.query || normalizedMatch(list.name, token.query))
        .map((list) => ({
          key: `list-${list.id}`,
          kindLabel: "List",
          name: list.name,
          aliases: [list.name],
          selection: { kind: "list", list }
        }));
    }
    return labelOptions
      .filter(
        (label) =>
          !label.archived &&
          (!label.listId || label.listId === selectedListId) &&
          (!token.query || normalizedMatch(label.name, token.query))
      )
      .map((label) => ({
        key: `label-${label.id}`,
        kindLabel: label.listId ? "List label" : "Label",
        name: label.name,
        aliases: [label.name],
        selection: { kind: "label", label }
      }));
  }, [labelOptions, listOptions, selectedListId, token]);
  const visibleOptions = options.slice(0, 8);
  const open = Boolean(token && visibleOptions.length > 0 && dismissedToken !== tokenKey);
  const boundedActiveIndex =
    visibleOptions.length === 0 ? 0 : Math.min(activeIndex, visibleOptions.length - 1);

  function updateCaret(input: HTMLTextAreaElement) {
    setCaret(input.selectionStart ?? input.value.length);
    setActiveIndex(0);
  }

  function applyOption(option: TaskSmartDirectiveOption) {
    if (!token) return;
    const next = removeTaskDirectiveToken(value, token);
    onDirectiveApply(option.selection, next.value);
    setCaret(next.caret);
    setActiveIndex(0);
    setDismissedToken(null);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(next.caret, next.caret);
    });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const direction = event.key === "ArrowDown" ? 1 : -1;
        setActiveIndex(
          (current) => (current + direction + visibleOptions.length) % visibleOptions.length
        );
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        applyOption(visibleOptions[boundedActiveIndex]);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setDismissedToken(tokenKey);
        return;
      }
    }
    onKeyDown?.(event);
  }

  return (
    <div data-slot="task-smart-title-input" className="relative">
      <Textarea
        {...textareaProps}
        ref={textareaRef}
        value={value}
        disabled={disabled}
        contentEditable={acceptsRichClipboard ? true : undefined}
        suppressContentEditableWarning={acceptsRichClipboard}
        aria-autocomplete="list"
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={
          open ? `${listboxId}-${visibleOptions[boundedActiveIndex]?.key}` : undefined
        }
        onChange={(event) => {
          onValueChange(event.currentTarget.value);
          updateCaret(event.currentTarget);
          setDismissedToken(null);
        }}
        onSelect={(event) => {
          updateCaret(event.currentTarget);
          onSelect?.(event);
        }}
        onKeyDown={handleKeyDown}
        className={className}
      />
      {open ? (
        <div
          id={listboxId}
          role="listbox"
          aria-label="Task property suggestions"
          className="absolute inset-x-0 top-[calc(100%+0.25rem)] z-50 max-h-64 overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
        >
          {visibleOptions.map((option, index) => {
            const selected = index === boundedActiveIndex;
            return (
              <button
                key={option.key}
                id={`${listboxId}-${option.key}`}
                type="button"
                role="option"
                aria-selected={selected}
                aria-label={`${option.name}, ${option.kindLabel}`}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => applyOption(option)}
                className={cn(
                  "flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-sm outline-none md:min-h-8",
                  selected ? "bg-accent text-accent-foreground" : "hover:bg-muted"
                )}
              >
                {option.selection.kind === "label" ? (
                  option.selection.label.colorToken ? (
                    <LabelColorIcon
                      colorToken={option.selection.label.colorToken}
                      icon={option.selection.label.icon}
                      customIconUrl={option.selection.label.customIconUrl}
                    />
                  ) : (
                    <TagIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  )
                ) : option.selection.kind === "list" ? (
                  <TaskListIcon
                    icon={option.selection.list.icon}
                    colorToken={option.selection.list.colorToken}
                    customIconUrl={option.selection.list.customIconUrl}
                  />
                ) : option.selection.priority === "none" ? (
                  <ListIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                ) : (
                  <TaskPriorityIndicator priority={option.selection.priority} decorative />
                )}
                <span className="min-w-0 flex-1 truncate">{option.name}</span>{" "}
                <span className="shrink-0 text-xs text-muted-foreground">{option.kindLabel}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
