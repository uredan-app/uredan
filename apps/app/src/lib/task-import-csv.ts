export const TASK_IMPORT_MAX_BYTES = 10 * 1024 * 1024;
export const TASK_IMPORT_MAX_NORMALIZED_BYTES = 4 * 1024 * 1024;
export const TASK_IMPORT_MAX_ROWS = 5000;

export type TaskImportSource = "generic_csv" | "uredan_csv" | "todoist_csv";
export type TaskImportPriority = "none" | "low" | "medium" | "high";

export const GENERIC_IMPORT_FIELDS = [
  { value: "title", label: "Title", required: true },
  { value: "source_id", label: "Source ID" },
  { value: "notes", label: "Notes" },
  { value: "list", label: "List" },
  { value: "planned_date", label: "Planned date" },
  { value: "backlog_week", label: "Backlog week" },
  { value: "due_date", label: "Due date" },
  { value: "due_time", label: "Due time" },
  { value: "priority", label: "Priority" },
  { value: "completed", label: "Completed" },
  { value: "labels", label: "Labels" },
  { value: "checklist", label: "Checklist" },
  { value: "recurrence", label: "Recurrence" }
] as const;

export type GenericImportField = (typeof GENERIC_IMPORT_FIELDS)[number]["value"];
export type GenericImportColumnMapping = Partial<Record<GenericImportField, string>>;

export type GenericImportInspection = {
  headers: string[];
  samples: Array<{
    line: number;
    values: Readonly<Record<string, string>>;
  }>;
};

export type TaskImportPlacement =
  | { kind: "none" }
  | { kind: "planned_day"; date: string }
  | { kind: "weekly_backlog"; weekStart: string };

export type TaskImportRecurrence =
  | { kind: "daily"; interval: number; endsOn: string | null }
  | {
      kind: "weekly";
      interval: number;
      weekdays: number[];
      endsOn: string | null;
    }
  | {
      kind: "monthly";
      interval: number;
      dayOfMonth: number;
      endsOn: string | null;
    }
  | {
      kind: "yearly";
      interval: number;
      month: number;
      dayOfMonth: number;
      endsOn: string | null;
    }
  | {
      kind: "after_completion";
      intervalDays: number;
      endsOn: string | null;
    };

export type TaskImportWarning = {
  code: string;
  message: string;
  field?: string;
};

export type TaskImportCandidateRow = {
  sourceRow: number;
  sourceId: string | null;
  title: string;
  notes: string | null;
  listName: string | null;
  placement: TaskImportPlacement;
  dueDate: string | null;
  dueTime: string | null;
  priority: TaskImportPriority;
  completed: boolean;
  labelNames: string[];
  checklistTitles: string[];
  recurrence: TaskImportRecurrence | null;
  warnings: TaskImportWarning[];
};

export type TaskImportOrigin = {
  fileName: string;
  line: number;
};

export type ParsedTaskImport = {
  source: TaskImportSource;
  rows: TaskImportCandidateRow[];
  origins: Readonly<Record<number, TaskImportOrigin>>;
};

export type PreparedTaskImport = ParsedTaskImport & {
  sourceFingerprint: string;
  fileSizeBytes: number;
  displayName: string;
  mappingVersion: "v1" | "v2";
};

export const UREDAN_IMPORT_TEMPLATE = [
  [
    "source_id",
    "title",
    "notes",
    "list",
    "planned_date",
    "backlog_week",
    "due_date",
    "due_time",
    "priority",
    "completed",
    "labels",
    "checklist",
    "recurrence"
  ].join(","),
  [
    "example-1",
    "Plan the week",
    "Bring the decisions into one place",
    "Planning",
    "2026-08-03",
    "",
    "2026-08-03",
    "09:00",
    "high",
    "false",
    "weekly|focus",
    "Review calendar|Choose priorities",
    "weekly:1:1"
  ]
    .map(csvCell)
    .join(",")
].join("\n");

export class TaskImportFileError extends Error {
  constructor(
    readonly code:
      | "empty_selection"
      | "invalid_file"
      | "invalid_encoding"
      | "invalid_csv"
      | "mixed_sources"
      | "too_large"
      | "preview_too_large"
      | "too_many_rows"
      | "no_tasks"
      | "crypto_unavailable",
    message: string
  ) {
    super(message);
    this.name = "TaskImportFileError";
  }
}

