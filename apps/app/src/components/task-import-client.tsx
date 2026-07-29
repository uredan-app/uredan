"use client";

import {
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  InlineError,
  buttonVariants,
  cn
} from "@uredan/ui";
import {
  AlertTriangleIcon,
  ArrowLeftIcon,
  CheckCircle2Icon,
  FileSpreadsheetIcon,
  LoaderCircleIcon,
  RotateCcwIcon,
  XIcon
} from "lucide-react";
import Link from "next/link";
import {
  type ChangeEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from "react";

import { errorMessage } from "@/lib/error-message";
import {
  GenericImportMapping,
  suggestGenericImportMapping
} from "@/components/generic-import-mapping";
import { RouteQuickAdd, type RouteQuickAddProps } from "@/components/route-quick-add";
import {
  UREDAN_IMPORT_TEMPLATE,
  TASK_IMPORT_MAX_BYTES,
  TASK_IMPORT_MAX_ROWS,
  inspectGenericTaskImportFile,
  prepareTaskImportFiles,
  type GenericImportColumnMapping,
  type GenericImportInspection,
  type PreparedTaskImport,
  type TaskImportCandidateRow,
  type TaskImportOrigin,
  type TaskImportSource,
  type TaskImportWarning
} from "@/lib/task-import-csv";
import {
  createConfirmedImportRollbackIdempotencyKey,
  resolveImportRollbackIdempotencyKey
} from "@/lib/task-import-rollback-key";

type ImportNameMapping =
  { kind: "new"; name: string } | { kind: "matched"; id: string; name: string };

type ImportPreviewValidRow = {
  status: "valid";
  sourceRow: number;
  row: TaskImportCandidateRow;
  list: ImportNameMapping | null;
  labels: ImportNameMapping[];
  warnings: TaskImportWarning[];
};

type ImportPreviewInvalidRow = {
  status: "invalid";
  sourceRow: number;
  issues: Array<{ path: string; message: string }>;
};

type ImportPreviewRow = ImportPreviewValidRow | ImportPreviewInvalidRow;

type ImportPreview = {
  batchId: string;
  source: TaskImportSource;
  sourceFingerprint: string;
  mappingVersion: "v1" | "v2";
  previewFingerprint: string;
  rows: ImportPreviewRow[];
  totals: {
    tasks: number;
    invalidRows: number;
    completedTasks: number;
    checklistItems: number;
    newLists: number;
    matchedLists: number;
    newLabels: number;
    matchedLabels: number;
  };
  hasBlockingErrors: boolean;
};

type ImportBatch = {
  id: string;
  source: TaskImportSource;
  sourceFingerprint: string;
  mappingVersion: string;
  previewVersion: number;
  previewFingerprint: string;
  taskCount: number;
  blockingErrorCount: number;
  status:
    "preview_ready" | "committing" | "committed" | "cancelled" | "rolling_back" | "rolled_back";
  commitAttempt: { idempotencyKey: string; fingerprint: string } | null;
  committed: {
    tasks: Array<{ taskId: string; initialVersion: number }>;
    createdListIds: string[];
    createdLabelIds: string[];
  } | null;
  rollbackAttempt: { idempotencyKey: string; fingerprint: string } | null;
};

type ImportOperationKeys = {
  batchId: string;
  preview: string;
  commit: string;
  cancel: string;
  rollback: string;
  rollbackConfirmed: string | null;
};

type PreviewAttempt = {
  prepared: PreparedTaskImport;
  keys: ImportOperationKeys;
};

type GenericMappingDraft = {
  file: File;
  inspection: GenericImportInspection;
  mapping: GenericImportColumnMapping;
};

type ImportStage = "choose" | "review" | "result";
type PendingOperation = "preparing" | "preview" | "commit" | "cancel" | "status" | "rollback";

const PREVIEW_PAGE_SIZE = 50;
const templateHref = `data:text/csv;charset=utf-8,${encodeURIComponent(UREDAN_IMPORT_TEMPLATE)}`;

function subscribeOnline(callback: () => void): () => void {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}

function getOnlineSnapshot(): boolean {
  return navigator.onLine;
}

function getOnlineServerSnapshot(): true {
  return true;
}

function createOperationKeys(): ImportOperationKeys {
  if (!globalThis.crypto?.randomUUID) {
    throw new Error("This browser cannot create the secure import identifiers Uredan requires.");
  }
  return {
    batchId: globalThis.crypto.randomUUID(),
    preview: globalThis.crypto.randomUUID(),
    commit: globalThis.crypto.randomUUID(),
    cancel: globalThis.crypto.randomUUID(),
    rollback: globalThis.crypto.randomUUID(),
    rollbackConfirmed: null
  };
}

function restoredOperationKeys(batch: ImportBatch): ImportOperationKeys {
  if (!globalThis.crypto?.randomUUID) {
    throw new Error("This browser cannot create the secure import identifiers Uredan requires.");
  }
  return {
    batchId: batch.id,
    preview: globalThis.crypto.randomUUID(),
    commit: batch.commitAttempt?.idempotencyKey ?? globalThis.crypto.randomUUID(),
    cancel: globalThis.crypto.randomUUID(),
    rollback: batch.rollbackAttempt?.idempotencyKey ?? globalThis.crypto.randomUUID(),
    rollbackConfirmed: batch.rollbackAttempt?.idempotencyKey ?? null
  };
}

function batchUrl(batchId: string, suffix = ""): string {
  return `/api/task-system/imports/${encodeURIComponent(batchId)}${suffix}`;
}

function replaceBatchQuery(batchId: string | null): void {
  const url = new URL(window.location.href);
  if (batchId) url.searchParams.set("batch", batchId);
  else url.searchParams.delete("batch");
  window.history.replaceState(window.history.state, "", url);
}

function responseError(payload: unknown, fallback: string): string {
  if (typeof payload !== "object" || payload === null) return fallback;
  const record = payload as Record<string, unknown>;
  if (typeof record.error === "string" && record.error.trim()) return record.error;
  if (typeof record.message === "string" && record.message.trim()) return record.message;
  return fallback;
}

async function readJson<T>(response: Response, fallback: string): Promise<T> {
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    if (!response.ok) throw new Error(fallback);
  }
  if (!response.ok) throw new Error(responseError(payload, fallback));
  return payload as T;
}

