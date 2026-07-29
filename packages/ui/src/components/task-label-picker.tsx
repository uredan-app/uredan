"use client";

import { PlusIcon, TagsIcon, XIcon } from "lucide-react";
import { type FormEvent, useId, useState } from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { Checkbox } from "./checkbox";
import { InlineError } from "./inline-error";
import { Input } from "./input";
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
  stone: "bg-[var(--uredan-label-stone)]",
  blue: "bg-[var(--uredan-label-blue)]",
  teal: "bg-[var(--uredan-label-teal)]",
  green: "bg-[var(--uredan-label-green)]",
  amber: "bg-[var(--uredan-label-amber)]",
  orange: "bg-[var(--uredan-label-orange)]",
  rose: "bg-[var(--uredan-label-rose)]",
  violet: "bg-[var(--uredan-label-violet)]"
};

const colorTokenNames: Record<TaskLabelColorToken, string> = {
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

function LabelColorSwatch({ colorToken }: { colorToken: TaskLabelColorToken }) {
  return (
    <span
      aria-hidden="true"
      data-label-color={colorToken}
      className={cn(
        "size-2.5 shrink-0 rounded-full border border-black/10 ring-1 ring-background/60",
        colorTokenClassNames[colorToken]
      )}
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
  onCreate,
  allowCreate = true,
  className
}: TaskLabelPickerProps) {
  const headingId = useId();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [colorToken, setColorToken] = useState<TaskLabelColorToken>("stone");
  const [query, setQuery] = useState("");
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
                  void Promise.resolve(onToggle(label, checked)).catch(() => undefined);
                }}
              />
              <LabelColorSwatch colorToken={label.colorToken ?? "stone"} />
              <span className="min-w-0 truncate">
                <span className="sr-only">Apply </span>
                {label.name}
              </span>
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
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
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
            <div className="grid gap-1 text-xs font-medium">
              <span>Label color</span>
              <Select
                value={colorToken}
                disabled={disabled}
                onValueChange={(value) => {
                  if (isTaskLabelColorToken(value)) setColorToken(value);
                }}
              >
                <SelectTrigger aria-label="Label color" className="w-full sm:w-36">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="start">
                  {TASK_LABEL_COLOR_TOKENS.map((token) => (
                    <SelectItem key={token} value={token}>
                      <span className="flex items-center gap-2">
                        <LabelColorSwatch colorToken={token} />
                        {colorTokenNames[token]}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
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

export { TaskLabelPicker };