type CsvRecord = {
  fields: string[];
  line: number;
};

type ParsedDraft = {
  row: Omit<TaskImportCandidateRow, "sourceRow">;
  origin: TaskImportOrigin;
};

const TODOIST_HEADERS = ["type", "content"] as const;
const UREDAN_REQUIRED_HEADERS = ["title"] as const;
const GENERIC_FIELD_NAMES = new Set<string>(GENERIC_IMPORT_FIELDS.map(({ value }) => value));

function csvCell(value: string): string {
  if (!/[",\r\n]/.test(value)) return value;
  return `"${value.replaceAll('"', '""')}"`;
}

function sanitizeFileName(fileName: string): string {
  const printable = [...fileName]
    .filter((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return codePoint >= 32 && codePoint !== 127;
    })
    .join("");
  const sanitized = printable.replaceAll(/[\\/]/g, "-").trim();
  return sanitized.slice(0, 120) || "tasks.csv";
}

function projectName(fileName: string): string {
  return (
    sanitizeFileName(fileName)
      .replace(/\.csv$/i, "")
      .trim() || "Imported tasks"
  );
}

function normalizeHeader(value: string): string {
  return value
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replaceAll(/[\s-]+/g, "_");
}

function chooseDelimiter(text: string): string {
  const firstRecord = text.split(/\r?\n/, 1)[0] ?? "";
  const counts = new Map<string, number>([
    [",", 0],
    [";", 0],
    ["\t", 0]
  ]);
  let quoted = false;
  for (let index = 0; index < firstRecord.length; index += 1) {
    const character = firstRecord[index]!;
    if (character === '"') {
      if (quoted && firstRecord[index + 1] === '"') {
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (!quoted && counts.has(character)) {
      counts.set(character, counts.get(character)! + 1);
    }
  }
  return [...counts.entries()].sort((left, right) => right[1] - left[1])[0]?.[0] ?? ",";
}

function parseCsv(text: string): CsvRecord[] {
  const delimiter = chooseDelimiter(text);
  const records: CsvRecord[] = [];
  let fields: string[] = [];
  let field = "";
  let quoted = false;
  let line = 1;
  let recordLine = 1;
  let fieldStarted = false;

  const finishRecord = () => {
    fields.push(field);
    if (fields.some((value) => value.trim().length > 0)) {
      records.push({ fields, line: recordLine });
    }
    fields = [];
    field = "";
    fieldStarted = false;
    recordLine = line;
  };

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += character;
        if (character === "\n") line += 1;
      }
      continue;
    }

    if (character === '"' && !fieldStarted) {
      quoted = true;
      fieldStarted = true;
      continue;
    }
    if (character === delimiter) {
      fields.push(field);
      field = "";
      fieldStarted = false;
      continue;
    }
    if (character === "\r" || character === "\n") {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      line += 1;
      finishRecord();
      recordLine = line;
      continue;
    }
    if (character === '"' && fieldStarted) {
      throw new TaskImportFileError(
        "invalid_csv",
        `The CSV contains an unexpected quote on line ${line}.`
      );
    }
    field += character;
    fieldStarted = true;
  }

  if (quoted) {
    throw new TaskImportFileError("invalid_csv", "The CSV contains an unclosed quoted field.");
  }
  if (fields.length > 0 || field.length > 0) finishRecord();
  return records;
}

function tableFromRecords(records: CsvRecord[]): {
  headers: string[];
  rows: Array<{ values: Readonly<Record<string, string>>; line: number }>;
} {
  const header = records[0];
  if (!header) {
    throw new TaskImportFileError("invalid_csv", "The CSV is empty.");
  }
  const headers = header.fields.map(normalizeHeader);
  if (headers.some((value) => value.length === 0)) {
    throw new TaskImportFileError("invalid_csv", "Every CSV column needs a heading.");
  }
  if (new Set(headers).size !== headers.length) {
    throw new TaskImportFileError("invalid_csv", "CSV column headings must be unique.");
  }
  return {
    headers,
    rows: records.slice(1).map(({ fields, line }) => {
      if (fields.length > headers.length) {
        throw new TaskImportFileError(
          "invalid_csv",
          `CSV row ${line} contains more values than the header.`
        );
      }
      return {
        line,
        values: Object.fromEntries(headers.map((name, index) => [name, fields[index] ?? ""]))
      };
    })
  };
}

function requireHeaders(headers: readonly string[], required: readonly string[], source: string) {
  const missing = required.filter((header) => !headers.includes(header));
  if (missing.length > 0) {
    throw new TaskImportFileError(
      "mixed_sources",
      `${source} CSV is missing ${missing.map((value) => value.toUpperCase()).join(", ")}.`
    );
  }
}

function nullable(value: string | undefined): string | null {
  const normalized = value?.trim() ?? "";
  return normalized || null;
}

function splitValues(value: string | undefined): string[] {
  if (!value?.trim()) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of value.split(/[|;\n]/)) {
    const normalized = part.trim();
    const key = normalized.toLocaleLowerCase("en");
    if (normalized && !seen.has(key)) {
      seen.add(key);
      result.push(normalized);
    }
  }
  return result;
}