function stageLabel(stage: ImportStage): string {
  if (stage === "choose") return "Choose file";
  if (stage === "review") return "Review";
  return "Result";
}

function importSourceLabel(source: TaskImportSource): string {
  if (source === "generic_csv") return "Generic CSV";
  if (source === "todoist_csv") return "Todoist CSV";
  return "Uredan CSV";
}

function StageProgress({ stage }: { stage: ImportStage }) {
  const stages: ImportStage[] = ["choose", "review", "result"];
  const current = stages.indexOf(stage);
  return (
    <ol aria-label="Import progress" className="grid grid-cols-3 gap-2">
      {stages.map((item, index) => (
        <li
          key={item}
          aria-current={item === stage ? "step" : undefined}
          className={cn(
            "flex min-w-0 items-center gap-2 border-t-2 pt-2 text-xs font-medium sm:text-sm",
            index <= current
              ? "border-foreground text-foreground"
              : "border-border text-muted-foreground"
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              "grid size-5 shrink-0 place-content-center rounded-full text-[0.6875rem]",
              index < current
                ? "bg-primary text-primary-foreground"
                : index === current
                  ? "border border-foreground bg-background"
                  : "border border-border bg-background"
            )}
          >
            {index < current ? <CheckCircle2Icon className="size-3.5" /> : index + 1}
          </span>
          <span className="truncate">{stageLabel(item)}</span>
        </li>
      ))}
    </ol>
  );
}

function Spinner() {
  return (
    <span aria-hidden="true" className="inline-flex animate-spin motion-reduce:animate-none">
      <LoaderCircleIcon className="size-4" />
    </span>
  );
}

function Stat({
  label,
  value,
  tone = "default"
}: {
  label: string;
  value: ReactNode;
  tone?: "default" | "danger";
}) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-card px-3 py-3 text-card-foreground">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "mt-1 text-xl font-semibold tabular-nums",
          tone === "danger" ? "text-error-foreground" : "text-foreground"
        )}
      >
        {value}
      </dd>
    </div>
  );
}

function originLabel(origin: TaskImportOrigin | undefined, sourceRow: number): string {
  return origin ? `${origin.fileName}, row ${origin.line}` : `Source row ${sourceRow}`;
}

function placementLabel(row: TaskImportCandidateRow): string {
  if (row.placement.kind === "planned_day") return `Planned ${row.placement.date}`;
  if (row.placement.kind === "weekly_backlog") {
    return `Backlog week of ${row.placement.weekStart}`;
  }
  return "Unscheduled";
}

function firstBlockingPreviewPage(rows: readonly ImportPreviewRow[]): number {
  let attentionIndex = 0;
  for (const row of rows) {
    const needsAttention =
      row.status === "invalid" || (row.status === "valid" && row.warnings.length > 0);
    if (!needsAttention) continue;
    if (row.status === "invalid") return Math.floor(attentionIndex / PREVIEW_PAGE_SIZE);
    attentionIndex += 1;
  }
  return 0;
}

