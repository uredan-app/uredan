"use client";

import { Button, cn, type TaskLibraryProps } from "@uredan/ui";
import { FileTextIcon, ImagesIcon } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import type { ClientTaskAttachment } from "@/lib/task-attachments-client";

import { readJson } from "./task-library-core";

/**
 * The Tasks **Files** view (ADR 0024): every attachment across active, completed, and trashed
 * tasks, split into photos and other files. Track E of the offline coverage plan owns it; it
 * renders inside the Task Library shell, which `tasks-client.tsx` composes.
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
};

export type TaskFilesView = {
  libraryProps: TaskFilesLibraryProps;
  content: ReactNode;
};

export const TASK_FILES_PAGE_SIZE = 50;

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
  onLoadSettled
}: TaskFilesViewOptions): TaskFilesView {
  const [fileCategory, setFileCategory] = useState<TaskFileCategory>("photos");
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
        setFilesError(
          loadError instanceof Error ? loadError.message : "Files could not be loaded."
        );
      } finally {
        setFilesLoading(false);
        setFilesLoadingMore(false);
        onLoadSettledRef.current();
      }
    },
    [active, fileCategory, mode, query, serverFetch]
  );

  useEffect(() => {
    if (!active) return;
    void refreshRevision;
    void loadFiles();
  }, [active, loadFiles, refreshRevision]);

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
    resultCount: fileTotal,
    resultUnit: { singular: "file", plural: "files" },
    loading: filesLoading,
    loadingMore: filesLoadingMore,
    error: filesError,
    onRetry: () => void loadFiles(),
    hasResults: fileItems.length > 0,
    hasMore: Boolean(fileCursor),
    onLoadMore: () => void loadFiles({ append: true, cursor: fileCursor }),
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

  const content = (
    <div
      className={cn(
        fileCategory === "photos" ? "grid gap-3 sm:grid-cols-2 xl:grid-cols-3" : "grid gap-2"
      )}
    >
      {fileItems.map((attachment) => {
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