function parsePriority(value: string | undefined): TaskImportPriority {
  const normalized = value?.trim().toLowerCase() ?? "";
  if (!normalized || normalized === "none") return "none";
  if (normalized === "low" || normalized === "medium" || normalized === "high") {
    return normalized;
  }
  return normalized as TaskImportPriority;
}

function parseCompleted(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase() ?? "";
  if (!normalized || ["false", "0", "no", "active"].includes(normalized)) return false;
  if (["true", "1", "yes", "completed", "complete"].includes(normalized)) return true;
  return normalized as unknown as boolean;
}

function parsePositiveInteger(value: string): number | null {
  if (!/^[1-9]\d*$/.test(value.trim())) return null;
  return Number(value);
}

function parseUredanRecurrence(value: string | undefined): {
  recurrence: TaskImportRecurrence | null;
  warning?: TaskImportWarning;
} {
  const normalized = value?.trim().toLowerCase() ?? "";
  if (!normalized) return { recurrence: null };
  const parts = normalized.split(":");
  const interval = parsePositiveInteger(parts[1] ?? "");
  const warning: TaskImportWarning = {
    code: "recurrence_not_mapped",
    field: "recurrence",
    message:
      "This recurrence value is not in a supported Uredan format and will remain an import warning."
  };
  if (!interval) return { recurrence: null, warning };
  if (parts[0] === "daily" && parts.length === 2) {
    return { recurrence: { kind: "daily", interval, endsOn: null } };
  }
  if (parts[0] === "weekly" && parts.length === 3) {
    const weekdays = parts[2]!.split("|").map(Number);
    if (
      weekdays.length > 0 &&
      weekdays.every((weekday) => Number.isInteger(weekday) && weekday >= 1 && weekday <= 7) &&
      new Set(weekdays).size === weekdays.length
    ) {
      return {
        recurrence: { kind: "weekly", interval, weekdays, endsOn: null }
      };
    }
  }
  if (parts[0] === "monthly" && parts.length === 3) {
    const dayOfMonth = parsePositiveInteger(parts[2]!);
    if (dayOfMonth && dayOfMonth <= 31) {
      return {
        recurrence: { kind: "monthly", interval, dayOfMonth, endsOn: null }
      };
    }
  }
  if (parts[0] === "yearly" && parts.length === 4) {
    const month = parsePositiveInteger(parts[2]!);
    const dayOfMonth = parsePositiveInteger(parts[3]!);
    if (month && month <= 12 && dayOfMonth && dayOfMonth <= 31) {
      return {
        recurrence: {
          kind: "yearly",
          interval,
          month,
          dayOfMonth,
          endsOn: null
        }
      };
    }
  }
  if (parts[0] === "after_completion" && parts.length === 2) {
    return {
      recurrence: { kind: "after_completion", intervalDays: interval, endsOn: null }
    };
  }
  return { recurrence: null, warning };
}

