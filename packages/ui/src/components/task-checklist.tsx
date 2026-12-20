"use client";

import {
  ArrowDownIcon,
  ArrowUpIcon,
  CopyIcon,
  EllipsisIcon,
  GripVerticalIcon,
  ListChecksIcon,
  PanelRightOpenIcon,
  PlusIcon,
  Trash2Icon
} from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState
} from "react";
import {
  DragDropProvider,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent
} from "@dnd-kit/react";
import { useSortable } from "@dnd-kit/react/sortable";
import { KeyboardSensor, PointerActivationConstraints, PointerSensor } from "@dnd-kit/dom";
import { SortableKeyboardPlugin } from "@dnd-kit/dom/sortable";

import { cn } from "../lib/utils";
import { Button, buttonVariants } from "./button";
import { Checkbox } from "./checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "./dropdown-menu";
import { InlineError } from "./inline-error";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { taskCardSurfaceClassName } from "./task-card";
import { Textarea } from "./textarea";

export type TaskChecklistItem = {
  id: string;
  taskId?: string | null;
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
  /**
   * While offline, whether adding, reordering, deleting, and restoring linked task items save on
   * this device and sync later. Items created before task cards, their Upgrade, and Convert still
   * need a connection. Such an item never moves on its own, but a linked item may move past it.
   * Without it, every structural change needs a connection.
   */
  savesOffline?: boolean;
  error?: string | null;
  undoLabel?: string | null;
  /**
   * Whether the pending Undo restores through the online route, as for an item deleted before
   * the checklist saved on this device, so it needs a connection even with `savesOffline`.
   */
  undoNeedsConnection?: boolean;
  onAdd: (titles: string[]) => void | Promise<void>;
  onToggle: (item: TaskChecklistItem, completed: boolean) => void | Promise<void>;
  onRename: (item: TaskChecklistItem, title: string) => void | Promise<void>;
  onDelete: (item: TaskChecklistItem) => void | Promise<void>;
  onMove: (item: TaskChecklistItem, targetIndex: number) => void | Promise<void>;
  onOpenTask?: (item: TaskChecklistItem) => void | Promise<void>;
  onConvert?: (item: TaskChecklistItem) => void | Promise<void>;
  onUpgradeLegacy?: (items: readonly TaskChecklistItem[]) => void | Promise<void>;
  onCopy?: (items: readonly TaskChecklistItem[]) => void | Promise<void>;
  /**
   * Restores the deleted item. Resolve once it is back in `items`: the checklist then announces
   * the restore and focuses the item's row. A rejection keeps Undo, whose reason `error` shows,
   * and returns focus there.
   */
  onUndo?: () => void | Promise<void>;
  renderItem?: (
    item: TaskChecklistItem,
    controls: Readonly<{
      disabled: boolean;
      reorderControl: ReactNode;
      actionsControl: ReactNode;
    }>
  ) => ReactNode;
  className?: string;
};

export type TaskChecklistPopoverProps = {
  taskTitle: string;
  completed: number;
  total: number;
  disabled?: boolean;
  children: ReactNode;
  className?: string;
};

/** A row's first control a keyboard user can reach, which Delete and Undo focus. */
const ROW_CONTROL_SELECTOR = "button:not([disabled]), textarea:not([disabled])";

type UndoOutcome = {
  /** The item IDs shown when Undo was chosen; the restored item is one not among them. */
  before: ReadonlySet<string>;
  title: string;
  restored: boolean;
};

function checklistRow(section: HTMLElement | null, itemId: string) {
  return [...(section?.querySelectorAll<HTMLElement>("[data-checklist-item-id]") ?? [])].find(
    (row) => row.dataset.checklistItemId === itemId
  );
}

type ChecklistRowProps = {
  item: TaskChecklistItem;
  index: number;
  itemCount: number;
  disabled: boolean;
  structureDisabled: boolean;
  /** Whether another item may be dropped at this row; a row that cannot move may still be. */
  dropDisabled: boolean;
  onToggle: TaskChecklistProps["onToggle"];
  onRename: TaskChecklistProps["onRename"];
  onDelete: TaskChecklistProps["onDelete"];
  onMove: TaskChecklistProps["onMove"];
  onOpenTask?: TaskChecklistProps["onOpenTask"];
  onConvert?: TaskChecklistProps["onConvert"];
  renderItem?: TaskChecklistProps["renderItem"];
  instructionsId: string;
  onActionComplete: (message: string, removedIndex?: number) => void;
};

