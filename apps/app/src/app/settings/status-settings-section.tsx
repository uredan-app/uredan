"use client";

import {
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  InlineError,
  Input,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  TaskListIcon,
  TASK_LABEL_COLOR_NAMES,
  TASK_LABEL_COLOR_TOKENS,
  TaskStatusIndicator,
  cn,
  type TaskListColorToken,
  type TaskListIconName,
  type TaskLabelColorToken,
  type TaskStatusCategory,
  type TaskStatusOption
} from "@uredan/ui";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckCircle2Icon,
  CircleIcon,
  EllipsisIcon,
  Globe2Icon,
  GripVerticalIcon,
  LoaderCircleIcon,
  PlusIcon,
  Trash2Icon
} from "lucide-react";
import { DragDropProvider, type DragEndEvent } from "@dnd-kit/react";
import { useSortable } from "@dnd-kit/react/sortable";
import { KeyboardSensor, PointerActivationConstraints, PointerSensor } from "@dnd-kit/dom";
import { SortableKeyboardPlugin } from "@dnd-kit/dom/sortable";
import { useState } from "react";

export type StatusCatalogView = {
  id: string;
  listId: string | null;
  inherited: boolean;
  enabled: boolean;
  assignByDefault: boolean;
  version: number;
  privateVersion: number | null;
  statuses: TaskStatusOption[];
};

export type StatusSettingsList = {
  id: string;
  name: string;
  icon?: TaskListIconName | null;
  colorToken?: TaskListColorToken | null;
  customIconUrl?: string | null;
};

export type StatusSettingsSectionProps = {
  initialCatalog: StatusCatalogView;
  lists: StatusSettingsList[];
  readOnly?: boolean;
  mock?: boolean;
};

const categoryLabels: Record<TaskStatusCategory, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  complete: "Complete"
};

const categoryIcons = {
  not_started: CircleIcon,
  in_progress: LoaderCircleIcon,
  complete: CheckCircle2Icon
} satisfies Record<TaskStatusCategory, typeof CircleIcon>;

type StatusRowProps = {
  status: TaskStatusOption;
  index: number;
  count: number;
  disabled: boolean;
  onUpdate: (id: string, patch: Partial<TaskStatusOption>) => void;
  onMove: (index: number, direction: -1 | 1) => void;
  onRemove: (id: string) => void;
};