function parseUredanRows(
  table: ReturnType<typeof tableFromRecords>,
  fileName: string
): ParsedDraft[] {
  requireHeaders(table.headers, UREDAN_REQUIRED_HEADERS, "Uredan");
  const supportedHeaders = new Set([
    "source_id",
    "title",
    "notes",
    "list",
    "planned_date",
    "backlog_week",
    "backlog_week_start",
    "due_date",
    "due_time",
    "priority",
    "completed",
    "labels",
    "checklist",
    "checklist_items",
    "recurrence",
    "planned_minutes"
  ]);
  return table.rows.map(({ values, line }) => {
    const warnings: TaskImportWarning[] = [];
    const unsupportedCount = Object.entries(values).filter(
      ([header, value]) => !supportedHeaders.has(header) && value.trim().length > 0
    ).length;
    if (unsupportedCount > 0) {
      warnings.push({
        code: "unsupported_columns",
        message: `${unsupportedCount} unsupported CSV ${unsupportedCount === 1 ? "field has" : "fields have"} data that will not be imported.`
      });
    }
    const plannedDate = nullable(values.planned_date);
    const backlogWeek = nullable(values.backlog_week ?? values.backlog_week_start);
    let placement: TaskImportPlacement = { kind: "none" };
    if (plannedDate && backlogWeek) {
      placement = {
        kind: "conflicting_dates",
        plannedDate,
        backlogWeek
      } as unknown as TaskImportPlacement;
    } else if (plannedDate) {
      placement = { kind: "planned_day", date: plannedDate };
    } else if (backlogWeek) {
      placement = { kind: "weekly_backlog", weekStart: backlogWeek };
    }

    const parsedRecurrence = parseUredanRecurrence(values.recurrence);
    if (parsedRecurrence.warning) warnings.push(parsedRecurrence.warning);
    if (nullable(values.planned_minutes)) {
      warnings.push({
        code: "duration_not_mapped",
        field: "planned_minutes",
        message: "Duration is not mapped by this import version."
      });
    }

    return {
      origin: { fileName, line },
      row: {
        sourceId: nullable(values.source_id),
        title: values.title?.trim() ?? "",
        notes: nullable(values.notes),
        listName: nullable(values.list),
        placement,
        dueDate: nullable(values.due_date),
        dueTime: nullable(values.due_time),
        priority: parsePriority(values.priority),
        completed: parseCompleted(values.completed),
        labelNames: splitValues(values.labels),
        checklistTitles: splitValues(values.checklist ?? values.checklist_items),
        recurrence: parsedRecurrence.recurrence,
        warnings
      }
    };
  });
}

function validateGenericMapping(
  table: ReturnType<typeof tableFromRecords>,
  mapping: GenericImportColumnMapping | undefined
): GenericImportColumnMapping {
  if (!mapping?.title) {
    throw new TaskImportFileError(
      "invalid_csv",
      "Choose the CSV column that contains each task title."
    );
  }
  const entries = Object.entries(mapping).filter(
    (entry): entry is [GenericImportField, string] =>
      GENERIC_FIELD_NAMES.has(entry[0]) && entry[1].trim().length > 0
  );
  const normalized = Object.fromEntries(
    entries.map(([field, header]) => [field, normalizeHeader(header)])
  ) as GenericImportColumnMapping;
  const mappedHeaders = Object.values(normalized);
  const missingHeaders = mappedHeaders.filter((header) => !table.headers.includes(header));
  if (missingHeaders.length > 0) {
    throw new TaskImportFileError(
      "invalid_csv",
      `The mapped CSV ${missingHeaders.length === 1 ? "column is" : "columns are"} no longer available. Choose the mapping again.`
    );
  }
  if (new Set(mappedHeaders).size !== mappedHeaders.length) {
    throw new TaskImportFileError(
      "invalid_csv",
      "Each CSV column can map to only one Uredan field."
    );
  }
  return normalized;
}

function parseGenericRows(
  table: ReturnType<typeof tableFromRecords>,
  fileName: string,
  mappingValue: GenericImportColumnMapping | undefined
): ParsedDraft[] {
  const mapping = validateGenericMapping(table, mappingValue);
  const mappedHeaders = Object.keys(mapping) as GenericImportField[];
  const mappedTable = {
    headers: mappedHeaders,
    rows: table.rows.map(({ line, values }) => ({
      line,
      values: Object.fromEntries(
        mappedHeaders.map((field) => [field, values[mapping[field]!] ?? ""])
      )
    }))
  };
  const drafts = parseUredanRows(mappedTable, fileName);
  const usedHeaders = new Set(Object.values(mapping));
  for (let index = 0; index < drafts.length; index += 1) {
    const sourceRow = table.rows[index];
    if (!sourceRow) continue;
    const unsupportedCount = Object.entries(sourceRow.values).filter(
      ([header, value]) => !usedHeaders.has(header) && value.trim().length > 0
    ).length;
    if (unsupportedCount > 0) {
      drafts[index]!.row.warnings.push({
        code: "unmapped_columns",
        message: `${unsupportedCount} unmapped CSV ${unsupportedCount === 1 ? "field has" : "fields have"} data that will not be imported.`
      });
    }
  }
  return drafts;
}

