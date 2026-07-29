"use client";

import { Button, cn } from "@uredan/ui";
import { useEffect, useRef } from "react";

import {
  GENERIC_IMPORT_FIELDS,
  type GenericImportColumnMapping,
  type GenericImportField,
  type GenericImportInspection
} from "@/lib/task-import-csv";

export type GenericImportMappingProps = {
  inspection: GenericImportInspection;
  value: GenericImportColumnMapping;
  disabled?: boolean;
  onChange: (mapping: GenericImportColumnMapping) => void;
  onCancel: () => void;
  onContinue: () => void;
};

function mappedFieldForHeader(
  mapping: GenericImportColumnMapping,
  header: string
): GenericImportField | undefined {
  return (Object.entries(mapping) as Array<[GenericImportField, string]>).find(
    ([, mappedHeader]) => mappedHeader === header
  )?.[0];
}

export function suggestGenericImportMapping(
  headers: readonly string[]
): GenericImportColumnMapping {
  const available = new Set(headers);
  const aliases: Record<GenericImportField, readonly string[]> = {
    title: ["title", "task", "task_name", "name", "content"],
    source_id: ["source_id", "task_id", "id", "external_id"],
    notes: ["notes", "note", "description", "details"],
    list: ["list", "project", "folder", "category"],
    planned_date: ["planned_date", "plan_date", "scheduled_date", "start_date"],
    backlog_week: ["backlog_week", "backlog_week_start", "week_start"],
    due_date: ["due_date", "deadline", "due"],
    due_time: ["due_time", "deadline_time"],
    priority: ["priority"],
    completed: ["completed", "complete", "status", "done"],
    labels: ["labels", "label", "tags", "tag", "context"],
    checklist: ["checklist", "checklist_items", "subtasks"],
    recurrence: ["recurrence", "repeat", "recurring_rule"]
  };
  const mapping: GenericImportColumnMapping = {};
  const used = new Set<string>();
  for (const { value: field } of GENERIC_IMPORT_FIELDS) {
    const header = aliases[field].find(
      (candidate) => available.has(candidate) && !used.has(candidate)
    );
    if (header) {
      mapping[field] = header;
      used.add(header);
    }
  }
  return mapping;
}

export function GenericImportMapping({
  inspection,
  value,
  disabled = false,
  onChange,
  onCancel,
  onContinue
}: GenericImportMappingProps) {
  const titleMapped = Boolean(value.title);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  function setField(header: string, fieldValue: string): void {
    const next = { ...value };
    const existingField = mappedFieldForHeader(next, header);
    if (existingField) delete next[existingField];
    if (fieldValue) next[fieldValue as GenericImportField] = header;
    onChange(next);
  }

  return (
    <section aria-labelledby="generic-mapping-heading" className="mt-6 border-t border-border pt-6">
      <h3
        ref={headingRef}
        id="generic-mapping-heading"
        tabIndex={-1}
        className="rounded-sm text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Map CSV columns
      </h3>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        Choose what each source column means. Title is required; ignored populated columns are
        reported in Preview.
      </p>

      <div className="mt-4 overflow-x-auto rounded-lg border border-border">
        <table className="min-w-full divide-y divide-border text-left text-sm">
          <thead className="bg-muted/60">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                CSV column
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Uredan field
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Example
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border bg-card">
            {inspection.headers.map((header) => {
              const selected = mappedFieldForHeader(value, header) ?? "";
              return (
                <tr key={header}>
                  <th scope="row" className="max-w-44 px-3 py-3 font-medium">
                    <code className="break-all text-xs">{header}</code>
                  </th>
                  <td className="px-3 py-2">
                    <label className="sr-only" htmlFor={`generic-map-${header}`}>
                      Map {header}
                    </label>
                    <select
                      id={`generic-map-${header}`}
                      value={selected}
                      disabled={disabled}
                      onChange={(event) => setField(header, event.currentTarget.value)}
                      className="min-h-11 w-full min-w-40 rounded-md border border-input bg-background px-3 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <option value="">Ignore</option>
                      {GENERIC_IMPORT_FIELDS.map((field) => {
                        const mappedHeader = value[field.value];
                        return (
                          <option
                            key={field.value}
                            value={field.value}
                            disabled={Boolean(mappedHeader && mappedHeader !== header)}
                          >
                            {field.label}
                            {"required" in field && field.required ? " (required)" : ""}
                          </option>
                        );
                      })}
                    </select>
                  </td>
                  <td className="max-w-64 truncate px-3 py-3 text-muted-foreground">
                    {inspection.samples[0]?.values[header] || "Empty"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p
        role="status"
        className={cn(
          "mt-3 text-sm",
          titleMapped ? "text-muted-foreground" : "text-error-foreground"
        )}
      >
        {titleMapped
          ? `${Object.keys(value).length} ${Object.keys(value).length === 1 ? "field" : "fields"} mapped.`
          : "Map one CSV column to Title to continue."}
      </p>

      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" disabled={disabled} onClick={onCancel}>
          Choose another file
        </Button>
        <Button type="button" disabled={disabled || !titleMapped} onClick={onContinue}>
          Build preview
        </Button>
      </div>
    </section>
  );
}