function StatusRow({ status, index, count, disabled, onUpdate, onMove, onRemove }: StatusRowProps) {
  const { ref, handleRef, isDragging, isDropping } = useSortable({
    id: status.id,
    index,
    group: "status-settings",
    type: "status-setting",
    accept: "status-setting",
    plugins: [SortableKeyboardPlugin],
    disabled
  });
  const CategoryIcon = categoryIcons[status.category];

  return (
    <div
      ref={ref}
      data-status-id={status.id}
      className={cn(
        "grid gap-2 rounded-lg border bg-background/85 p-3 transition-opacity motion-reduce:transition-none sm:grid-cols-[auto_minmax(9rem,1fr)_9rem_9rem_auto] sm:items-center",
        (isDragging || isDropping) && "opacity-70"
      )}
    >
      <Button
        ref={handleRef}
        type="button"
        variant="ghost"
        size="icon-sm"
        disabled={disabled || count < 2}
        aria-label={`Reorder ${status.name}`}
        className="cursor-grab touch-none active:cursor-grabbing"
      >
        <GripVerticalIcon aria-hidden="true" />
      </Button>
      <label className="text-xs font-medium text-muted-foreground">
        Name
        <Input
          value={status.name}
          disabled={disabled}
          maxLength={100}
          aria-label={`Name for ${status.name}`}
          className="mt-1"
          onChange={(event) => onUpdate(status.id, { name: event.target.value })}
        />
      </label>
      <label className="text-xs font-medium text-muted-foreground">
        Color
        <Select
          value={status.colorToken}
          disabled={disabled}
          onValueChange={(value) =>
            onUpdate(status.id, { colorToken: value as TaskLabelColorToken })
          }
        >
          <SelectTrigger aria-label={`Color for ${status.name}`} className="mt-1 w-full">
            <span className="flex min-w-0 items-center gap-2">
              <TaskStatusIndicator colorToken={status.colorToken} />
              <span className="truncate">{TASK_LABEL_COLOR_NAMES[status.colorToken]}</span>
            </span>
          </SelectTrigger>
          <SelectContent align="start">
            {TASK_LABEL_COLOR_TOKENS.map((token) => (
              <SelectItem key={token} value={token}>
                <span className="flex items-center gap-2">
                  <TaskStatusIndicator colorToken={token} />
                  {TASK_LABEL_COLOR_NAMES[token]}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>
      <label className="text-xs font-medium text-muted-foreground">
        Category
        <Select
          value={status.category}
          disabled={disabled}
          onValueChange={(value) => onUpdate(status.id, { category: value as TaskStatusCategory })}
        >
          <SelectTrigger aria-label={`Category for ${status.name}`} className="mt-1 w-full">
            <span className="flex min-w-0 items-center gap-2">
              <CategoryIcon aria-hidden="true" />
              <span className="truncate">{categoryLabels[status.category]}</span>
            </span>
          </SelectTrigger>
          <SelectContent align="start">
            {(Object.keys(categoryLabels) as TaskStatusCategory[]).map((category) => {
              const Icon = categoryIcons[category];
              return (
                <SelectItem key={category} value={category}>
                  <span className="flex items-center gap-2">
                    <Icon aria-hidden="true" />
                    {categoryLabels[category]}
                  </span>
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
      </label>
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={disabled}
          aria-label={`More actions for ${status.name}`}
          className="inline-flex size-11 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 sm:size-8"
        >
          <EllipsisIcon aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem disabled={index === 0} onClick={() => onMove(index, -1)}>
            <ArrowUpIcon aria-hidden="true" /> Move up
          </DropdownMenuItem>
          <DropdownMenuItem disabled={index === count - 1} onClick={() => onMove(index, 1)}>
            <ArrowDownIcon aria-hidden="true" /> Move down
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            disabled={count <= 2}
            onClick={() => onRemove(status.id)}
          >
            <Trash2Icon aria-hidden="true" /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function freshStatus(position: number): TaskStatusOption {
  return {
    id: crypto.randomUUID(),
    name: "New status",
    colorToken: "stone",
    category: "not_started",
    isDefault: false,
    position
  };
}

export function StatusSettingsSection({
  initialCatalog,
  lists,
  readOnly = false,
  mock = false
}: StatusSettingsSectionProps) {
  const [scope, setScope] = useState("global");
  const [globalCatalog, setGlobalCatalog] = useState(initialCatalog);
  const [catalog, setCatalog] = useState(initialCatalog);
  const [draft, setDraft] = useState(initialCatalog.statuses);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const selectedList = lists.find(({ id }) => id === scope) ?? null;
  const disabled = readOnly || loading || pending;

  async function parseCatalog(response: Response): Promise<StatusCatalogView> {
    const payload = (await response.json()) as {
      catalog?: StatusCatalogView;
      error?: string;
    };
    if (!response.ok || !payload.catalog || !Array.isArray(payload.catalog.statuses)) {
      throw new Error(payload.error ?? "Statuses could not be loaded.");
    }
    return payload.catalog;
  }

  async function selectScope(nextScope: string) {
    setScope(nextScope);
    setError(null);
    setMessage(null);
    if (nextScope === "global") {
      setCatalog(globalCatalog);
      setDraft(globalCatalog.statuses);
      return;
    }
    if (mock) {
      const next: StatusCatalogView = {
        ...globalCatalog,
        id: "30000000-0000-4000-8000-000000000001",
        listId: nextScope,
        inherited: true,
        enabled: false,
        assignByDefault: false,
        privateVersion: null
      };
      setCatalog(next);
      setDraft(next.statuses);
      return;
    }
    setLoading(true);
    try {
      const next = await parseCatalog(
        await fetch(`/api/task-system/statuses?listId=${encodeURIComponent(nextScope)}`, {
          headers: { accept: "application/json" }
        })
      );
      setCatalog(next);
      setDraft(next.statuses);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Statuses could not be loaded.");
    } finally {
      setLoading(false);
    }
  }

  function updateStatus(id: string, patch: Partial<TaskStatusOption>) {
    setDraft((current) =>
      current.map((status) => (status.id === id ? { ...status, ...patch } : status))
    );
    setMessage(null);
  }

  function moveStatus(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= draft.length) return;
    setDraft((current) => {
      const next = [...current];
      [next[index], next[target]] = [next[target]!, next[index]!];
      return next.map((status, position) => ({ ...status, position }));
    });
  }

  function chooseDefault(category: "open" | "complete", id: string) {
    setDraft((current) =>
      current.map((status) => ({
        ...status,
        isDefault:
          category === "complete"
            ? status.category === "complete" && status.id === id
            : status.category !== "complete" && status.id === id
      }))
    );
  }

  async function patchCatalog(body: object) {
    if (mock) {
      const command = body as
        | { kind: "set_list_mode"; inherited: boolean; listId: string }
        | {
            kind: "set_scope_settings";
            listId: string | null;
            enabled: boolean;
            assignByDefault: boolean;
          }
        | { kind: "replace" };
      if (command.kind === "set_list_mode") {
        return {
          ...catalog,
          listId: command.listId,
          inherited: command.inherited,
          version: catalog.version + 1,
          privateVersion: catalog.version + 1,
          statuses: command.inherited ? globalCatalog.statuses : draft
        };
      }
      if (command.kind === "set_scope_settings") {
        return {
          ...catalog,
          listId: command.listId,
          enabled: command.enabled,
          assignByDefault: command.enabled && command.assignByDefault,
          version: catalog.version + 1,
          privateVersion: catalog.version + 1
        };
      }
      return {
        ...catalog,
        version: catalog.version + 1,
        privateVersion: catalog.version + 1,
        statuses: draft.map((status, position) => ({ ...status, position }))
      };
    }
    const response = await fetch("/api/task-system/statuses", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ command: body })
    });
    return parseCatalog(response);
  }

  async function setInherited(inherited: boolean) {
    if (!selectedList || disabled) return;
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      const next = await patchCatalog({
        kind: "set_list_mode",
        idempotencyKey: crypto.randomUUID(),
        listId: selectedList.id,
        inherited,
        expectedVersion: catalog.version
      });
      setCatalog(next);
      setDraft(next.statuses);
      setMessage(
        inherited
          ? `${selectedList.name} now uses global statuses.`
          : `Custom statuses enabled for ${selectedList.name}.`
      );
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : "Status mode could not be changed."
      );
    } finally {
      setPending(false);
    }
  }

  async function setScopeSettings(enabled: boolean, assignByDefault: boolean) {
    if (disabled) return;
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      const next = await patchCatalog({
        kind: "set_scope_settings",
        idempotencyKey: crypto.randomUUID(),
        listId: selectedList?.id ?? null,
        enabled,
        assignByDefault: enabled && assignByDefault,
        expectedVersion: catalog.version
      });
      setCatalog(next);
      setDraft(next.statuses);
      if (!selectedList) setGlobalCatalog(next);
      setMessage(
        selectedList
          ? enabled
            ? `Statuses enabled for ${selectedList.name}.`
            : `Statuses disabled for ${selectedList.name}.`
          : enabled
            ? "Statuses enabled for global tasks."
            : "Statuses disabled for global tasks."
      );
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : "Status settings could not be changed."
      );
    } finally {
      setPending(false);
    }
  }

  function handleDragEnd(event: DragEndEvent) {
    if (event.canceled) return;
    const sourceId = String(event.operation.source?.id ?? "");
    const targetId = String(event.operation.target?.id ?? "");
    const sourceIndex = draft.findIndex(({ id }) => id === sourceId);
    const targetIndex = draft.findIndex(({ id }) => id === targetId);
    if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return;
    setDraft((current) => {
      const next = [...current];
      const [moved] = next.splice(sourceIndex, 1);
      if (!moved) return current;
      next.splice(targetIndex, 0, moved);
      return next.map((status, position) => ({ ...status, position }));
    });
    setMessage(`${draft[sourceIndex]?.name ?? "Status"} moved to position ${targetIndex + 1}.`);
  }

  async function saveStatuses() {
    const names = draft.map(({ name }) => name.trim());
    if (names.some((name) => name.length === 0)) {
      setError("Every status needs a name.");
      return;
    }
    if (new Set(names.map((name) => name.toLocaleLowerCase("en"))).size !== names.length) {
      setError("Status names must be unique.");
      return;
    }
    const openDefaults = draft.filter(
      ({ category, isDefault }) => category !== "complete" && isDefault
    );
    const completeDefaults = draft.filter(
      ({ category, isDefault }) => category === "complete" && isDefault
    );
    if (openDefaults.length !== 1 || completeDefaults.length !== 1) {
      setError("Choose one default open status and one default complete status.");
      return;
    }
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      const next = await patchCatalog({
        kind: "replace",
        idempotencyKey: crypto.randomUUID(),
        listId: selectedList?.id ?? null,
        expectedVersion: catalog.version,
        statuses: draft.map(({ id, name, colorToken, category, isDefault }) => ({
          id,
          name: name.trim(),
          colorToken,
          category,
          isDefault
        }))
      });
      setCatalog(next);
      setDraft(next.statuses);
      if (!selectedList) setGlobalCatalog(next);
      setMessage(selectedList ? `${selectedList.name} statuses saved.` : "Global statuses saved.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Statuses could not be saved.");
    } finally {
      setPending(false);
    }
  }

  const editorDisabled = disabled || catalog.inherited || Boolean(selectedList && !catalog.enabled);
  const openStatuses = draft.filter(({ category }) => category !== "complete");
  const completeStatuses = draft.filter(({ category }) => category === "complete");

  return (
    <section className="rounded-xl border bg-card/95 p-5 text-card-foreground backdrop-blur-sm sm:p-6">
      <div>
        <h2 className="text-base font-semibold">Statuses</h2>
        <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
          Shape a reusable workflow, then enable it for global tasks or the Lists where Status is
          useful.
        </p>
      </div>

      <label className="mt-5 block max-w-md text-sm font-medium">
        Status set
        <Select
          value={scope}
          disabled={disabled}
          onValueChange={(value) => {
            if (value) void selectScope(value);
          }}
        >
          <SelectTrigger aria-label="Status set" className="mt-2 h-10 w-full">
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
              <span className="flex min-w-0 items-center gap-2">
                <Globe2Icon aria-hidden="true" />
                <span className="truncate">Global statuses</span>
              </span>
            )}
          </SelectTrigger>
          <SelectContent align="start">
            <SelectGroup>
              <SelectLabel>Global</SelectLabel>
              <SelectItem value="global">
                <span className="flex items-center gap-2">
                  <Globe2Icon aria-hidden="true" /> Global statuses
                </span>
              </SelectItem>
            </SelectGroup>
            {lists.length > 0 ? (
              <>
                <SelectSeparator />
                <SelectGroup>
                  <SelectLabel>Lists</SelectLabel>
                  {lists.map((list) => (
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
                </SelectGroup>
              </>
            ) : null}
          </SelectContent>
        </Select>
      </label>

      <div className="mt-4 space-y-3 rounded-lg border bg-background/85 p-4">
        <label className="flex items-start gap-3">
          <Checkbox
            checked={catalog.enabled}
            disabled={disabled}
            onCheckedChange={(checked) =>
              void setScopeSettings(checked, checked && catalog.assignByDefault)
            }
          />
          <span>
            <span className="block text-sm font-medium">
              {selectedList ? "Enable statuses for this List" : "Enable statuses for global tasks"}
            </span>
            <span className="mt-0.5 block text-xs text-muted-foreground">
              {selectedList
                ? "Tasks on this List can show and receive a Status."
                : "Tasks without a List can show and receive a Status."}
            </span>
          </span>
        </label>
        <label className="flex items-start gap-3">
          <Checkbox
            checked={catalog.assignByDefault}
            disabled={disabled || !catalog.enabled}
            onCheckedChange={(checked) => void setScopeSettings(true, checked)}
          />
          <span>
            <span className="block text-sm font-medium">
              Assign the default status automatically
            </span>
            <span className="mt-0.5 block text-xs text-muted-foreground">
              Off by default. Otherwise tasks stay unassigned until you choose a Status.
            </span>
          </span>
        </label>
        {selectedList ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
            <div>
              <p className="text-sm font-medium">Workflow source</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {catalog.inherited
                  ? "Using global statuses."
                  : "Using a private status set for this List."}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={disabled || !catalog.enabled}
              onClick={() => void setInherited(!catalog.inherited)}
            >
              {catalog.inherited ? "Use custom statuses" : "Use global statuses"}
            </Button>
          </div>
        ) : null}
      </div>

      <div
        className={cn("mt-5 space-y-2", loading && "animate-pulse opacity-60")}
        aria-busy={loading || pending}
      >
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
          onDragEnd={handleDragEnd}
        >
          {draft.map((status, index) => (
            <StatusRow
              key={status.id}
              status={status}
              index={index}
              count={draft.length}
              disabled={editorDisabled}
              onUpdate={updateStatus}
              onMove={moveStatus}
              onRemove={(id) =>
                setDraft((current) =>
                  current
                    .filter((item) => item.id !== id)
                    .map((item, position) => ({ ...item, position }))
                )
              }
            />
          ))}
        </DragDropProvider>
      </div>

      {!catalog.inherited ? (
        <>
          <Button
            type="button"
            variant="outline"
            className="mt-3"
            disabled={editorDisabled || draft.length >= 20}
            onClick={() => setDraft((current) => [...current, freshStatus(current.length)])}
          >
            <PlusIcon /> Add status
          </Button>
          <div className="mt-5 grid gap-3 border-t pt-5 sm:grid-cols-2">
            <label className="text-sm font-medium">
              Default open status
              <Select
                disabled={editorDisabled || openStatuses.length === 0}
                value={openStatuses.find(({ isDefault }) => isDefault)?.id ?? null}
                onValueChange={(value) => {
                  if (value) chooseDefault("open", value);
                }}
              >
                <SelectTrigger aria-label="Default open status" className="mt-2 h-10 w-full">
                  {openStatuses.find(({ isDefault }) => isDefault) ? (
                    <span className="flex items-center gap-2">
                      <TaskStatusIndicator
                        colorToken={openStatuses.find(({ isDefault }) => isDefault)!.colorToken}
                      />
                      {openStatuses.find(({ isDefault }) => isDefault)!.name}
                    </span>
                  ) : (
                    "Choose status"
                  )}
                </SelectTrigger>
                <SelectContent align="start">
                  {openStatuses.map((status) => (
                    <SelectItem key={status.id} value={status.id}>
                      <span className="flex items-center gap-2">
                        <TaskStatusIndicator colorToken={status.colorToken} /> {status.name}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <label className="text-sm font-medium">
              Default complete status
              <Select
                disabled={editorDisabled || completeStatuses.length === 0}
                value={completeStatuses.find(({ isDefault }) => isDefault)?.id ?? null}
                onValueChange={(value) => {
                  if (value) chooseDefault("complete", value);
                }}
              >
                <SelectTrigger aria-label="Default complete status" className="mt-2 h-10 w-full">
                  {completeStatuses.find(({ isDefault }) => isDefault) ? (
                    <span className="flex items-center gap-2">
                      <TaskStatusIndicator
                        colorToken={completeStatuses.find(({ isDefault }) => isDefault)!.colorToken}
                      />
                      {completeStatuses.find(({ isDefault }) => isDefault)!.name}
                    </span>
                  ) : (
                    "Choose status"
                  )}
                </SelectTrigger>
                <SelectContent align="start">
                  {completeStatuses.map((status) => (
                    <SelectItem key={status.id} value={status.id}>
                      <span className="flex items-center gap-2">
                        <TaskStatusIndicator colorToken={status.colorToken} /> {status.name}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
          </div>
          <Button
            type="button"
            className="mt-5"
            disabled={editorDisabled}
            onClick={() => void saveStatuses()}
          >
            {pending ? "Saving…" : "Save statuses"}
          </Button>
        </>
      ) : null}

      {error ? (
        <div className="mt-4">
          <InlineError>{error}</InlineError>
        </div>
      ) : null}
      {message ? (
        <p className="mt-4 text-sm text-muted-foreground" role="status" aria-live="polite">
          {message}
        </p>
      ) : null}
      {readOnly ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Statuses are read-only until task editing is available.
        </p>
      ) : null}
    </section>
  );
}
