"use client";

import { Button, cn, type TaskLibraryProps } from "@uredan/ui";
import { FileTextIcon, ImageIcon, ImagesIcon } from "lucide-react";
import Link from "next/link";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from "react";

import { useLocalAttachmentPreviews } from "@/hooks/use-local-attachment-previews";
import {
  type TaskFilesOnDeviceReplica,
  useTaskFilesOnDevice
} from "@/hooks/use-task-files-on-device";
import type { PlannerReplica, PlannerReplicaQueuedChange } from "@/lib/planner-replica";
import type { ClientTaskAttachment } from "@/lib/task-attachments-client";
import {
  attachmentsSaveLocally,
  departedTaskAttachments,
  queuedTaskAttachments,
  type QueuedTaskAttachment,
  type QueuedTaskAttachments,
  type TaskFileTask
} from "@/lib/task-commands/attachments";

import { readJson } from "./task-library-core";

/**
 * The Tasks **Files** view (ADR 0024): every attachment across active, completed, and trashed
 * tasks, split into photos and other files. Track E of the offline coverage plan owns it; it
 * renders inside the Task Library shell, which `tasks-client.tsx` composes.
 *
 * With a replica (ADR 0056, "Descriptors"):
 * - while `add-attachment` is advertised, files queued on this device are listed first, and a file
 *   whose removal is queued is left out. When a queued change leaves the queue online, the server's
 *   list loads again, and the change shows as it was until that load settles, so nothing flashes;
 * - offline, while the `attachment` kind is served, the view lists the files this device stores,
 *   with the queued ones, filtered and paged here. Their content needs a connection.
 */

export type TaskFileCategory = "photos" | "files";

/** The Task Library shell props the Files view supplies in place of the task list's. */
export type TaskFilesLibraryProps = Required<
  Pick<
    TaskLibraryProps,
    | "actions"
    | "resultCount"
    | "resultUnit"
    | "loading"
    | "loadingMore"
    | "error"
    | "onRetry"
    | "hasResults"
    | "hasMore"
    | "onLoadMore"
    | "empty"
  >
>;

export type TaskFilesViewOptions = {
  /** Whether the Files view is the selected Task Library view. */
  active: boolean;
  mode: "mock" | "live";
  /** The committed Task Library search query. */
  query: string;
  /** Bumped by the page to reload its current view. */
  refreshRevision: number;
  /** The page's server fetch, which rejects before the network in the offline shell. */
  serverFetch: typeof fetch;
  /** Called whenever a load settles, so the page knows the view has resolved. */
  onLoadSettled: () => void;
  /** The page's replica, or null without one (mock mode lists nothing either way). */
  replica?: TaskFilesReplica | null;
  /** Whether the page can reach the server: false offline and in the offline shell. */
  online?: boolean;
};

export type TaskFilesReplica = TaskFilesOnDeviceReplica & Pick<PlannerReplica, "getTask">;

export type TaskFilesView = {
  libraryProps: TaskFilesLibraryProps;
  content: ReactNode;
};

export const TASK_FILES_PAGE_SIZE = 50;

const NO_QUEUED_CHANGES: readonly PlannerReplicaQueuedChange[] = [];
const NO_QUEUED: QueuedTaskAttachments = { files: [], removed: new Set() };

/** Text shown with a file this device lists offline: its content needs a connection (ADR 0056). */
export const TASK_FILE_OFFLINE_REASON = "Available when online";

/** A file listed from this device, offline, or queued on it; the server's own use its JSX. */
type DeviceEntry = {
  id: string;
  filename: string;
  contentType: string;
  task: TaskFileTask | null;
  queued: boolean;
};

const isPhoto = (contentType: string) => contentType.toLowerCase().startsWith("image/");

/** The server's category and query rules (`attachments.list`), for files listed here. */
function matchesFilter(
  file: { filename: string; contentType: string; task: TaskFileTask | null },
  category: TaskFileCategory,
  query: string
): boolean {
  if (isPhoto(file.contentType) !== (category === "photos")) return false;
  const needle = query.trim().toLocaleLowerCase("en");
  if (!needle) return true;
  return (
    file.filename.toLocaleLowerCase("en").includes(needle) ||
    (file.task?.title.toLocaleLowerCase("en").includes(needle) ?? false)
  );
}