const TODOIST_WEEKDAY = new Map<string, number>([
  ["mon", 1],
  ["monday", 1],
  ["tue", 2],
  ["tues", 2],
  ["tuesday", 2],
  ["wed", 3],
  ["wednesday", 3],
  ["thu", 4],
  ["thur", 4],
  ["thurs", 4],
  ["thursday", 4],
  ["fri", 5],
  ["friday", 5],
  ["sat", 6],
  ["saturday", 6],
  ["sun", 7],
  ["sunday", 7]
]);

function parseTodoistRecurrence(
  value: string,
  anchorDate: string | null
): TaskImportRecurrence | null {
  const normalized = value.trim().toLowerCase();
  if (/^(?:every day|daily)$/.test(normalized)) {
    return { kind: "daily", interval: 1, endsOn: null };
  }
  const daily = /^every\s+(\d+)\s+days?$/.exec(normalized);
  if (daily) {
    return {
      kind: "daily",
      interval: Number(daily[1]),
      endsOn: null
    };
  }
  const completion = /^every!\s*(?:(\d+)\s+)?days?$/.exec(normalized);
  if (completion) {
    return {
      kind: "after_completion",
      intervalDays: Number(completion[1] ?? 1),
      endsOn: null
    };
  }
  if (normalized === "every weekday") {
    return {
      kind: "weekly",
      interval: 1,
      weekdays: [1, 2, 3, 4, 5],
      endsOn: null
    };
  }
  const weekdays = /^every\s+(.+)$/
    .exec(normalized)?.[1]
    ?.split(/\s*(?:,|&|\band\b)\s*/)
    .map((value) => TODOIST_WEEKDAY.get(value))
    .filter((value): value is number => value !== undefined);
  if (weekdays?.length && new Set(weekdays).size === weekdays.length) {
    return { kind: "weekly", interval: 1, weekdays, endsOn: null };
  }
  const monthly = /^every(?:\s+(\d+))?\s+months?$/.exec(normalized);
  if (monthly && anchorDate) {
    return {
      kind: "monthly",
      interval: Number(monthly[1] ?? 1),
      dayOfMonth: Number(anchorDate.slice(8, 10)),
      endsOn: null
    };
  }
  const yearly = /^every(?:\s+(\d+))?\s+years?$/.exec(normalized);
  if (yearly && anchorDate) {
    return {
      kind: "yearly",
      interval: Number(yearly[1] ?? 1),
      month: Number(anchorDate.slice(5, 7)),
      dayOfMonth: Number(anchorDate.slice(8, 10)),
      endsOn: null
    };
  }
  return null;
}

function todoistPriority(value: string | undefined): TaskImportPriority {
  const normalized = value?.trim() ?? "";
  switch (normalized) {
    case "1":
      return "high";
    case "2":
      return "medium";
    case "3":
      return "low";
    case "":
    case undefined:
    case "4":
      return "none";
    default:
      return normalized as TaskImportPriority;
  }
}

function extractTodoistLabels(content: string): { title: string; labels: string[] } {
  const labels: string[] = [];
  const title = content.replace(/(^|\s)@([A-Za-z0-9_-]{1,100})(?=\s|$)/g, (_, prefix, label) => {
    labels.push(label);
    return prefix;
  });
  return { title: title.replaceAll(/\s+/g, " ").trim(), labels: splitValues(labels.join("|")) };
}

function appendNote(row: Omit<TaskImportCandidateRow, "sourceRow">, note: string) {
  row.notes = [row.notes, note.trim()].filter(Boolean).join("\n\n") || null;
}

