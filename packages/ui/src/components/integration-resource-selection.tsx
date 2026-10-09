"use client";

import { useId, useRef } from "react";

import { Button } from "./button";
import { Checkbox } from "./checkbox";
import { InlineError } from "./inline-error";
import { Input } from "./input";

export type IntegrationResourceChoice = {
  id: string;
  label: string;
  description?: string;
  selected: boolean;
  unavailable?: boolean;
};

export type IntegrationResourceSelectionProps = {
  label: string;
  description?: string;
  choices: readonly IntegrationResourceChoice[];
  search: string;
  onSearchChange: (value: string) => void;
  onSearch: () => void;
  onSelectionChange: (id: string, selected: boolean) => void;
  loading?: boolean;
  disabled?: boolean;
  error?: string | null;
  hasMore?: boolean;
  emptyMessage?: string;
};

export function IntegrationResourceSelection({
  label,
  description,
  choices,
  search,
  onSearchChange,
  onSearch,
  onSelectionChange,
  loading = false,
  disabled = false,
  error,
  hasMore = false,
  emptyMessage = "No resources match this search."
}: IntegrationResourceSelectionProps) {
  const id = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const selected = choices.filter((choice) => choice.selected);
  const matches = choices.filter((choice) => !choice.selected);
  function rows(values: readonly IntegrationResourceChoice[]) {
    return values.map((choice) => (
      <label
        key={choice.id}
        className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 hover:bg-muted/50 has-[:disabled]:cursor-default"
      >
        <Checkbox
          aria-labelledby={`${id}-${choice.id}-label`}
          checked={choice.selected}
          disabled={disabled || (!choice.selected && choice.unavailable)}
          onCheckedChange={(checked) => {
            const focused = document.activeElement;
            onSelectionChange(choice.id, checked);
            requestAnimationFrame(() => {
              if (
                focused &&
                (!focused.isConnected || focused.getAttribute("aria-disabled") === "true") &&
                searchInput.current?.isConnected
              )
                searchInput.current.focus();
            });
          }}
          aria-describedby={
            choice.description || choice.unavailable ? `${id}-${choice.id}` : undefined
          }
        />
        <span className="min-w-0 flex-1">
          <span id={`${id}-${choice.id}-label`} className="block break-words text-sm">
            {choice.label}
          </span>
          {choice.description || choice.unavailable ? (
            <span
              id={`${id}-${choice.id}`}
              className="block break-words text-xs leading-5 text-muted-foreground"
            >
              {choice.unavailable
                ? "Unavailable · Remove to stop including this resource"
                : choice.description}
            </span>
          ) : null}
        </span>
      </label>
    ));
  }
  return (
    <fieldset
      className="min-w-0 space-y-3"
      aria-describedby={description ? `${id}-description` : undefined}
    >
      <legend className="text-sm font-medium">{label}</legend>
      {description ? (
        <p id={`${id}-description`} className="text-sm leading-6 text-muted-foreground">
          {description}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Input
          ref={searchInput}
          aria-label={`Search ${label.toLowerCase()}`}
          value={search}
          maxLength={100}
          disabled={disabled || loading}
          onChange={(event) => onSearchChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              if (!disabled && !loading) onSearch();
            }
          }}
          placeholder="Search by name"
          className="min-h-11 min-w-0 flex-1 sm:min-h-0"
        />
        <Button type="button" variant="outline" disabled={disabled || loading} onClick={onSearch}>
          Search
        </Button>
      </div>
      {error ? <InlineError>{error}</InlineError> : null}
      <p className="text-xs font-medium text-muted-foreground">Selected ({selected.length})</p>
      <div aria-busy={loading}>
        {choices.length ? (
          rows([...selected, ...matches])
        ) : !loading && !error ? (
          <p className="text-sm text-muted-foreground">{emptyMessage}</p>
        ) : null}
      </div>
      <p role="status" className="text-xs leading-5 text-muted-foreground">
        {loading
          ? "Loading choices…"
          : hasMore
            ? "More resources match. Narrow your search to find them."
            : ""}
      </p>
    </fieldset>
  );
}
