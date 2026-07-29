"use client";

import {
  ArrowDownIcon,
  ArrowUpIcon,
  ListChecksIcon,
  PlusIcon,
  Trash2Icon,
  XIcon
} from "lucide-react";
import { type FormEvent, type KeyboardEvent, useId, useRef, useState } from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { Checkbox } from "./checkbox";
import { InlineError } from "./inline-error";
import { Input } from "./input";
import { Textarea } from "./textarea";

export type TaskChecklistItem = {
  id: string;
  title: string;
  completed: boolean;
  version: number;
};

export type TaskChecklistProps = {
  items: readonly TaskChecklistItem[];
  loading?: boolean;
  pending?: boolean;
  readOnly?: boolean;
  offline?: boolean;
  error?: string | null;
  undoLabel?: string | null;
  onAdd: (titles: string[]) => void | Promise<void>;
  onToggle: (item: TaskChecklistItem, completed: boolean) => void | Promise<void>;
  onRename: (item: TaskChecklistItem, title: string) => void | Promise<void>;
  onDelete: (item: TaskChecklistItem) => void | Promise<void>;
  onMove: (item: TaskChecklistItem, targetIndex: number) => void | Promise<void>;
  onUndo?: () => void | Promise<void>;
  className?: string;
};

type ChecklistRowProps = {
  item: TaskChecklistItem;
  index: number;
  itemCount: number;
  disabled: boolean;
  onToggle: TaskChecklistProps["onToggle"];
  onRename: TaskChecklistProps["onRename"];
  onDelete: TaskChecklistProps["onDelete"];
  onMove: TaskChecklistProps["onMove"];
};

function ChecklistRow({
  item,
  index,
  itemCount,
  disabled,
  onToggle,
  onRename,
  onDelete,
  onMove
}: ChecklistRowProps) {
  const [title, setTitle] = useState(item.title);
  const committedTitleRef = useRef(item.title);

  function commitTitle() {
    const nextTitle = title.trim();
    if (!nextTitle) {
      setTitle(committedTitleRef.current);
      return;
    }
    setTitle(nextTitle);
    if (nextTitle === committedTitleRef.current) return;
    void Promise.resolve(onRename(item, nextTitle)).then(
      () => {
        committedTitleRef.current = nextTitle;
      },
      () => undefined
    );
  }

  function handleTitleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      setTitle(committedTitleRef.current);
      event.currentTarget.blur();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.currentTarget.blur();
    }
  }

  return (
    <li className="flex min-h-11 items-center gap-1 rounded-md border border-border bg-background px-1.5 py-1">
      <Checkbox
        checked={item.completed}
        disabled={disabled}
        aria-label={`${item.completed ? "Mark incomplete" : "Complete"}: ${item.title}`}
        onCheckedChange={(checked) => {
          void Promise.resolve(onToggle(item, checked)).catch(() => undefined);
        }}
      />
      <Input
        value={title}
        maxLength={500}
        disabled={disabled}
        aria-label={`Checklist item ${index + 1}`}
        className={cn(
          "h-9 min-w-0 flex-1 border-transparent bg-transparent px-2 shadow-none",
          item.completed && "text-muted-foreground line-through"
        )}
        onChange={(event) => setTitle(event.currentTarget.value)}
        onBlur={commitTitle}
        onKeyDown={handleTitleKeyDown}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        disabled={disabled || index === 0}
        aria-label={`Move ${item.title} up`}
        onClick={() => {
          void Promise.resolve(onMove(item, index - 1)).catch(() => undefined);
        }}
      >
        <ArrowUpIcon />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        disabled={disabled || index === itemCount - 1}
        aria-label={`Move ${item.title} down`}
        onClick={() => {
          void Promise.resolve(onMove(item, index + 1)).catch(() => undefined);
        }}
      >
        <ArrowDownIcon />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        disabled={disabled}
        aria-label={`Delete ${item.title}`}
        onClick={() => {
          void Promise.resolve(onDelete(item)).catch(() => undefined);
        }}
      >
        <Trash2Icon />
      </Button>
    </li>
  );
}