function parseTodoistRows(
  table: ReturnType<typeof tableFromRecords>,
  fileName: string
): ParsedDraft[] {
  requireHeaders(table.headers, TODOIST_HEADERS, "Todoist");
  const supportedHeaders = new Set([
    "type",
    "content",
    "description",
    "priority",
    "indent",
    "author",
    "responsible",
    "date",
    "date_lang",
    "timezone",
    "duration",
    "duration_unit",
    "deadline",
    "deadline_lang",
    "id",
    "task_id",
    "meta"
  ]);
  const drafts: ParsedDraft[] = [];
  let section: string | null = null;
  let lastTask: ParsedDraft | null = null;
  let parentTask: ParsedDraft | null = null;

  for (const { values, line } of table.rows) {
    const type = values.type?.trim() ?? "";
    if (type === "section") {
      section = nullable(values.content);
      parentTask = null;
      lastTask = null;
      continue;
    }
    if (type === "note") {
      if (lastTask && nullable(values.content)) {
        appendNote(lastTask.row, `Todoist comment:\n${values.content!.trim()}`);
        lastTask.row.warnings.push({
          code: "comment_preserved_in_notes",
          field: "notes",
          message: "A Todoist comment will be preserved in Uredan Notes."
        });
      }
      continue;
    }
    if (type === "meta" || (!type && nullable(values.meta))) continue;
    if (type !== "task") {
      if (Object.values(values).some((value) => value.trim().length > 0)) {
        throw new TaskImportFileError(
          "invalid_csv",
          `Todoist row ${line} uses an unsupported TYPE value.`
        );
      }
      continue;
    }

    const indent = Number.parseInt(values.indent?.trim() || "1", 10);
    const extracted = extractTodoistLabels(values.content ?? "");
    if (indent === 2 && parentTask) {
      parentTask.row.checklistTitles.push(extracted.title);
      parentTask.row.warnings.push({
        code: "subtask_mapped_to_checklist",
        field: "checklistTitles",
        message: "A direct Todoist subtask will become a checklist item."
      });
      lastTask = parentTask;
      continue;
    }

    const warnings: TaskImportWarning[] = [];
    const unsupportedCount = Object.entries(values).filter(
      ([header, value]) => !supportedHeaders.has(header) && value.trim().length > 0
    ).length;
    if (unsupportedCount > 0) {
      warnings.push({
        code: "unsupported_columns",
        message: `${unsupportedCount} unsupported Todoist ${unsupportedCount === 1 ? "field has" : "fields have"} data that will not be imported.`
      });
    }
    const rawDate = values.date?.trim() ?? "";
    const dateMatch = /(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?/.exec(rawDate);
    const plannedDate = dateMatch?.[1] ?? null;
    const plannedTime = dateMatch?.[2] ?? null;
    const recurrence = parseTodoistRecurrence(rawDate, plannedDate);
    const looksRecurring = /\bevery\b|daily|weekly|monthly|yearly/i.test(rawDate);
    if (looksRecurring && !recurrence) {
      warnings.push({
        code: "recurrence_not_mapped",
        field: "date",
        message: "This Todoist recurrence is not deterministic enough to map automatically."
      });
    }
    if (plannedTime) {
      warnings.push({
        code: "planned_time_not_mapped",
        field: "date",
        message: "Todoist scheduled time is not mapped because Uredan planning uses a date only."
      });
    }
    if (rawDate && !plannedDate && !recurrence && !looksRecurring) {
      warnings.push({
        code: "date_not_mapped",
        field: "date",
        message: "This Todoist date is not in a supported deterministic format."
      });
    }

    const rawDeadline = values.deadline?.trim() ?? "";
    const deadlineMatch = /(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?/.exec(rawDeadline);
    if (rawDeadline && !deadlineMatch) {
      warnings.push({
        code: "deadline_not_mapped",
        field: "deadline",
        message: "This Todoist deadline is not in a supported deterministic format."
      });
    }
    if (nullable(values.responsible)) {
      warnings.push({
        code: "assignee_not_mapped",
        field: "responsible",
        message: "Todoist assignees are not part of Uredan and will not be imported."
      });
    }
    if (nullable(values.author)) {
      warnings.push({
        code: "owner_not_mapped",
        field: "author",
        message: "Todoist task authors are not part of Uredan and will not be imported."
      });
    }
    if (nullable(values.duration)) {
      warnings.push({
        code: "duration_not_mapped",
        field: "duration",
        message: "Todoist duration is not mapped by this import version."
      });
    }
    if (section) {
      warnings.push({
        code: "section_preserved_in_notes",
        field: "notes",
        message: "The Todoist section name will be preserved in Uredan Notes."
      });
    }
    if (indent >= 3) {
      warnings.push({
        code: "hierarchy_flattened",
        field: "indent",
        message: "A deeper Todoist subtask will be imported as a flat task."
      });
    }

    const draft: ParsedDraft = {
      origin: { fileName, line },
      row: {
        sourceId: nullable(values.id ?? values.task_id),
        title: extracted.title,
        notes: nullable(values.description),
        listName: projectName(fileName),
        placement: plannedDate ? { kind: "planned_day", date: plannedDate } : { kind: "none" },
        dueDate: deadlineMatch?.[1] ?? null,
        dueTime: deadlineMatch?.[2] ?? null,
        priority: todoistPriority(values.priority),
        completed: false,
        labelNames: extracted.labels,
        checklistTitles: [],
        recurrence,
        warnings
      }
    };
    if (section) appendNote(draft.row, `Todoist section: ${section}`);
    if (indent >= 3) appendNote(draft.row, `Todoist hierarchy depth: ${indent}`);
    drafts.push(draft);
    lastTask = draft;
    if (indent <= 1 || !Number.isFinite(indent)) parentTask = draft;
  }
  return drafts;
}

function assignRows(source: TaskImportSource, drafts: ParsedDraft[]): ParsedTaskImport {
  if (drafts.length === 0) {
    throw new TaskImportFileError("no_tasks", "The selected CSV does not contain any task rows.");
  }
  if (drafts.length > TASK_IMPORT_MAX_ROWS) {
    throw new TaskImportFileError(
      "too_many_rows",
      `An import can contain at most ${TASK_IMPORT_MAX_ROWS.toLocaleString("en")} tasks.`
    );
  }
  const origins: Record<number, TaskImportOrigin> = {};
  const rows = drafts.map((draft, index) => {
    const sourceRow = index + 1;
    origins[sourceRow] = draft.origin;
    return { sourceRow, ...draft.row };
  });
  return { source, rows, origins };
}

export function parseTaskImportCsv(input: {
  text: string;
  source: TaskImportSource;
  fileName: string;
  mapping?: GenericImportColumnMapping;
}): ParsedTaskImport {
  const fileName = sanitizeFileName(input.fileName);
  const table = tableFromRecords(parseCsv(input.text.replace(/^\uFEFF/, "")));
  const drafts =
    input.source === "generic_csv"
      ? parseGenericRows(table, fileName, input.mapping)
      : input.source === "uredan_csv"
        ? parseUredanRows(table, fileName)
        : parseTodoistRows(table, fileName);
  return assignRows(input.source, drafts);
}

export function inspectGenericTaskImportCsv(input: {
  text: string;
  fileName: string;
  sampleSize?: number;
}): GenericImportInspection {
  sanitizeFileName(input.fileName);
  const table = tableFromRecords(parseCsv(input.text.replace(/^\uFEFF/, "")));
  return {
    headers: table.headers,
    samples: table.rows.slice(0, input.sampleSize ?? 3)
  };
}

export async function inspectGenericTaskImportFile(input: {
  file: File;
  signal?: AbortSignal;
}): Promise<GenericImportInspection> {
  if (!input.file.name.toLowerCase().endsWith(".csv")) {
    throw new TaskImportFileError("invalid_file", "Choose a CSV file.");
  }
  if (input.file.size <= 0) {
    throw new TaskImportFileError("invalid_file", "The selected CSV is empty.");
  }
  if (input.file.size > TASK_IMPORT_MAX_BYTES) {
    throw new TaskImportFileError("too_large", "The selected file exceeds the 10 MiB limit.");
  }
  throwIfAborted(input.signal);
  const buffer = await input.file.arrayBuffer();
  throwIfAborted(input.signal);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    throw new TaskImportFileError("invalid_encoding", "CSV files must use UTF-8 encoding.");
  }
  return inspectGenericTaskImportCsv({
    text,
    fileName: input.file.name
  });
}

function bytesToHex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((value) => value.toString(16).padStart(2, "0")).join("");
}