function taskLink(task: TaskFileTask | null): { href: string; label: string } {
  if (!task) return { href: "/tasks/trash", label: "A task in Trash" };
  const view = task.trashed ? "trash" : task.completed ? "completed" : "all";
  const status = task.trashed ? "Trash" : task.completed ? "Completed" : "Active";
  return {
    href: `/tasks/${view}?query=${encodeURIComponent(task.title)}`,
    label: `${task.title} · ${status}`
  };
}

/**
 * State, loading, and rendering of the Files view. The category and loaded pages stay while
 * another view is selected, as they did when this lived in the page client.
 */
export function useTaskFilesView({
  active,
  mode,
  query,
  refreshRevision,
  serverFetch,
  onLoadSettled,
  replica = null,
  online = true
}: TaskFilesViewOptions): TaskFilesView {
  const [fileCategory, setFileCategory] = useState<TaskFileCategory>("photos");
  const live = mode === "live" && !!replica;
  const subscribe = useCallback(
    (listener: () => void) => replica?.subscribe(listener) ?? (() => undefined),
    [replica]
  );
  /** Whether files are queued on this device (ADR 0056), so the view folds them in. */
  const filesLocal = useSyncExternalStore(
    subscribe,
    () => live && attachmentsSaveLocally(replica),
    () => false
  );
  const queuedChanges = useSyncExternalStore(
    subscribe,
    () => replica?.getSnapshot().queuedChanges ?? NO_QUEUED_CHANGES,
    () => NO_QUEUED_CHANGES
  );
  const queued = useMemo(
    () => (filesLocal ? queuedTaskAttachments(queuedChanges) : NO_QUEUED),
    [filesLocal, queuedChanges]
  );
  const deviceEnabled = active && live && !online;
  const device = useTaskFilesOnDevice(replica, { enabled: deviceEnabled, queued: true });
  /** Offline, the files this device stores, once the `attachment` kind answers. */
  const deviceFiles = deviceEnabled ? device.files : null;
  /** Offline while the first read of this device runs; the server is not asked meanwhile. */
  const devicePending = deviceEnabled && !device.read;
  const [deviceView, setDeviceView] = useState({ key: "", count: TASK_FILES_PAGE_SIZE });
  const deviceViewKey = `${fileCategory}|${query}`;
  const deviceCount = deviceView.key === deviceViewKey ? deviceView.count : TASK_FILES_PAGE_SIZE;
  /** The server's list loads again after a queued change leaves the queue online. */
  const [serverReload, setServerReload] = useState(0);
  const latestServerReload = useRef(serverReload);
  latestServerReload.current = serverReload;
  /**
   * Queued changes that left the queue online, shown as they were until a server load that
   * started after they left settles: the first load that a later departure has not superseded.
   */
  const [settling, setSettling] = useState<QueuedTaskAttachments>(NO_QUEUED);
  const [departureBase, setDepartureBase] = useState(queued);
  if (departureBase !== queued) {
    // Adjusted while rendering, as task details does, so a sent file is never committed missing.
    setDepartureBase(queued);
    const departed = departedTaskAttachments(departureBase, queued);
    if (active && online && live && departed.files.length + departed.removed.size > 0) {
      setSettling({
        files: [...settling.files, ...departed.files],
        removed: new Set([...settling.removed, ...departed.removed])
      });
      setServerReload(serverReload + 1);
    }
  }
  const [fileItems, setFileItems] = useState<ClientTaskAttachment[]>([]);
  const [fileCursor, setFileCursor] = useState<string | null>(null);
  const [fileTotal, setFileTotal] = useState(0);
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesLoadingMore, setFilesLoadingMore] = useState(false);
  const [filesError, setFilesError] = useState<string | null>(null);
  // The callback is read at settle time, so a new function identity never reloads the view.
  const onLoadSettledRef = useRef(onLoadSettled);
  onLoadSettledRef.current = onLoadSettled;

  const loadFiles = useCallback(
    async (options: { append?: boolean; cursor?: string | null } = {}) => {
      if (!active) return;
      const startedAt = serverReload;
      // A load that started before a queued change left answers with a list from before it; the
      // later load's answer stands, whichever settles first. Without a departure this never holds.
      const superseded = () => startedAt !== latestServerReload.current;
      if (mode === "mock") {
        setFileItems([]);
        setFileCursor(null);
        setFileTotal(0);
        setFilesLoading(false);
        setFilesLoadingMore(false);
        setFilesError(null);
        onLoadSettledRef.current();
        return;
      }
      if (options.append) setFilesLoadingMore(true);
      else setFilesLoading(true);
      setFilesError(null);
      try {
        const parameters = new URLSearchParams({
          category: fileCategory,
          limit: String(TASK_FILES_PAGE_SIZE)
        });
        if (query) parameters.set("query", query);
        if (options.cursor) parameters.set("cursor", options.cursor);
        const payload = await readJson<{
          attachments: ClientTaskAttachment[];
          nextCursor: string | null;
          total: number;
        }>(await serverFetch(`/api/task-attachments?${parameters}`, { cache: "no-store" }));
        if (superseded()) return;
        setFileItems((current) =>
          options.append
            ? [
                ...current,
                ...payload.attachments.filter(
                  ({ id }) => !current.some((attachment) => attachment.id === id)
                )
              ]
            : payload.attachments
        );
        setFileCursor(payload.nextCursor);
        setFileTotal(payload.total);
      } catch (loadError) {
        if (superseded()) return;
        setFilesError(
          loadError instanceof Error ? loadError.message : "Files could not be loaded."
        );
      } finally {
        if (!superseded()) {
          setFilesLoading(false);
          setFilesLoadingMore(false);
          setSettling((current) =>
            current.files.length + current.removed.size > 0 ? NO_QUEUED : current
          );
          onLoadSettledRef.current();
        }
      }
    },
    [active, fileCategory, mode, query, serverFetch, serverReload]
  );

  const deviceListed = deviceFiles !== null;
  useEffect(() => {
    if (!active || devicePending || deviceListed) return;
    void refreshRevision;
    void loadFiles();
  }, [active, deviceListed, devicePending, loadFiles, refreshRevision]);

  useEffect(() => {
    if (deviceListed) onLoadSettledRef.current();
  }, [deviceListed]);

  /** Offline: this device's files for the category and query. */
  const deviceMatches = useMemo(
    () => deviceFiles?.filter((file) => matchesFilter(file, fileCategory, query)) ?? [],
    [deviceFiles, fileCategory, query]
  );
  /** Online: queued files for the category and query, newest first, above the server's. */
  const hiddenIds = useMemo(
    () => new Set([...queued.removed, ...settling.removed]),
    [queued.removed, settling.removed]
  );
  const queuedEntries = useMemo((): DeviceEntry[] => {
    if (deviceListed || (queued.files.length === 0 && settling.files.length === 0)) return [];
    const serverIds = new Set(fileItems.map(({ id }) => id));
    const titles = new Map(queuedChanges.map(({ taskId, taskTitle }) => [taskId, taskTitle]));
    const files = new Map<string, QueuedTaskAttachment>(
      [...settling.files, ...queued.files].map((file) => [file.id, file])
    );
    return [...files.values()]
      .reverse()
      .filter(({ id }) => !serverIds.has(id) && !hiddenIds.has(id))
      .map((file) => {
        const task = replica?.getTask(file.taskId);
        return {
          id: file.id,
          filename: file.filename,
          contentType: file.contentType,
          task: task
            ? { title: task.title, completed: task.completed, trashed: false }
            : { title: titles.get(file.taskId) ?? "Task", completed: false, trashed: true },
          queued: true
        };
      })
      .filter((entry) => matchesFilter(entry, fileCategory, query));
  }, [
    deviceListed,
    fileCategory,
    fileItems,
    hiddenIds,
    query,
    queued.files,
    queuedChanges,
    replica,
    settling.files
  ]);
  const serverItems = useMemo(
    () => (hiddenIds.size === 0 ? fileItems : fileItems.filter(({ id }) => !hiddenIds.has(id))),
    [fileItems, hiddenIds]
  );
  const deviceEntries = useMemo(
    (): DeviceEntry[] =>
      deviceMatches.slice(0, deviceCount).map((file) => ({
        id: file.id,
        filename: file.filename,
        contentType: file.contentType,
        task: file.task,
        queued: file.queued
      })),
    [deviceCount, deviceMatches]
  );
  const shownEntries = deviceListed ? deviceEntries : queuedEntries;
  const previewIds = useMemo(
    () =>
      shownEntries
        .filter(({ queued: waiting, contentType }) => waiting && isPhoto(contentType))
        .map(({ id }) => id),
    [shownEntries]
  );
  const localPreviews = useLocalAttachmentPreviews(replica, previewIds);

  const libraryProps: TaskFilesLibraryProps = {
    actions: (
      <div
        data-slot="file-category-tabs"
        role="group"
        aria-label="File category"
        className="inline-flex h-11 overflow-hidden rounded-md bg-muted/50 ring-1 ring-inset ring-border sm:h-8"
      >
        <Button
          type="button"
          size="sm"
          variant={fileCategory === "photos" ? "secondary" : "ghost"}
          className="h-full min-h-0 rounded-none"
          aria-pressed={fileCategory === "photos"}
          onClick={() => setFileCategory("photos")}
        >
          <ImagesIcon aria-hidden="true" />
          Photos
        </Button>
        <Button
          type="button"
          size="sm"
          variant={fileCategory === "files" ? "secondary" : "ghost"}
          className="h-full min-h-0 rounded-none"
          aria-pressed={fileCategory === "files"}
          onClick={() => setFileCategory("files")}
        >
          <FileTextIcon aria-hidden="true" />
          Files
        </Button>
      </div>
    ),
    resultUnit: { singular: "file", plural: "files" },
    ...(deviceListed
      ? {
          resultCount: deviceMatches.length,
          loading: false,
          loadingMore: false,
          error: null,
          onRetry: () => undefined,
          hasResults: deviceMatches.length > 0,
          hasMore: deviceMatches.length > deviceCount,
          onLoadMore: () =>
            setDeviceView({ key: deviceViewKey, count: deviceCount + TASK_FILES_PAGE_SIZE })
        }
      : {
          resultCount: fileTotal + queuedEntries.length - (fileItems.length - serverItems.length),
          loading: filesLoading || devicePending,
          loadingMore: filesLoadingMore,
          error: devicePending ? null : filesError,
          onRetry: () => void loadFiles(),
          hasResults: serverItems.length + queuedEntries.length > 0,
          hasMore: Boolean(fileCursor),
          onLoadMore: () => void loadFiles({ append: true, cursor: fileCursor })
        }),
    empty: {
      title: query
        ? `No matching ${fileCategory}`
        : fileCategory === "photos"
          ? "No photos attached"
          : "No files attached",
      description: query
        ? "Try another search or clear the current query."
        : "Attachments from active, completed, and trashed tasks will appear here."
    }
  };

  const deviceEntry = (entry: DeviceEntry) => {
    const link = taskLink(entry.task);
    const reasonId = `task-file-${entry.id}-note`;
    const note = entry.queued
      ? online
        ? "Uploading"
        : "Uploads when online"
      : TASK_FILE_OFFLINE_REASON;
    const preview = entry.queued ? (localPreviews.get(entry.id) ?? null) : null;
    const taskLinkElement = (
      <Link
        href={link.href}
        className="truncate text-xs text-muted-foreground underline-offset-2 hover:underline"
      >
        {link.label}
      </Link>
    );
    return fileCategory === "photos" ? (
      <article
        key={entry.id}
        data-file-state={entry.queued ? "queued" : "stored"}
        className="min-w-0 overflow-hidden rounded-xl border border-border bg-background shadow-sm"
      >
        {preview ? (
          <img src={preview} alt="" className="aspect-[4/3] w-full object-cover opacity-70" />
        ) : (
          <div className="flex aspect-[4/3] w-full items-center justify-center bg-muted text-muted-foreground">
            <ImageIcon className="size-8" aria-hidden="true" />
          </div>
        )}
        <div className="grid gap-1 p-3">
          <span className="truncate text-sm font-medium" title={entry.filename}>
            {entry.filename}
          </span>
          {taskLinkElement}
          <span className="text-xs text-muted-foreground">{note}</span>
        </div>
      </article>
    ) : (
      <article
        key={entry.id}
        data-file-state={entry.queued ? "queued" : "stored"}
        className="flex min-w-0 items-center gap-3 rounded-lg border border-border bg-background p-3"
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
          <FileTextIcon aria-hidden="true" />
        </span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate text-sm font-medium" title={entry.filename}>
            {entry.filename}
          </span>
          {taskLinkElement}
          <span id={reasonId} className="text-xs text-muted-foreground">
            {note}
          </span>
        </span>
        {entry.queued ? null : (
          // Offline, Download stays focusable and says why it does nothing (as #846's pickers do).
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled
            focusableWhenDisabled
            aria-describedby={reasonId}
          >
            Download
          </Button>
        )}
      </article>
    );
  };

  const content = (
    <div
      className={cn(
        fileCategory === "photos" ? "grid gap-3 sm:grid-cols-2 xl:grid-cols-3" : "grid gap-2"
      )}
    >
      {shownEntries.map(deviceEntry)}
      {(deviceListed ? [] : serverItems).map((attachment) => {
        const taskView = attachment.taskTrashed
          ? "trash"
          : attachment.taskCompleted
            ? "completed"
            : "all";
        const taskStatus = attachment.taskTrashed
          ? "Trash"
          : attachment.taskCompleted
            ? "Completed"
            : "Active";
        return fileCategory === "photos" ? (
          <article
            key={attachment.id}
            className="min-w-0 overflow-hidden rounded-xl border border-border bg-background shadow-sm"
          >
            <a
              href={attachment.contentUrl}
              target="_blank"
              rel="noreferrer"
              className="block outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <img
                src={attachment.contentUrl}
                alt={attachment.filename}
                className="aspect-[4/3] w-full object-cover"
              />
            </a>
            <div className="grid gap-1 p-3">
              <span className="truncate text-sm font-medium" title={attachment.filename}>
                {attachment.filename}
              </span>
              <Link
                href={`/tasks/${taskView}?query=${encodeURIComponent(attachment.taskTitle)}`}
                className="truncate text-xs text-muted-foreground underline-offset-2 hover:underline"
              >
                {attachment.taskTitle} · {taskStatus}
              </Link>
            </div>
          </article>
        ) : (
          <article
            key={attachment.id}
            className="flex min-w-0 items-center gap-3 rounded-lg border border-border bg-background p-3"
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
              <FileTextIcon aria-hidden="true" />
            </span>
            <span className="grid min-w-0 flex-1 gap-0.5">
              <a
                href={`${attachment.contentUrl}?download=1`}
                className="truncate text-sm font-medium underline-offset-2 hover:underline"
              >
                {attachment.filename}
              </a>
              <Link
                href={`/tasks/${taskView}?query=${encodeURIComponent(attachment.taskTitle)}`}
                className="truncate text-xs text-muted-foreground underline-offset-2 hover:underline"
              >
                {attachment.taskTitle} · {taskStatus}
              </Link>
            </span>
            <Button
              render={<a href={`${attachment.contentUrl}?download=1`} />}
              variant="ghost"
              size="sm"
            >
              Download
            </Button>
          </article>
        );
      })}
    </div>
  );

  return { libraryProps, content };
}