function PreviewRowCard({
  item,
  origin,
  firstBlocking
}: {
  item: ImportPreviewRow;
  origin?: TaskImportOrigin;
  firstBlocking: boolean;
}) {
  if (item.status === "invalid") {
    return (
      <article
        id={`import-row-${item.sourceRow}`}
        tabIndex={firstBlocking ? -1 : undefined}
        data-first-blocking={firstBlocking || undefined}
        className="rounded-lg border border-error-border bg-error-surface p-4 text-error-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-medium">Invalid task row</h3>
          <Badge variant="destructive">{originLabel(origin, item.sourceRow)}</Badge>
        </div>
        <ul className="mt-3 space-y-2 text-sm">
          {item.issues.map((issue, index) => (
            <li key={`${issue.path}:${index}`}>
              <span className="font-medium">{issue.path}:</span> {issue.message}
            </li>
          ))}
        </ul>
      </article>
    );
  }

  const due = item.row.dueDate
    ? `Due ${item.row.dueDate}${item.row.dueTime ? ` at ${item.row.dueTime}` : ""}`
    : "No due date";
  return (
    <article
      id={`import-row-${item.sourceRow}`}
      className="rounded-lg border border-border bg-card p-4 text-card-foreground"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="break-words font-medium text-foreground">{item.row.title}</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {originLabel(origin, item.sourceRow)}
          </p>
        </div>
        <Badge variant={item.warnings.length > 0 ? "outline" : "muted"}>
          {item.warnings.length > 0
            ? `${item.warnings.length} warning${item.warnings.length === 1 ? "" : "s"}`
            : "Ready"}
        </Badge>
      </div>
      <dl className="mt-3 grid gap-x-4 gap-y-2 text-sm text-muted-foreground sm:grid-cols-2">
        <div>
          <dt className="sr-only">List</dt>
          <dd>
            {item.list
              ? `${item.list.name} (${item.list.kind === "new" ? "new List" : "matched List"})`
              : "Braindump"}
          </dd>
        </div>
        <div>
          <dt className="sr-only">Placement</dt>
          <dd>{placementLabel(item.row)}</dd>
        </div>
        <div>
          <dt className="sr-only">Due date</dt>
          <dd>{due}</dd>
        </div>
        <div>
          <dt className="sr-only">Priority</dt>
          <dd>{item.row.priority === "none" ? "No priority" : `${item.row.priority} priority`}</dd>
        </div>
        {item.labels.length > 0 ? (
          <div className="sm:col-span-2">
            <dt className="sr-only">Labels</dt>
            <dd>Labels: {item.labels.map(({ name }) => name).join(", ")}</dd>
          </div>
        ) : null}
        {item.row.checklistTitles.length > 0 ? (
          <div className="sm:col-span-2">
            <dt className="sr-only">Checklist</dt>
            <dd>
              {item.row.checklistTitles.length} checklist{" "}
              {item.row.checklistTitles.length === 1 ? "item" : "items"}
            </dd>
          </div>
        ) : null}
      </dl>
      {item.warnings.length > 0 ? (
        <ul className="mt-3 space-y-1.5 border-t border-warning-border pt-3 text-sm text-warning-foreground">
          {item.warnings.map((warning, index) => (
            <li key={`${warning.code}:${index}`} className="flex gap-2">
              <AlertTriangleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span>{warning.message}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}

export type TaskImportClientProps = {
  canWrite: boolean;
  initialBatchId?: string | null;
  quickAdd: RouteQuickAddProps;
};

export function TaskImportClient({
  canWrite,
  initialBatchId = null,
  quickAdd
}: TaskImportClientProps) {
  const online = useSyncExternalStore(subscribeOnline, getOnlineSnapshot, getOnlineServerSnapshot);
  const [stage, setStage] = useState<ImportStage>(initialBatchId ? "result" : "choose");
  const [source, setSource] = useState<TaskImportSource>("uredan_csv");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [batch, setBatch] = useState<ImportBatch | null>(null);
  const [origins, setOrigins] = useState<Readonly<Record<number, TaskImportOrigin>>>({});
  const [keys, setKeys] = useState<ImportOperationKeys | null>(null);
  const [previewAttempt, setPreviewAttempt] = useState<PreviewAttempt | null>(null);
  const [genericMappingDraft, setGenericMappingDraft] = useState<GenericMappingDraft | null>(null);
  const [pending, setPending] = useState<PendingOperation | null>(initialBatchId ? "status" : null);
  const [error, setError] = useState<string | null>(null);
  const [commitFailure, setCommitFailure] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [previewPage, setPreviewPage] = useState(0);
  const [rollbackDialogOpen, setRollbackDialogOpen] = useState(false);
  const [editedTaskIds, setEditedTaskIds] = useState<string[]>([]);
  const abortControllerRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const chooseHeadingRef = useRef<HTMLHeadingElement>(null);
  const reviewHeadingRef = useRef<HTMLHeadingElement>(null);
  const resultHeadingRef = useRef<HTMLHeadingElement>(null);
  const resultActionRef = useRef<HTMLAnchorElement>(null);
  const previewPageStatusRef = useRef<HTMLParagraphElement>(null);
  const commitFailureRef = useRef<HTMLHeadingElement>(null);
  const previousStageRef = useRef<ImportStage | null>(null);
  const previousPreviewPageRef = useRef(previewPage);
  const previousResultStatusRef = useRef<ImportBatch["status"] | null>(null);
  const focusedCommittedBatchRef = useRef<string | null>(null);

  useEffect(() => {
    const stageChanged = previousStageRef.current !== stage;
    const previewPageChanged = previousPreviewPageRef.current !== previewPage;
    const resultStatusChanged = previousResultStatusRef.current !== (batch?.status ?? null);
    previousStageRef.current = stage;
    previousPreviewPageRef.current = previewPage;
    previousResultStatusRef.current = batch?.status ?? null;

    const frame = window.requestAnimationFrame(() => {
      if (stage === "review" && stageChanged && preview?.hasBlockingErrors) {
        const firstBlocking = document.querySelector<HTMLElement>("[data-first-blocking]");
        if (firstBlocking) {
          firstBlocking.focus();
          return;
        }
      }
      if (
        stage === "result" &&
        batch?.status === "committed" &&
        focusedCommittedBatchRef.current !== batch.id
      ) {
        const action = resultActionRef.current;
        if (action) {
          focusedCommittedBatchRef.current = batch.id;
          action.focus();
          return;
        }
      }
      if (stage === "review" && !stageChanged && previewPageChanged) {
        (previewPageStatusRef.current ?? reviewHeadingRef.current)?.focus();
        return;
      }
      if (!stageChanged && !(stage === "result" && resultStatusChanged)) return;
      if (stage === "choose") chooseHeadingRef.current?.focus();
      else if (stage === "review") reviewHeadingRef.current?.focus();
      else resultHeadingRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [batch?.id, batch?.status, preview?.hasBlockingErrors, previewPage, stage]);

  useEffect(() => {
    if (!commitFailure) return;
    const frame = window.requestAnimationFrame(() => commitFailureRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [commitFailure]);

  useEffect(() => {
    if (!initialBatchId) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(batchUrl(initialBatchId), {
          method: "GET",
          signal: controller.signal
        });
        const payload = await readJson<{ batch: ImportBatch }>(
          response,
          "The import status could not be loaded."
        );
        const restoredBatch = payload.batch;
        setBatch(restoredBatch);
        setKeys(restoredOperationKeys(restoredBatch));
        if (restoredBatch.status === "preview_ready") setStage("review");
        else if (restoredBatch.status === "cancelled") {
          setNotice("That staged import was cancelled.");
          replaceBatchQuery(null);
          setStage("choose");
        } else {
          setStage("result");
        }
      } catch (statusError) {
        if (controller.signal.aborted) return;
        setError(errorMessage(statusError, "The import status could not be loaded."));
        setStage("result");
      } finally {
        if (!controller.signal.aborted) setPending(null);
      }
    })();
    return () => controller.abort();
  }, [initialBatchId]);

  const warningCount = useMemo(
    () =>
      preview?.rows.reduce(
        (total, row) => total + (row.status === "valid" ? row.warnings.length : 0),
        0
      ) ?? null,
    [preview]
  );
  const visibleRows = useMemo(() => {
    if (!preview) return [];
    return attentionOnly
      ? preview.rows.filter(
          (row) => row.status === "invalid" || (row.status === "valid" && row.warnings.length > 0)
        )
      : preview.rows;
  }, [attentionOnly, preview]);
  const pageCount = Math.max(1, Math.ceil(visibleRows.length / PREVIEW_PAGE_SIZE));
  const pagedRows = visibleRows.slice(
    previewPage * PREVIEW_PAGE_SIZE,
    previewPage * PREVIEW_PAGE_SIZE + PREVIEW_PAGE_SIZE
  );
  const readOnly = !canWrite;
  const mutationDisabled = readOnly || !online || pending !== null;

  async function submitPreview(attempt: PreviewAttempt): Promise<void> {
    setPending("preview");
    setError(null);
    setCommitFailure(false);
    setNotice(null);
    const controller = new AbortController();
    abortControllerRef.current = controller;
    try {
      const response = await fetch("/api/task-system/imports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          idempotencyKey: attempt.keys.preview,
          batchId: attempt.keys.batchId,
          source: attempt.prepared.source,
          sourceFingerprint: attempt.prepared.sourceFingerprint,
          mappingVersion: attempt.prepared.mappingVersion,
          fileSizeBytes: attempt.prepared.fileSizeBytes,
          rows: attempt.prepared.rows
        }),
        signal: controller.signal
      });
      const payload = await readJson<{ preview: ImportPreview; batch: ImportBatch }>(
        response,
        "The file could not be previewed."
      );
      const reviewReady = payload.batch.status === "preview_ready";
      setPreview(reviewReady ? payload.preview : null);
      setBatch(payload.batch);
      setKeys(attempt.keys);
      setOrigins(reviewReady ? attempt.prepared.origins : {});
      setPreviewAttempt(null);
      setPreviewPage(firstBlockingPreviewPage(payload.preview.rows));
      setAttentionOnly(payload.preview.hasBlockingErrors);
      replaceBatchQuery(payload.batch.id);
      setStage(reviewReady ? "review" : "result");
    } catch (previewError) {
      if (controller.signal.aborted) return;
      setError(errorMessage(previewError, "The file could not be previewed."));
    } finally {
      if (abortControllerRef.current === controller) abortControllerRef.current = null;
      if (!controller.signal.aborted) setPending(null);
    }
  }

  async function chooseFiles(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (files.length === 0 || mutationDisabled) return;
    setPending("preparing");
    setError(null);
    setNotice(null);
    const controller = new AbortController();
    abortControllerRef.current = controller;
    try {
      if (source === "generic_csv") {
        if (files.length !== 1) {
          throw new Error("Choose one generic CSV at a time.");
        }
        const inspection = await inspectGenericTaskImportFile({
          file: files[0]!,
          signal: controller.signal
        });
        setGenericMappingDraft({
          file: files[0]!,
          inspection,
          mapping: suggestGenericImportMapping(inspection.headers)
        });
        if (abortControllerRef.current === controller) abortControllerRef.current = null;
        setPending(null);
        return;
      }
      const nextKeys = createOperationKeys();
      const prepared = await prepareTaskImportFiles({
        files,
        source,
        signal: controller.signal
      });
      const attempt = { prepared, keys: nextKeys };
      setPreviewAttempt(attempt);
      if (abortControllerRef.current === controller) abortControllerRef.current = null;
      setPending(null);
      await submitPreview(attempt);
    } catch (prepareError) {
      if (controller.signal.aborted) return;
      setError(errorMessage(prepareError, "The selected file could not be read."));
      setPending(null);
      if (abortControllerRef.current === controller) abortControllerRef.current = null;
    }
  }

  async function submitGenericMapping(): Promise<void> {
    if (!genericMappingDraft?.mapping.title || mutationDisabled) return;
    setPending("preparing");
    setError(null);
    setNotice(null);
    const controller = new AbortController();
    abortControllerRef.current = controller;
    try {
      const nextKeys = createOperationKeys();
      const prepared = await prepareTaskImportFiles({
        files: [genericMappingDraft.file],
        source: "generic_csv",
        mapping: genericMappingDraft.mapping,
        signal: controller.signal
      });
      const attempt = { prepared, keys: nextKeys };
      setPreviewAttempt(attempt);
      setGenericMappingDraft(null);
      if (abortControllerRef.current === controller) abortControllerRef.current = null;
      setPending(null);
      await submitPreview(attempt);
    } catch (prepareError) {
      if (controller.signal.aborted) return;
      setError(errorMessage(prepareError, "The selected file could not be mapped."));
      setPending(null);
      if (abortControllerRef.current === controller) abortControllerRef.current = null;
    }
  }

  function cancelPreparing(): void {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setPending(null);
    setPreviewAttempt(null);
    setGenericMappingDraft(null);
    setNotice("File selection cancelled. Nothing was uploaded.");
    window.setTimeout(() => fileInputRef.current?.focus(), 0);
  }

  async function retryPreview(): Promise<void> {
    if (!previewAttempt || mutationDisabled) return;
    await submitPreview(previewAttempt);
  }

  async function commitImport(): Promise<void> {
    if (
      !batch ||
      !keys ||
      batch.blockingErrorCount > 0 ||
      mutationDisabled ||
      (batch.status !== "preview_ready" && batch.status !== "committing")
    ) {
      return;
    }
    setPending("commit");
    setError(null);
    setCommitFailure(false);
    try {
      const response = await fetch(batchUrl(batch.id, "/commit"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          expectedPreviewVersion: batch.previewVersion,
          idempotencyKey: batch.commitAttempt?.idempotencyKey ?? keys.commit
        })
      });
      const payload = await readJson<{ batch: ImportBatch }>(
        response,
        "The import could not be committed."
      );
      setBatch(payload.batch);
      setKeys((current) =>
        current
          ? {
              ...current,
              commit: payload.batch.commitAttempt?.idempotencyKey ?? current.commit
            }
          : restoredOperationKeys(payload.batch)
      );
      setPreview(null);
      setOrigins({});
      setStage("result");
    } catch (commitError) {
      setError(errorMessage(commitError, "The import could not be committed."));
      setCommitFailure(true);
    } finally {
      setPending(null);
    }
  }

  async function cancelStagedImport(): Promise<void> {
    if (!batch || !keys || mutationDisabled || batch.status !== "preview_ready") return;
    setPending("cancel");
    setError(null);
    try {
      const response = await fetch(batchUrl(batch.id), {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          expectedPreviewVersion: batch.previewVersion,
          idempotencyKey: keys.cancel
        })
      });
      await readJson<{ batch: ImportBatch }>(response, "The staged import could not be cancelled.");
      const referrer = document.referrer ? new URL(document.referrer) : null;
      if (
        referrer?.origin === window.location.origin &&
        (referrer.pathname === "/tasks" || referrer.pathname.startsWith("/tasks/"))
      ) {
        window.history.back();
      } else {
        window.location.assign("/tasks/all");
      }
    } catch (cancelError) {
      setError(errorMessage(cancelError, "The staged import could not be cancelled."));
    } finally {
      setPending(null);
    }
  }

  async function refreshStatus(): Promise<void> {
    if (!batch || pending) return;
    setPending("status");
    setError(null);
    try {
      const response = await fetch(batchUrl(batch.id));
      const payload = await readJson<{ batch: ImportBatch }>(
        response,
        "The import status could not be refreshed."
      );
      setBatch(payload.batch);
      setKeys((current) => current ?? restoredOperationKeys(payload.batch));
      setCommitFailure(false);
      if (payload.batch.status === "preview_ready") setStage("review");
      else setStage("result");
    } catch (statusError) {
      setError(errorMessage(statusError, "The import status could not be refreshed."));
    } finally {
      setPending(null);
    }
  }

  async function requestRollback(confirmEditedTasks: boolean): Promise<void> {
    if (!batch || !keys || mutationDisabled || batch.status !== "committed") return;
    setPending("rollback");
    setError(null);
    try {
      const rollbackKey = resolveImportRollbackIdempotencyKey({
        confirmEditedTasks,
        rollbackAttemptKey: batch.rollbackAttempt?.idempotencyKey ?? null,
        probeKey: keys.rollback,
        confirmedKey: keys.rollbackConfirmed
      });
      const response = await fetch(batchUrl(batch.id, "/rollback"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          idempotencyKey: rollbackKey.idempotencyKey,
          confirmEditedTasks
        })
      });
      const payload = await readJson<{
        result:
          | { kind: "needs_confirmation"; batch: ImportBatch; editedTaskIds: string[] }
          | { kind: "rolled_back"; batch: ImportBatch; replayed: boolean };
      }>(response, "The import could not be undone.");
      setBatch(payload.result.batch);
      if (payload.result.kind === "needs_confirmation") {
        if (!globalThis.crypto?.randomUUID) {
          throw new Error(
            "This browser cannot create the secure import identifiers Uredan requires."
          );
        }
        const confirmedKey =
          keys.rollbackConfirmed ??
          createConfirmedImportRollbackIdempotencyKey(keys.rollback, () =>
            globalThis.crypto.randomUUID()
          );
        setKeys((current) => {
          if (!current || current.rollbackConfirmed) return current;
          return {
            ...current,
            rollbackConfirmed: confirmedKey
          };
        });
        setEditedTaskIds(payload.result.editedTaskIds);
        setRollbackDialogOpen(true);
      } else {
        setEditedTaskIds([]);
        setRollbackDialogOpen(false);
        setNotice("Import undone. Imported tasks were moved to Trash.");
      }
    } catch (rollbackError) {
      setError(errorMessage(rollbackError, "The import could not be undone."));
    } finally {
      setPending(null);
    }
  }

  function startAnotherImport(): void {
    setStage("choose");
    setPreview(null);
    setBatch(null);
    setKeys(null);
    setPreviewAttempt(null);
    setGenericMappingDraft(null);
    setOrigins({});
    setError(null);
    setCommitFailure(false);
    setNotice(null);
    replaceBatchQuery(null);
    window.setTimeout(() => fileInputRef.current?.focus(), 0);
  }

  function focusFirstBlockingRow(): void {
    if (!preview) return;
    setAttentionOnly(true);
    setPreviewPage(firstBlockingPreviewPage(preview.rows));
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        document.querySelector<HTMLElement>("[data-first-blocking]")?.focus();
      });
    });
  }

  return (
    <main data-task-import className="uredan-app-canvas min-h-dvh text-foreground">
      <div className="mx-auto max-w-5xl pb-[max(7rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[max(1.5rem,env(safe-area-inset-top))] sm:pb-16 sm:pl-[max(1.5rem,env(safe-area-inset-left))] sm:pr-[max(1.5rem,env(safe-area-inset-right))] sm:pt-[max(2.5rem,env(safe-area-inset-top))]">
        <div className="flex items-center justify-between gap-3">
          <Link
            href="/tasks/all"
            className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "-ml-2")}
          >
            <ArrowLeftIcon />
            Back to Tasks
          </Link>
          <RouteQuickAdd {...quickAdd} />
        </div>

        <header className="mt-6 max-w-2xl">
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
            Task library
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">Import tasks</h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            Map a generic CSV or preview a Uredan or Todoist CSV before anything becomes visible in
            your task library.
          </p>
        </header>

        <div className="mt-8">
          <StageProgress stage={stage} />
        </div>

        {!online ? (
          <div
            role="status"
            className="mt-6 rounded-lg border border-warning-border bg-warning-surface px-4 py-3 text-sm text-warning-foreground"
          >
            Import needs a connection so Uredan can validate and commit the complete batch. Your
            existing preview remains safe.
          </div>
        ) : null}
        {readOnly ? (
          <div
            role="status"
            className="mt-6 rounded-lg border border-border bg-card px-4 py-3 text-sm text-card-foreground"
          >
            Import is read-only right now. Existing results remain available, but choosing,
            committing, cancelling, and undoing are disabled until write access returns.
          </div>
        ) : null}
        {notice ? (
          <p
            role="status"
            className="mt-6 rounded-lg border border-border bg-card px-4 py-3 text-sm text-card-foreground"
          >
            {notice}
          </p>
        ) : null}
        {error ? <InlineError className="mt-6">{error}</InlineError> : null}
        {commitFailure && batch ? (
          <section
            aria-labelledby="commit-failure-heading"
            className="mt-6 rounded-lg border border-error-border bg-error-surface p-4 text-error-foreground"
          >
            <h2
              ref={commitFailureRef}
              id="commit-failure-heading"
              tabIndex={-1}
              className="rounded-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Import was not confirmed
            </h2>
            <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
              <div>
                <dt className="font-medium">Phase</dt>
                <dd>Publish preview</dd>
              </div>
              <div>
                <dt className="font-medium">Source</dt>
                <dd>{importSourceLabel(batch.source)}</dd>
              </div>
              <div>
                <dt className="font-medium">Batch</dt>
                <dd>
                  {batch.taskCount.toLocaleString("en")} {batch.taskCount === 1 ? "task" : "tasks"}
                </dd>
              </div>
            </dl>
            <p className="mt-3 text-sm leading-6">
              Uredan publishes the complete batch or none of it, so a partial set cannot appear.
              Your validated preview remains safe. Checking status or retrying reuses the same
              import identity.
            </p>
            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              <Button
                type="button"
                variant="outline"
                disabled={pending !== null || !online}
                onClick={() => void refreshStatus()}
              >
                Check server status
              </Button>
              <Button
                type="button"
                disabled={
                  mutationDisabled ||
                  (batch.status !== "preview_ready" && batch.status !== "committing")
                }
                onClick={() => void commitImport()}
              >
                Retry import
              </Button>
            </div>
          </section>
        ) : null}

        {stage === "choose" ? (
          <section aria-labelledby="choose-heading" className="mt-8">
            <div
              data-import-surface="card"
              className="rounded-xl border border-border bg-card p-5 text-card-foreground sm:p-6"
            >
              <div className="flex items-start gap-3">
                <span className="grid size-10 shrink-0 place-content-center rounded-lg bg-muted">
                  <FileSpreadsheetIcon
                    aria-hidden="true"
                    className="size-5 text-muted-foreground"
                  />
                </span>
                <div>
                  <h2
                    ref={chooseHeadingRef}
                    id="choose-heading"
                    tabIndex={-1}
                    className="rounded-sm text-lg font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Choose a source
                  </h2>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">
                    Files are parsed on this device, then normalized rows are sent to Uredan for an
                    owner-scoped preview. Uredan never logs task content.
                  </p>
                </div>
              </div>

              <fieldset className="mt-6">
                <legend className="text-sm font-medium text-foreground">CSV format</legend>
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  <label
                    className={cn(
                      "flex min-h-11 cursor-pointer gap-3 rounded-lg border p-4",
                      source === "generic_csv"
                        ? "border-border-strong bg-accent"
                        : "border-border bg-background",
                      mutationDisabled && "cursor-not-allowed opacity-60"
                    )}
                  >
                    <input
                      type="radio"
                      name="import-source"
                      value="generic_csv"
                      checked={source === "generic_csv"}
                      disabled={mutationDisabled}
                      onChange={() => {
                        setSource("generic_csv");
                        setGenericMappingDraft(null);
                        setError(null);
                      }}
                      className="mt-1 size-4 accent-primary"
                    />
                    <span>
                      <span className="block text-sm font-medium">Generic CSV</span>
                      <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                        Map your own headings to supported Uredan fields.
                      </span>
                    </span>
                  </label>
                  <label
                    className={cn(
                      "flex min-h-11 cursor-pointer gap-3 rounded-lg border p-4",
                      source === "uredan_csv"
                        ? "border-border-strong bg-accent"
                        : "border-border bg-background",
                      mutationDisabled && "cursor-not-allowed opacity-60"
                    )}
                  >
                    <input
                      type="radio"
                      name="import-source"
                      value="uredan_csv"
                      checked={source === "uredan_csv"}
                      disabled={mutationDisabled}
                      onChange={() => {
                        setSource("uredan_csv");
                        setGenericMappingDraft(null);
                        setError(null);
                      }}
                      className="mt-1 size-4 accent-primary"
                    />
                    <span>
                      <span className="block text-sm font-medium">Uredan CSV</span>
                      <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                        One file using Uredan&apos;s documented field names.
                      </span>
                    </span>
                  </label>
                  <label
                    className={cn(
                      "flex min-h-11 cursor-pointer gap-3 rounded-lg border p-4",
                      source === "todoist_csv"
                        ? "border-border-strong bg-accent"
                        : "border-border bg-background",
                      mutationDisabled && "cursor-not-allowed opacity-60"
                    )}
                  >
                    <input
                      type="radio"
                      name="import-source"
                      value="todoist_csv"
                      checked={source === "todoist_csv"}
                      disabled={mutationDisabled}
                      onChange={() => {
                        setSource("todoist_csv");
                        setGenericMappingDraft(null);
                        setError(null);
                      }}
                      className="mt-1 size-4 accent-primary"
                    />
                    <span>
                      <span className="block text-sm font-medium">Todoist CSV</span>
                      <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                        One or more exported project files. Each project becomes a List.
                      </span>
                    </span>
                  </label>
                </div>
              </fieldset>

              <div className="mt-6">
                <label htmlFor="task-import-files" className="text-sm font-medium text-foreground">
                  CSV {source === "todoist_csv" ? "files" : "file"}
                </label>
                <input
                  ref={fileInputRef}
                  id="task-import-files"
                  type="file"
                  accept=".csv,text/csv"
                  multiple={source === "todoist_csv"}
                  disabled={mutationDisabled}
                  onChange={(event) => void chooseFiles(event)}
                  className="mt-2 block min-h-11 w-full cursor-pointer rounded-md border border-input bg-background text-sm text-foreground file:mr-3 file:min-h-11 file:border-0 file:border-r file:border-border file:bg-muted file:px-4 file:text-sm file:font-medium file:text-foreground hover:file:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                />
                <p className="mt-2 text-xs leading-5 text-muted-foreground">
                  UTF-8 CSV only. Up to {TASK_IMPORT_MAX_ROWS.toLocaleString("en")} tasks and{" "}
                  {TASK_IMPORT_MAX_BYTES / 1024 / 1024} MiB across the selection.
                </p>
              </div>

              {genericMappingDraft ? (
                <GenericImportMapping
                  inspection={genericMappingDraft.inspection}
                  value={genericMappingDraft.mapping}
                  disabled={mutationDisabled}
                  onChange={(mapping) =>
                    setGenericMappingDraft((current) => (current ? { ...current, mapping } : null))
                  }
                  onCancel={() => {
                    setGenericMappingDraft(null);
                    setNotice("Column mapping cancelled. Nothing was uploaded.");
                    window.setTimeout(() => fileInputRef.current?.focus(), 0);
                  }}
                  onContinue={() => void submitGenericMapping()}
                />
              ) : null}

              {pending === "preparing" || pending === "preview" ? (
                <div
                  role="status"
                  aria-live="polite"
                  className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted px-4 py-3 text-sm"
                >
                  <span className="flex items-center gap-2">
                    <Spinner />
                    {pending === "preparing"
                      ? "Reading and fingerprinting the selected file…"
                      : `Building the server preview for ${previewAttempt?.prepared.displayName ?? "the selected file"}…`}
                  </span>
                  <Button type="button" size="sm" variant="ghost" onClick={cancelPreparing}>
                    <XIcon />
                    Cancel
                  </Button>
                </div>
              ) : null}

              {previewAttempt && error && pending === null ? (
                <Button
                  type="button"
                  variant="outline"
                  className="mt-5"
                  disabled={mutationDisabled}
                  onClick={() => void retryPreview()}
                >
                  <RotateCcwIcon />
                  Retry preview
                </Button>
              ) : null}

              <div className="mt-6 border-t border-border pt-5">
                <a
                  href={templateHref}
                  download="uredan-import-template.csv"
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  Download Uredan CSV template
                </a>
                <details className="mt-4 text-sm text-muted-foreground">
                  <summary className="min-h-11 cursor-pointer py-2 font-medium">
                    Uredan CSV fields
                  </summary>
                  <div className="mt-2 space-y-2 leading-6">
                    <p>
                      <code>title</code> is required. Optional fields are <code>source_id</code>,{" "}
                      <code>notes</code>, <code>list</code>, <code>planned_date</code>,{" "}
                      <code>backlog_week</code>, <code>due_date</code>, <code>due_time</code>,{" "}
                      <code>priority</code>, <code>completed</code>, <code>labels</code>,{" "}
                      <code>checklist</code>, and <code>recurrence</code>.
                    </p>
                    <p>
                      Dates use <code>YYYY-MM-DD</code>, times use <code>HH:mm</code>, and
                      multi-value fields use <code>|</code>. Supported recurrence values include{" "}
                      <code>daily:1</code>, <code>weekly:1:1|3|5</code>, <code>monthly:1:15</code>,{" "}
                      <code>yearly:1:7:29</code>, and <code>after_completion:3</code>.
                    </p>
                  </div>
                </details>
              </div>
            </div>
          </section>
        ) : null}

        {stage === "review" && batch ? (
          <section aria-labelledby="review-heading" className="mt-8">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2
                  ref={reviewHeadingRef}
                  id="review-heading"
                  tabIndex={-1}
                  className="rounded-sm text-xl font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Review the server preview
                </h2>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">
                  Nothing is visible in Tasks until this complete batch is committed.
                </p>
              </div>
              {preview ? (
                <Button
                  type="button"
                  variant={attentionOnly ? "secondary" : "outline"}
                  size="sm"
                  onClick={() => {
                    setAttentionOnly((current) => !current);
                    setPreviewPage(0);
                  }}
                >
                  <AlertTriangleIcon />
                  {attentionOnly ? "Show every row" : "Show rows needing attention"}
                </Button>
              ) : null}
            </div>

            <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Tasks ready" value={preview?.totals.tasks ?? batch.taskCount} />
              <Stat
                label="Blocking rows"
                value={preview?.totals.invalidRows ?? batch.blockingErrorCount}
                tone={
                  (preview?.totals.invalidRows ?? batch.blockingErrorCount) > 0
                    ? "danger"
                    : "default"
                }
              />
              <Stat label="Warnings" value={warningCount ?? "—"} />
              <Stat
                label="New Lists + labels"
                value={preview ? preview.totals.newLists + preview.totals.newLabels : "—"}
              />
            </dl>

            {batch.blockingErrorCount > 0 ? (
              <div
                role="alert"
                className="mt-5 rounded-lg border border-error-border bg-error-surface px-4 py-3 text-sm text-error-foreground"
              >
                {batch.blockingErrorCount} blocking{" "}
                {batch.blockingErrorCount === 1 ? "row must" : "rows must"} be corrected in the
                source file before this batch can be imported.
                {preview ? (
                  <button
                    type="button"
                    className="ml-1 font-medium underline underline-offset-2"
                    onClick={focusFirstBlockingRow}
                  >
                    Review the first error
                  </button>
                ) : null}
              </div>
            ) : null}

            {!preview ? (
              <div className="mt-5 rounded-lg border border-border bg-card p-5 text-sm leading-6 text-card-foreground">
                This server-held batch was restored after a refresh. Its exact task and blocking
                totals remain authoritative, but detailed row warnings are available only in the tab
                that selected the file.
              </div>
            ) : (
              <>
                <div
                  aria-label="Import preview rows"
                  className="mt-5 max-h-[42rem] space-y-3 overflow-y-auto overscroll-contain rounded-xl border border-border bg-muted/50 p-3 sm:p-4"
                >
                  {pagedRows.length === 0 ? (
                    <p className="px-2 py-8 text-center text-sm text-muted-foreground">
                      No rows need attention.
                    </p>
                  ) : (
                    pagedRows.map((row, index) => {
                      const firstBlocking =
                        row.status === "invalid" &&
                        visibleRows.findIndex((candidate) => candidate.status === "invalid") ===
                          previewPage * PREVIEW_PAGE_SIZE + index;
                      return (
                        <div
                          key={`${row.sourceRow}:${row.status}`}
                          id={firstBlocking ? "import-row-first-error" : undefined}
                        >
                          <PreviewRowCard
                            item={row}
                            origin={origins[row.sourceRow]}
                            firstBlocking={firstBlocking}
                          />
                        </div>
                      );
                    })
                  )}
                </div>

                {pageCount > 1 ? (
                  <div className="mt-4 flex items-center justify-between gap-3">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={previewPage === 0}
                      onClick={() => setPreviewPage((current) => Math.max(0, current - 1))}
                    >
                      Previous
                    </Button>
                    <p
                      ref={previewPageStatusRef}
                      role="status"
                      tabIndex={-1}
                      className="rounded-sm text-sm tabular-nums text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Page {previewPage + 1} of {pageCount}
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={previewPage >= pageCount - 1}
                      onClick={() =>
                        setPreviewPage((current) => Math.min(pageCount - 1, current + 1))
                      }
                    >
                      Next
                    </Button>
                  </div>
                ) : null}
              </>
            )}

            <div className="sticky bottom-0 z-10 -mx-4 mt-8 flex flex-col-reverse gap-3 border-t border-border bg-background/95 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 backdrop-blur sm:static sm:mx-0 sm:flex-row sm:justify-end sm:bg-transparent sm:px-0 sm:pb-0 sm:backdrop-blur-none">
              <Button
                type="button"
                variant="ghost"
                disabled={mutationDisabled || batch.status !== "preview_ready"}
                onClick={() => void cancelStagedImport()}
              >
                {pending === "cancel" ? <Spinner /> : <XIcon />}
                Cancel import
              </Button>
              <Button
                type="button"
                disabled={
                  mutationDisabled ||
                  batch.status !== "preview_ready" ||
                  batch.blockingErrorCount > 0
                }
                onClick={() => void commitImport()}
              >
                {pending === "commit" ? <Spinner /> : null}
                {pending === "commit"
                  ? "Importing…"
                  : `Import ${batch.taskCount.toLocaleString("en")} ${batch.taskCount === 1 ? "task" : "tasks"}`}
              </Button>
            </div>
          </section>
        ) : null}

        {stage === "result" ? (
          <section aria-labelledby="result-heading" className="mt-8">
            {pending === "status" && !batch ? (
              <div
                role="status"
                className="rounded-xl border border-border bg-card p-8 text-center text-card-foreground"
              >
                <span className="mx-auto inline-flex size-6 animate-spin text-muted-foreground motion-reduce:animate-none">
                  <LoaderCircleIcon aria-hidden="true" className="size-6" />
                </span>
                <h2
                  ref={resultHeadingRef}
                  id="result-heading"
                  tabIndex={-1}
                  className="mt-3 rounded-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Loading import status…
                </h2>
              </div>
            ) : batch ? (
              <div className="rounded-xl border border-border bg-card p-5 text-card-foreground sm:p-8">
                {batch.status === "committed" ? (
                  <>
                    <CheckCircle2Icon aria-hidden="true" className="size-8 text-success" />
                    <h2
                      ref={resultHeadingRef}
                      id="result-heading"
                      tabIndex={-1}
                      className="mt-4 rounded-sm text-2xl font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {batch.taskCount.toLocaleString("en")}{" "}
                      {batch.taskCount === 1 ? "task was" : "tasks were"} imported
                    </h2>
                    <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
                      The complete batch is now visible. Undo moves imported tasks to Trash and
                      archives only unused Lists or labels created by this import.
                    </p>
                    <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                      <Link
                        ref={resultActionRef}
                        href="/tasks/all"
                        className={buttonVariants({ variant: "default" })}
                      >
                        View tasks
                      </Link>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={mutationDisabled}
                        onClick={() => void requestRollback(false)}
                      >
                        {pending === "rollback" ? <Spinner /> : <RotateCcwIcon />}
                        Undo import
                      </Button>
                    </div>
                  </>
                ) : batch.status === "rolled_back" ? (
                  <>
                    <RotateCcwIcon aria-hidden="true" className="size-8 text-foreground" />
                    <h2
                      ref={resultHeadingRef}
                      id="result-heading"
                      tabIndex={-1}
                      className="mt-4 rounded-sm text-2xl font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Import undone
                    </h2>
                    <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
                      Imported tasks are in Trash. Pre-existing tasks, Lists, and labels were not
                      changed.
                    </p>
                    <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                      <Link href="/tasks/trash" className={buttonVariants({ variant: "outline" })}>
                        Open Trash
                      </Link>
                      <Button type="button" variant="ghost" onClick={startAnotherImport}>
                        Import another file
                      </Button>
                    </div>
                  </>
                ) : batch.status === "cancelled" ? (
                  <>
                    <XIcon aria-hidden="true" className="size-8 text-muted-foreground" />
                    <h2
                      ref={resultHeadingRef}
                      id="result-heading"
                      tabIndex={-1}
                      className="mt-4 rounded-sm text-2xl font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Import cancelled
                    </h2>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">
                      No tasks were created from this staged batch.
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      className="mt-6"
                      onClick={startAnotherImport}
                    >
                      Choose another file
                    </Button>
                  </>
                ) : (
                  <>
                    <span className="inline-flex size-8 animate-spin text-muted-foreground motion-reduce:animate-none">
                      <LoaderCircleIcon aria-hidden="true" className="size-8" />
                    </span>
                    <h2
                      ref={resultHeadingRef}
                      id="result-heading"
                      tabIndex={-1}
                      className="mt-4 rounded-sm text-2xl font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {batch.status === "rolling_back"
                        ? "Undo is still processing"
                        : batch.status === "preview_ready"
                          ? "Preview ready"
                          : "Import is still processing"}
                    </h2>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">
                      Refresh the server status before trying another action. Repeated requests
                      reuse the original idempotency key.
                    </p>
                    <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={pending !== null}
                        onClick={() => void refreshStatus()}
                      >
                        {pending === "status" ? <Spinner /> : <RotateCcwIcon />}
                        Refresh status
                      </Button>
                      {batch.status === "committing" ? (
                        <Button
                          type="button"
                          disabled={mutationDisabled}
                          onClick={() => void commitImport()}
                        >
                          {pending === "commit" ? <Spinner /> : null}
                          Retry import
                        </Button>
                      ) : null}
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-border bg-card p-6 text-card-foreground">
                <h2
                  ref={resultHeadingRef}
                  id="result-heading"
                  tabIndex={-1}
                  className="rounded-sm text-xl font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Import status unavailable
                </h2>
                <p className="mt-2 text-sm text-muted-foreground">
                  Return to Tasks or start a new import after the status is available.
                </p>
              </div>
            )}
          </section>
        ) : null}
      </div>

      <Dialog
        open={rollbackDialogOpen}
        onOpenChange={(open) => {
          if (pending === "rollback") return;
          setRollbackDialogOpen(open);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Undo edited imported tasks?</DialogTitle>
            <DialogDescription>
              {editedTaskIds.length.toLocaleString("en")} imported{" "}
              {editedTaskIds.length === 1 ? "task has" : "tasks have"} changed since import. Undo
              will also move {editedTaskIds.length === 1 ? "it" : "them"} to Trash. Changes can be
              recovered from Trash, but they will no longer remain active.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose
              disabled={pending === "rollback"}
              className={buttonVariants({ variant: "outline" })}
            >
              Keep imported tasks
            </DialogClose>
            <Button
              type="button"
              variant="destructive"
              disabled={pending === "rollback"}
              onClick={() => void requestRollback(true)}
            >
              {pending === "rollback" ? <Spinner /> : null}
              Move edited tasks to Trash
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