function ChecklistRow({
  item,
  index,
  itemCount,
  disabled,
  structureDisabled,
  dropDisabled,
  onToggle,
  onRename,
  onDelete,
  onMove,
  onOpenTask,
  onConvert,
  renderItem,
  instructionsId,
  onActionComplete
}: ChecklistRowProps) {
  const [title, setTitle] = useState(item.title);
  const committedTitleRef = useRef(item.title);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const { ref, handleRef, isDragging, isDropping } = useSortable({
    id: item.id,
    index,
    group: "task-checklist",
    type: "task-checklist-item",
    accept: "task-checklist-item",
    plugins: [SortableKeyboardPlugin],
    disabled: { draggable: structureDisabled, droppable: dropDisabled }
  });

  useEffect(() => {
    setTitle(item.title);
    committedTitleRef.current = item.title;
  }, [item.title]);

  useLayoutEffect(() => {
    const input = titleRef.current;
    if (!input) return;
    const resize = () => {
      input.style.height = "auto";
      input.style.height = `${title.length === 0 ? 44 : Math.max(44, input.scrollHeight)}px`;
    };
    resize();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(resize);
    observer.observe(input);
    return () => observer.disconnect();
  }, [title]);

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

  function handleTitleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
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

  const reorderControl = (
    <Button
      ref={handleRef}
      type="button"
      variant="ghost"
      size="icon-sm"
      disabled={structureDisabled || itemCount < 2}
      aria-label={`Reorder ${item.title}`}
      aria-describedby={instructionsId}
      className="shrink-0 cursor-grab touch-none active:cursor-grabbing"
    >
      <GripVerticalIcon aria-hidden="true" />
    </Button>
  );
  const actionsControl = (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled && structureDisabled}
        title={`More actions for ${item.title}`}
        className="inline-flex size-8 min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 sm:min-h-8 sm:min-w-8"
      >
        <EllipsisIcon aria-hidden="true" />
        <span className="sr-only">More actions for {item.title}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {item.taskId && onOpenTask ? (
          <DropdownMenuItem
            onClick={() => {
              void Promise.resolve(onOpenTask(item))
                .then(() => onActionComplete(`Opened task details for ${item.title}.`))
                .catch(() => undefined);
            }}
          >
            <PanelRightOpenIcon aria-hidden="true" />
            Open task details
          </DropdownMenuItem>
        ) : onConvert ? (
          <DropdownMenuItem
            disabled={structureDisabled}
            onClick={() => {
              void Promise.resolve(onConvert(item))
                .then(() => onActionComplete(`Converted ${item.title} to a task.`, index))
                .catch(() => undefined);
            }}
          >
            <ListChecksIcon aria-hidden="true" />
            Convert to task
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={structureDisabled || index === 0}
          onClick={() => {
            void Promise.resolve(onMove(item, index - 1))
              .then(() => onActionComplete(`Moved ${item.title} up.`))
              .catch(() => undefined);
          }}
        >
          <ArrowUpIcon aria-hidden="true" />
          Move up
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={structureDisabled || index === itemCount - 1}
          onClick={() => {
            void Promise.resolve(onMove(item, index + 1))
              .then(() => onActionComplete(`Moved ${item.title} down.`))
              .catch(() => undefined);
          }}
        >
          <ArrowDownIcon aria-hidden="true" />
          Move down
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          disabled={structureDisabled}
          onClick={() => {
            void Promise.resolve(onDelete(item))
              .then(() => onActionComplete(`Deleted ${item.title}.`, index))
              .catch(() => undefined);
          }}
        >
          <Trash2Icon aria-hidden="true" />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const renderedItem = renderItem?.(item, {
    disabled,
    reorderControl,
    actionsControl
  });

  return (
    <li
      ref={ref}
      data-checklist-item-id={item.id}
      data-task-id={item.taskId ?? undefined}
      data-checklist-task-card={renderedItem ? true : undefined}
      data-dragging={isDragging || undefined}
      data-dropping={isDropping || undefined}
      className={cn(
        "min-w-0 transition-opacity motion-reduce:transition-none",
        renderedItem
          ? "rounded-lg"
          : "flex min-h-11 items-start gap-1 rounded-md border border-border bg-background px-1.5 py-1",
        (isDragging || isDropping) && "opacity-70"
      )}
    >
      {renderedItem ?? (
        <>
          <span className="mt-0.5 shrink-0">{reorderControl}</span>
          <Checkbox
            checked={item.completed}
            disabled={disabled}
            aria-label={`${item.completed ? "Mark incomplete" : "Complete"}: ${item.title}`}
            onCheckedChange={(checked) => {
              void Promise.resolve(onToggle(item, checked)).catch(() => undefined);
            }}
          />
          <Textarea
            ref={titleRef}
            rows={1}
            value={title}
            maxLength={500}
            disabled={disabled}
            aria-label={`Checklist item ${index + 1}`}
            className={cn(
              "min-h-11 min-w-0 flex-1 resize-none overflow-hidden whitespace-pre-wrap break-words border-transparent bg-transparent px-2 py-2.5 shadow-none",
              item.completed && "text-muted-foreground line-through"
            )}
            onChange={(event) => setTitle(event.currentTarget.value)}
            onBlur={commitTitle}
            onKeyDown={handleTitleKeyDown}
          />
          <span className="mt-0.5 shrink-0">{actionsControl}</span>
        </>
      )}
    </li>
  );
}

function TaskChecklist({
  items,
  loading = false,
  pending = false,
  readOnly = false,
  offline = false,
  savesOffline = false,
  error,
  undoLabel,
  undoNeedsConnection = false,
  onAdd,
  onToggle,
  onRename,
  onDelete,
  onMove,
  onOpenTask,
  onConvert,
  onUpgradeLegacy,
  onCopy,
  onUndo,
  renderItem,
  className
}: TaskChecklistProps) {
  const formId = useId();
  const instructionsId = useId();
  const undoReasonId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const addInputRef = useRef<HTMLTextAreaElement>(null);
  const undoButtonRef = useRef<HTMLButtonElement>(null);
  /** The restored item whose row keeps focus while its content re-renders. */
  const heldRowIdRef = useRef<string | null>(null);
  const focusAfterUpgradeRef = useRef(false);
  const [draft, setDraft] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [dragAnnouncement, setDragAnnouncement] = useState("");
  const [undoOutcome, setUndoOutcome] = useState<UndoOutcome | null>(null);
  const titles = draft
    .split(/\r?\n/)
    .map((title) => title.trim())
    .filter(Boolean);
  const atLimit = items.length >= 100;
  const structureDisabled = pending || readOnly || (offline && !savesOffline);
  /** Upgrade, Convert, and items created before task cards always need a connection. */
  const connectionDisabled = pending || readOnly || offline;
  const disabled = pending || readOnly;
  const progress = items.filter((item) => item.completed).length;
  const legacyItems = items.filter((item) => !item.taskId);

  useLayoutEffect(() => {
    const input = addInputRef.current;
    if (!input) return;
    input.style.height = "auto";
    const nextHeight = draft.length === 0 ? 44 : Math.min(input.scrollHeight, 160);
    input.style.height = `${nextHeight}px`;
    input.style.overflowY = input.scrollHeight > 160 ? "auto" : "hidden";
  }, [draft]);

  useEffect(() => {
    if (!focusAfterUpgradeRef.current || legacyItems.length > 0) return;
    focusAfterUpgradeRef.current = false;
    sectionRef.current
      ?.querySelector<HTMLElement>("[data-checklist-task-card] [data-task-card-details]")
      ?.focus();
  }, [legacyItems.length]);

  // The hold ends once focus moves out of the row, or on any pointer press.
  useEffect(() => {
    function release(event: Event) {
      const itemId = heldRowIdRef.current;
      if (!itemId) return;
      const target = event.target;
      if (
        event.type === "pointerdown" ||
        !(target instanceof Node) ||
        !checklistRow(sectionRef.current, itemId)?.contains(target)
      ) {
        heldRowIdRef.current = null;
      }
    }
    document.addEventListener("focusin", release);
    document.addEventListener("pointerdown", release, true);
    return () => {
      document.removeEventListener("focusin", release);
      document.removeEventListener("pointerdown", release, true);
    };
  }, []);

  // A restored task card can render while its details load and be replaced once they arrive,
  // which removes the focused control, so focus returns to the row's first control.
  useEffect(() => {
    const itemId = heldRowIdRef.current;
    if (!itemId) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const row = checklistRow(sectionRef.current, itemId);
    if (!row) {
      heldRowIdRef.current = null;
      return;
    }
    row.querySelector<HTMLElement>(ROW_CONTROL_SELECTOR)?.focus();
  });

  // After Undo, once the change settles: a pending checklist disables its controls, and the
  // details panel disables Undo itself while it saves, which drops focus to the page.
  useEffect(() => {
    if (!undoOutcome || pending) return;
    setUndoOutcome(null);
    const active = document.activeElement;
    const focusLost = !active || active === document.body;
    const added = undoOutcome.restored ? items.filter(({ id }) => !undoOutcome.before.has(id)) : [];
    const restoredItem = added.find(({ title }) => title === undoOutcome.title) ?? added[0];
    if (restoredItem) {
      setAnnouncement(`Restored “${restoredItem.title}”.`);
      // Only focus that was lost or is still on Undo moves; focus the user took to another
      // control while Undo saved, in the checklist or outside it, stays there.
      if (!focusLost && active !== undoButtonRef.current) return;
      const target = checklistRow(sectionRef.current, restoredItem.id)?.querySelector<HTMLElement>(
        ROW_CONTROL_SELECTOR
      );
      if (!target) {
        addInputRef.current?.focus();
        return;
      }
      heldRowIdRef.current = restoredItem.id;
      target.focus();
      return;
    }
    // A failed Undo keeps its row and the error; focus returns to Undo to try again.
    if (!focusLost) return;
    const undoButton = undoButtonRef.current;
    (undoButton && !undoButton.disabled ? undoButton : addInputRef.current)?.focus();
  }, [undoOutcome, items, pending]);

  function actionComplete(message: string, removedIndex?: number) {
    if (removedIndex !== undefined) {
      requestAnimationFrame(() => {
        const rows = sectionRef.current?.querySelectorAll<HTMLElement>("[data-checklist-item-id]");
        const row = rows?.[Math.min(removedIndex, Math.max(0, (rows?.length ?? 1) - 1))];
        const target = row?.querySelector<HTMLElement>(ROW_CONTROL_SELECTOR);
        (target ?? addInputRef.current)?.focus();
      });
    }
    setAnnouncement(message);
  }

  function undoDelete() {
    if (!onUndo) return;
    const before = new Set(items.map(({ id }) => id));
    const title = undoLabel ?? "";
    void Promise.resolve(onUndo()).then(
      () => setUndoOutcome({ before, title, restored: true }),
      () => setUndoOutcome({ before, title, restored: false })
    );
  }

  function handleDragStart(event: DragStartEvent) {
    const item = items.find(({ id }) => id === String(event.operation.source?.id));
    if (item) setDragAnnouncement(`Picked up ${item.title}.`);
  }

  function handleDragOver(event: DragOverEvent) {
    const sourceId = String(event.operation.source?.id ?? "");
    const targetId = String(event.operation.target?.id ?? "");
    const item = items.find(({ id }) => id === sourceId);
    const targetIndex = items.findIndex(({ id }) => id === targetId);
    if (item && targetIndex >= 0) {
      setDragAnnouncement(`${item.title}, position ${targetIndex + 1} of ${items.length}.`);
    }
  }

  function handleDragEnd(event: DragEndEvent) {
    if (event.canceled) {
      setDragAnnouncement("Checklist move cancelled.");
      return;
    }
    const sourceId = String(event.operation.source?.id ?? "");
    const targetId = String(event.operation.target?.id ?? "");
    const item = items.find(({ id }) => id === sourceId);
    const targetIndex = items.findIndex(({ id }) => id === targetId);
    if (!item || targetIndex < 0) {
      setDragAnnouncement("");
      return;
    }
    const sourceIndex = items.findIndex(({ id }) => id === sourceId);
    if (sourceIndex === targetIndex) {
      setDragAnnouncement(`${item.title} stayed at position ${sourceIndex + 1}.`);
      return;
    }
    void Promise.resolve(onMove(item, targetIndex))
      .then(() => {
        setDragAnnouncement(`${item.title} moved to position ${targetIndex + 1}.`);
      })
      .catch(() => {
        setDragAnnouncement(`Could not move ${item.title}.`);
      });
  }

  function copyChecklist() {
    if (!onCopy || items.length === 0) return;
    void Promise.resolve(onCopy(items))
      .then(() => setAnnouncement(`Copied ${items.length} checklist items.`))
      .catch(() => setAnnouncement("The checklist could not be copied. Nothing was copied."));
  }

  function upgradeLegacyItems() {
    if (!onUpgradeLegacy || disabled || legacyItems.length === 0) return;
    focusAfterUpgradeRef.current = true;
    void Promise.resolve(onUpgradeLegacy(legacyItems))
      .then(() => {
        setAnnouncement(
          `Upgraded ${legacyItems.length} ${legacyItems.length === 1 ? "item" : "items"} to task cards.`
        );
      })
      .catch(() => {
        focusAfterUpgradeRef.current = false;
        setAnnouncement("The checklist items could not be upgraded. Nothing changed.");
      });
  }

  async function addItems(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || titles.length === 0 || items.length + titles.length > 100) return;
    const form = event.currentTarget;
    let focusMovedOutside = false;
    function markOutsideInteraction(interaction: Event) {
      const target = interaction.target;
      if (target instanceof Node && target !== document.body && !form.contains(target)) {
        focusMovedOutside = true;
      }
    }
    document.addEventListener("focusin", markOutsideInteraction);
    document.addEventListener("pointerdown", markOutsideInteraction, true);
    try {
      await onAdd(titles);
      setDraft("");
      requestAnimationFrame(() => {
        const activeElement = document.activeElement;
        if (
          !focusMovedOutside &&
          (activeElement === document.body || form.contains(activeElement))
        ) {
          addInputRef.current?.focus();
        }
      });
    } catch {
      // Preserve the attempted items while the controlled error surface explains the failure.
    } finally {
      document.removeEventListener("focusin", markOutsideInteraction);
      document.removeEventListener("pointerdown", markOutsideInteraction, true);
    }
  }

  return (
    <section
      ref={sectionRef}
      data-task-checklist
      aria-labelledby={`${formId}-heading`}
      className={cn("space-y-2", className)}
    >
      <div className="flex min-h-8 items-center justify-between gap-3">
        <div>
          <h3 id={`${formId}-heading`} className="text-sm font-medium">
            Checklist
          </h3>
          <p className="text-xs text-muted-foreground">
            {items.length === 0 ? "No checklist items" : `${progress} of ${items.length} complete`}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!onCopy || items.length === 0}
            onClick={copyChecklist}
          >
            <CopyIcon aria-hidden="true" />
            Copy
          </Button>
        </div>
      </div>

      <form
        onSubmit={addItems}
        className={cn(
          taskCardSurfaceClassName,
          "flex-row items-center px-2 focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background"
        )}
      >
        <label htmlFor={`${formId}-new-items`} className="sr-only">
          Add a task to checklist
        </label>
        <Textarea
          ref={addInputRef}
          id={`${formId}-new-items`}
          rows={1}
          value={draft}
          maxLength={10_000}
          disabled={structureDisabled || atLimit}
          placeholder="Add a task"
          aria-keyshortcuts="Enter Shift+Enter Escape"
          className="min-h-11 min-w-0 flex-1 resize-none border-0 bg-transparent px-1 py-3 text-[0.9375rem] font-semibold leading-5 shadow-none focus-visible:border-transparent focus-visible:bg-transparent focus-visible:ring-0"
          onChange={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              setDraft("");
              return;
            }
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
        {draft.trim() ? (
          <Button
            type="submit"
            size="icon-sm"
            variant="ghost"
            disabled={structureDisabled || items.length + titles.length > 100}
            aria-label={`Add ${titles.length || 1} checklist ${
              (titles.length || 1) === 1 ? "task" : "tasks"
            }`}
            title="Add checklist task"
            className="shrink-0"
          >
            <PlusIcon aria-hidden="true" />
          </Button>
        ) : null}
      </form>

      {!loading && legacyItems.length > 0 && onUpgradeLegacy ? (
        <div
          data-checklist-legacy-upgrade
          className="flex flex-col gap-2 rounded-md border border-border bg-muted/50 p-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="text-xs leading-5 text-muted-foreground">
            {legacyItems.length === 1 ? "This item was" : "These items were"} created before task
            cards. Upgrade {legacyItems.length === 1 ? "it" : "them"} to add planning, priority,
            labels, and reminders.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={connectionDisabled}
            className="shrink-0"
            onClick={upgradeLegacyItems}
          >
            <ListChecksIcon aria-hidden="true" />
            Upgrade {legacyItems.length} {legacyItems.length === 1 ? "item" : "items"}
          </Button>
        </div>
      ) : null}

      {loading ? (
        <div
          role="status"
          className="flex min-h-16 items-center gap-2 text-sm text-muted-foreground"
        >
          <ListChecksIcon aria-hidden="true" />
          Loading checklist…
        </div>
      ) : items.length > 0 ? (
        <DragDropProvider
          sensors={(defaults) => [
            ...defaults.filter((sensor) => sensor !== PointerSensor),
            PointerSensor.configure({
              activationConstraints(event) {
                return event.pointerType === "touch"
                  ? [new PointerActivationConstraints.Delay({ value: 250, tolerance: 5 })]
                  : [new PointerActivationConstraints.Distance({ value: 5 })];
              }
            }),
            ...(defaults.includes(KeyboardSensor) ? [] : [KeyboardSensor])
          ]}
          onDragStart={handleDragStart}
          onDragOver={handleDragOver}
          onDragEnd={handleDragEnd}
        >
          <ul aria-label="Checklist items" className="grid gap-1.5">
            {items.map((item, index) => (
              <ChecklistRow
                key={item.id}
                item={item}
                index={index}
                itemCount={items.length}
                disabled={disabled || (offline && !item.taskId)}
                structureDisabled={item.taskId ? structureDisabled : connectionDisabled}
                dropDisabled={structureDisabled}
                instructionsId={instructionsId}
                onToggle={onToggle}
                onRename={onRename}
                onDelete={onDelete}
                onMove={onMove}
                onOpenTask={onOpenTask}
                onConvert={onConvert}
                renderItem={renderItem}
                onActionComplete={actionComplete}
              />
            ))}
          </ul>
        </DragDropProvider>
      ) : null}

      {items.length + titles.length > 100 ? (
        <InlineError>A task can contain at most 100 checklist items.</InlineError>
      ) : null}

      {atLimit ? (
        <p className="text-xs text-muted-foreground">
          This checklist has reached its 100-item limit.
        </p>
      ) : null}
      {offline && !savesOffline ? (
        <p className="text-xs text-muted-foreground">
          Connect to the internet to change checklist items.
        </p>
      ) : offline && legacyItems.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          Connect to the internet to change items created before task cards.
        </p>
      ) : null}
      {undoLabel && onUndo ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-md border border-border px-2 py-1.5 text-xs"
        >
          <span className="flex min-w-0 flex-col">
            <span className="truncate">Deleted “{undoLabel}”.</span>
            {/* Without savesOffline, the section message above already gives the reason. */}
            {offline && savesOffline && undoNeedsConnection ? (
              <span id={undoReasonId} className="text-muted-foreground">
                Connect to the internet to undo.
              </span>
            ) : null}
          </span>
          <Button
            ref={undoButtonRef}
            type="button"
            variant="ghost"
            size="xs"
            disabled={undoNeedsConnection ? connectionDisabled : structureDisabled}
            aria-describedby={
              offline && savesOffline && undoNeedsConnection ? undoReasonId : undefined
            }
            onClick={undoDelete}
          >
            Undo
          </Button>
        </div>
      ) : null}
      {error ? <InlineError>{error}</InlineError> : null}
      <p id={instructionsId} className="sr-only">
        To reorder with the keyboard, focus a reorder control and press Space or Enter. Use the
        arrow keys to choose a position, then press Space or Enter to drop. Press Escape to cancel.
      </p>
      <p className="sr-only" role="status" aria-live="assertive" aria-atomic="true">
        {dragAnnouncement}
      </p>
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>
    </section>
  );
}

function TaskChecklistPopover({
  taskTitle,
  completed,
  total,
  disabled = false,
  children,
  className
}: TaskChecklistPopoverProps) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        disabled={disabled}
        aria-label={`Checklist for ${taskTitle}: ${completed} of ${total} complete`}
        data-task-checklist-trigger
        className={buttonVariants({
          variant: "ghost",
          size: "sm",
          className: "h-8 gap-1 px-2 text-[0.6875rem] text-muted-foreground"
        })}
      >
        <ListChecksIcon className="!size-3" aria-hidden="true" />
        <span aria-hidden="true">
          {completed}/{total}
        </span>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={`Checklist for ${taskTitle}`}
        className={cn(
          "max-h-[min(36rem,calc(100dvh-2rem))] w-[min(32rem,calc(100vw-2rem))] overflow-y-auto p-4",
          className
        )}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

export { TaskChecklist, TaskChecklistPopover };