async function sha256(bytes: ArrayBuffer): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new TaskImportFileError(
      "crypto_unavailable",
      "This browser cannot create the secure file fingerprint required for import."
    );
  }
  return bytesToHex(await globalThis.crypto.subtle.digest("SHA-256", bytes));
}

async function fingerprintFiles(buffers: readonly ArrayBuffer[]): Promise<string> {
  const digests = await Promise.all(buffers.map(sha256));
  if (digests.length === 1) return digests[0]!;
  const aggregate = new TextEncoder().encode(
    ["uredan-multi-file-import-v1", ...digests.sort()].join("\n")
  );
  return sha256(aggregate.buffer);
}

async function fingerprintGenericMapping(
  fileFingerprint: string,
  mapping: GenericImportColumnMapping
): Promise<string> {
  const stableMapping = Object.entries(mapping)
    .filter(
      (entry): entry is [GenericImportField, string] =>
        GENERIC_FIELD_NAMES.has(entry[0]) && entry[1].trim().length > 0
    )
    .map(([field, header]) => [field, normalizeHeader(header)] as const)
    .sort(([left], [right]) => left.localeCompare(right));
  const aggregate = new TextEncoder().encode(
    ["uredan-generic-csv-mapping-v2", fileFingerprint, JSON.stringify(stableMapping)].join("\n")
  );
  return sha256(aggregate.buffer);
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException("The file selection was cancelled.", "AbortError");
}

