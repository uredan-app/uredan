"use client";

import {
  Button,
  InlineError,
  Input,
  TASK_LABEL_COLOR_NAMES,
  TASK_LABEL_COLOR_TOKENS,
  TaskStatusIndicator,
  cn,
  type TaskLabelColorToken,
  type TaskStatusCategory,
  type TaskStatusOption
} from "@uredan/ui";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

export type StatusCatalogView = {
  id: string;
  listId: string | null;
  inherited: boolean;
  version: number;
  privateVersion: number | null;
  statuses: TaskStatusOption[];
};

export type StatusSettingsList = { id: string; name: string };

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
        { kind: "set_list_mode"; inherited: boolean; listId: string } | { kind: "replace" };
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

  const editorDisabled = disabled || catalog.inherited;
  const openStatuses = draft.filter(({ category }) => category !== "complete");
  const completeStatuses = draft.filter(({ category }) => category === "complete");

  return (
    <section className="rounded-xl border bg-card/95 p-5 text-card-foreground backdrop-blur-sm sm:p-6">
      <div>
        <h2 className="text-base font-semibold">Statuses</h2>
        <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
          Shape the workflow used by every task. Lists inherit these global statuses unless you give
          them a custom set.
        </p>
      </div>

      <label className="mt-5 block max-w-md text-sm font-medium">
        Status set
        <select
          aria-label="Status set"
          value={scope}
          disabled={disabled}
          onChange={(event) => void selectScope(event.target.value)}
          className="mt-2 h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          <option value="global">Global statuses</option>
          {lists.map((list) => (
            <option key={list.id} value={list.id}>
              {list.name}
            </option>
          ))}
        </select>
      </label>

      {selectedList ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-background/85 p-4">
          <div>
            <p className="text-sm font-medium">{selectedList.name}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {catalog.inherited
                ? "Using global statuses."
                : "Using a private status set for this List."}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={() => void setInherited(!catalog.inherited)}
          >
            {catalog.inherited ? "Use custom statuses" : "Use global statuses"}
          </Button>
        </div>
      ) : null}

      <div
        className={cn("mt-5 space-y-2", loading && "animate-pulse opacity-60")}
        aria-busy={loading || pending}
      >
        {draft.map((status, index) => (
          <div
            key={status.id}
            className="grid gap-2 rounded-lg border bg-background/85 p-3 sm:grid-cols-[minmax(9rem,1fr)_9rem_9rem_auto] sm:items-center"
          >
            <label className="text-xs font-medium text-muted-foreground">
              Name
              <Input
                value={status.name}
                disabled={editorDisabled}
                maxLength={100}
                aria-label={`Name for ${status.name}`}
                className="mt-1"
                onChange={(event) => updateStatus(status.id, { name: event.target.value })}
              />
            </label>
            <label className="text-xs font-medium text-muted-foreground">
              Color
              <span className="mt-1 flex items-center gap-2">
                <TaskStatusIndicator colorToken={status.colorToken} />
                <select
                  aria-label={`Color for ${status.name}`}
                  value={status.colorToken}
                  disabled={editorDisabled}
                  className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm"
                  onChange={(event) =>
                    updateStatus(status.id, {
                      colorToken: event.target.value as TaskLabelColorToken
                    })
                  }
                >
                  {TASK_LABEL_COLOR_TOKENS.map((token) => (
                    <option key={token} value={token}>
                      {TASK_LABEL_COLOR_NAMES[token]}
                    </option>
                  ))}
                </select>
              </span>
            </label>
            <label className="text-xs font-medium text-muted-foreground">
              Category
              <select
                aria-label={`Category for ${status.name}`}
                value={status.category}
                disabled={editorDisabled}
                className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                onChange={(event) =>
                  updateStatus(status.id, { category: event.target.value as TaskStatusCategory })
                }
              >
                {(Object.keys(categoryLabels) as TaskStatusCategory[]).map((category) => (
                  <option key={category} value={category}>
                    {categoryLabels[category]}
                  </option>
                ))}
              </select>
            </label>
            <span className="flex items-center justify-end gap-1 pt-4 sm:pt-0">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={editorDisabled || index === 0}
                aria-label={`Move ${status.name} up`}
                onClick={() => moveStatus(index, -1)}
              >
                <ArrowUpIcon />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={editorDisabled || index === draft.length - 1}
                aria-label={`Move ${status.name} down`}
                onClick={() => moveStatus(index, 1)}
              >
                <ArrowDownIcon />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={editorDisabled || draft.length <= 2}
                aria-label={`Remove ${status.name}`}
                onClick={() =>
                  setDraft((current) =>
                    current
                      .filter(({ id }) => id !== status.id)
                      .map((item, position) => ({ ...item, position }))
                  )
                }
              >
                <Trash2Icon />
              </Button>
            </span>
          </div>
        ))}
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
              <select
                aria-label="Default open status"
                disabled={editorDisabled || openStatuses.length === 0}
                value={openStatuses.find(({ isDefault }) => isDefault)?.id ?? ""}
                onChange={(event) => chooseDefault("open", event.target.value)}
                className="mt-2 h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="" disabled>
                  Choose status
                </option>
                {openStatuses.map((status) => (
                  <option key={status.id} value={status.id}>
                    {status.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm font-medium">
              Default complete status
              <select
                aria-label="Default complete status"
                disabled={editorDisabled || completeStatuses.length === 0}
                value={completeStatuses.find(({ isDefault }) => isDefault)?.id ?? ""}
                onChange={(event) => chooseDefault("complete", event.target.value)}
                className="mt-2 h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="" disabled>
                  Choose status
                </option>
                {completeStatuses.map((status) => (
                  <option key={status.id} value={status.id}>
                    {status.name}
                  </option>
                ))}
              </select>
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