function TaskChecklist({
  items,
  loading = false,
  pending = false,
  readOnly = false,
  offline = false,
  error,
  undoLabel,
  onAdd,
  onToggle,
  onRename,
  onDelete,
  onMove,
  onUndo,
  className
}: TaskChecklistProps) {
  const formId = useId();
  const addTriggerRef = useRef<HTMLButtonElement>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const titles = draft
    .split(/\r?\n/)
    .map((title) => title.trim())
    .filter(Boolean);
  const atLimit = items.length >= 100;
  const disabled = pending || readOnly || offline;
  const progress = items.filter((item) => item.completed).length;

  async function addItems(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || titles.length === 0 || items.length + titles.length > 100) return;
    try {
      await onAdd(titles);
      setDraft("");
      setAdding(false);
      requestAnimationFrame(() => addTriggerRef.current?.focus());
    } catch {
      // Preserve the attempted items while the controlled error surface explains the failure.
    }
  }

  return (
    <section aria-labelledby={`${formId}-heading`} className={cn("space-y-2", className)}>
      <div className="flex min-h-8 items-center justify-between gap-3">
        <div>
          <h3 id={`${formId}-heading`} className="text-sm font-medium">
            Checklist
          </h3>
          <p className="text-xs text-muted-foreground">
            {items.length === 0 ? "No checklist items" : `${progress} of ${items.length} complete`}
          </p>
        </div>
        <Button
          ref={addTriggerRef}
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled || atLimit}
          aria-expanded={adding}
          onClick={() => setAdding(true)}
        >
          <PlusIcon />
          Add item
        </Button>
      </div>

      {loading ? (
        <div
          role="status"
          className="flex min-h-16 items-center gap-2 text-sm text-muted-foreground"
        >
          <ListChecksIcon aria-hidden="true" />
          Loading checklist…
        </div>
      ) : items.length > 0 ? (
        <ul aria-label="Checklist items" className="grid gap-1.5">
          {items.map((item, index) => (
            <ChecklistRow
              key={item.id}
              item={item}
              index={index}
              itemCount={items.length}
              disabled={disabled}
              onToggle={onToggle}
              onRename={onRename}
              onDelete={onDelete}
              onMove={onMove}
            />
          ))}
        </ul>
      ) : null}

      {adding ? (
        <form onSubmit={addItems} className="space-y-2 rounded-md border border-border p-2">
          <label htmlFor={`${formId}-new-items`} className="text-xs font-medium">
            New checklist items
          </label>
          <Textarea
            id={`${formId}-new-items`}
            autoFocus
            value={draft}
            maxLength={10_000}
            disabled={disabled}
            placeholder="One item per line"
            className="min-h-20"
            onChange={(event) => setDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setDraft("");
                setAdding(false);
                requestAnimationFrame(() => addTriggerRef.current?.focus());
              }
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <p className="text-xs text-muted-foreground">
            {titles.length > 1
              ? `${titles.length} items will be added.`
              : "Paste multiple lines to add them together."}
          </p>
          {items.length + titles.length > 100 ? (
            <InlineError>A task can contain at most 100 checklist items.</InlineError>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={pending}
              onClick={() => {
                setDraft("");
                setAdding(false);
                requestAnimationFrame(() => addTriggerRef.current?.focus());
              }}
            >
              <XIcon />
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={disabled || titles.length === 0 || items.length + titles.length > 100}
            >
              Add {titles.length || 1} {(titles.length || 1) === 1 ? "item" : "items"}
            </Button>
          </div>
        </form>
      ) : null}

      {atLimit ? (
        <p className="text-xs text-muted-foreground">
          This checklist has reached its 100-item limit.
        </p>
      ) : null}
      {offline ? (
        <p className="text-xs text-muted-foreground">
          Connect to the internet to change checklist items.
        </p>
      ) : null}
      {undoLabel && onUndo ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-md border border-border px-2 py-1.5 text-xs"
        >
          <span className="min-w-0 truncate">Deleted “{undoLabel}”.</span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={disabled}
            onClick={() => {
              void Promise.resolve(onUndo()).catch(() => undefined);
            }}
          >
            Undo
          </Button>
        </div>
      ) : null}
      {error ? <InlineError>{error}</InlineError> : null}
    </section>
  );
}

export { TaskChecklist };