export async function prepareTaskImportFiles(input: {
  files: readonly File[];
  source: TaskImportSource;
  mapping?: GenericImportColumnMapping;
  signal?: AbortSignal;
}): Promise<PreparedTaskImport> {
  if (input.files.length === 0) {
    throw new TaskImportFileError("empty_selection", "Choose at least one CSV file.");
  }
  if (input.source !== "todoist_csv" && input.files.length !== 1) {
    throw new TaskImportFileError(
      "mixed_sources",
      `Choose one ${input.source === "generic_csv" ? "generic" : "Uredan"} CSV at a time.`
    );
  }
  if (input.files.some((file) => !file.name.toLowerCase().endsWith(".csv"))) {
    throw new TaskImportFileError("invalid_file", "Choose CSV files only.");
  }
  const fileSizeBytes = input.files.reduce((total, file) => total + file.size, 0);
  if (fileSizeBytes <= 0) {
    throw new TaskImportFileError("invalid_file", "The selected CSV is empty.");
  }
  if (fileSizeBytes > TASK_IMPORT_MAX_BYTES) {
    throw new TaskImportFileError("too_large", "The selected files exceed the 10 MiB limit.");
  }

  throwIfAborted(input.signal);
  const buffers = await Promise.all(input.files.map((file) => file.arrayBuffer()));
  throwIfAborted(input.signal);
  let texts: string[];
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    texts = buffers.map((buffer) => decoder.decode(buffer));
  } catch {
    throw new TaskImportFileError("invalid_encoding", "CSV files must use UTF-8 encoding.");
  }

  const drafts: ParsedDraft[] = [];
  for (let index = 0; index < texts.length; index += 1) {
    throwIfAborted(input.signal);
    const fileName = sanitizeFileName(input.files[index]!.name);
    const table = tableFromRecords(parseCsv(texts[index]!.replace(/^\uFEFF/, "")));
    const fileDrafts =
      input.source === "generic_csv"
        ? parseGenericRows(table, fileName, input.mapping)
        : input.source === "uredan_csv"
          ? parseUredanRows(table, fileName)
          : parseTodoistRows(table, fileName);
    drafts.push(...fileDrafts);
    if (drafts.length > TASK_IMPORT_MAX_ROWS) {
      throw new TaskImportFileError(
        "too_many_rows",
        `An import can contain at most ${TASK_IMPORT_MAX_ROWS.toLocaleString("en")} tasks.`
      );
    }
  }

  const parsed = assignRows(input.source, drafts);
  if (
    new TextEncoder().encode(JSON.stringify(parsed.rows)).byteLength >
    TASK_IMPORT_MAX_NORMALIZED_BYTES
  ) {
    throw new TaskImportFileError(
      "preview_too_large",
      "The mapped preview exceeds the secure 4 MiB online request limit. Split the import into smaller files."
    );
  }
  const fileFingerprint = await fingerprintFiles(buffers);
  const sourceFingerprint =
    input.source === "generic_csv"
      ? await fingerprintGenericMapping(
          fileFingerprint,
          validateGenericMapping(
            tableFromRecords(parseCsv(texts[0]!.replace(/^\uFEFF/, ""))),
            input.mapping
          )
        )
      : fileFingerprint;
  throwIfAborted(input.signal);
  return {
    ...parsed,
    sourceFingerprint,
    fileSizeBytes,
    mappingVersion: input.source === "generic_csv" ? "v2" : "v1",
    displayName:
      input.files.length === 1
        ? sanitizeFileName(input.files[0]!.name)
        : `${input.files.length} Todoist CSV files`
  };
}
