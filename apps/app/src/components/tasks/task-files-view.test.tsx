// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, type Mock, vi } from "vitest";

import type { ClientTaskAttachment } from "@/lib/task-attachments-client";

import { type TaskFilesView, type TaskFilesViewOptions, useTaskFilesView } from "./task-files-view";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/*
 * Characterizes the Files view as it behaved inside `tasks-client.tsx` before it moved to its own
 * module: the request it sends, what it renders, and the Task Library shell props it supplies.
 */

function attachment(overrides: Partial<ClientTaskAttachment>): ClientTaskAttachment {
  return {
    id: "a0000000-0000-4000-8000-000000000001",
    taskId: "b0000000-0000-4000-8000-000000000001",
    taskTitle: "Prepare weekly review",
    taskCompleted: false,
    taskTrashed: false,
    filename: "whiteboard.png",
    contentType: "image/png",
    sizeBytes: 2048,
    createdAt: "2026-12-01T09:00:00.000Z",
    contentUrl: "/api/task-attachments/a0000000-0000-4000-8000-000000000001/content",
    ...overrides
  };
}

function page(
  attachments: ClientTaskAttachment[],
  options: { nextCursor?: string | null; total?: number } = {}
) {
  return new Response(
    JSON.stringify({
      attachments,
      nextCursor: options.nextCursor ?? null,
      total: options.total ?? attachments.length
    }),
    { status: 200, headers: { "content-type": "application/json" } }
  );
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let latest: TaskFilesView | null = null;

function Harness(props: TaskFilesViewOptions) {
  const view = useTaskFilesView(props);
  latest = view;
  return (
    <div>
      {view.libraryProps.actions}
      {view.content}
    </div>
  );
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function render(props: TaskFilesViewOptions) {
  container ??= document.body.appendChild(document.createElement("div"));
  root ??= createRoot(container);
  await act(async () => {
    root!.render(<Harness {...props} />);
  });
  await settle();
}

function view(): TaskFilesView {
  if (!latest) throw new Error("The Files view did not render.");
  return latest;
}

function requestedUrl(fetchMock: Mock<typeof fetch>, call = -1): URL {
  const [input] = fetchMock.mock.calls.at(call) ?? [];
  return new URL(String(input), "http://localhost");
}

function baseOptions(overrides: Partial<TaskFilesViewOptions> = {}): TaskFilesViewOptions {
  return {
    active: true,
    mode: "live",
    query: "",
    refreshRevision: 0,
    serverFetch: vi.fn<typeof fetch>(async () => page([])),
    onLoadSettled: vi.fn(),
    ...overrides
  };
}

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  latest = null;
});

describe("Tasks Files view", () => {
  it("sends no request while another view is selected", async () => {
    const options = baseOptions({ active: false });
    await render(options);
    expect(options.serverFetch).not.toHaveBeenCalled();
    expect(options.onLoadSettled).not.toHaveBeenCalled();
  });

  it("loads the first page of photos and links each to its task's view and status", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      page(
        [
          attachment({}),
          attachment({
            id: "a0000000-0000-4000-8000-000000000002",
            taskTitle: "Ship release",
            taskCompleted: true,
            filename: "release.jpg"
          }),
          attachment({
            id: "a0000000-0000-4000-8000-000000000003",
            taskTitle: "Old plan & notes",
            taskTrashed: true,
            filename: "old.gif"
          })
        ],
        { nextCursor: "next-page", total: 7 }
      )
    );
    const options = baseOptions({ serverFetch: fetchMock });
    await render(options);

    const url = requestedUrl(fetchMock);
    expect(url.pathname).toBe("/api/task-attachments");
    expect(Object.fromEntries(url.searchParams)).toEqual({ category: "photos", limit: "50" });
    expect(fetchMock.mock.calls[0]?.[1]).toEqual({ cache: "no-store" });

    const images = [...container!.querySelectorAll("img")];
    expect(images.map((image) => image.getAttribute("alt"))).toEqual([
      "whiteboard.png",
      "release.jpg",
      "old.gif"
    ]);
    expect(images[0]?.getAttribute("src")).toBe(attachment({}).contentUrl);
    const taskLinks = [...container!.querySelectorAll("a[href^='/tasks/']")].map((link) => [
      link.getAttribute("href"),
      link.textContent
    ]);
    expect(taskLinks).toEqual([
      ["/tasks/all?query=Prepare%20weekly%20review", "Prepare weekly review · Active"],
      ["/tasks/completed?query=Ship%20release", "Ship release · Completed"],
      ["/tasks/trash?query=Old%20plan%20%26%20notes", "Old plan & notes · Trash"]
    ]);

    const props = view().libraryProps;
    expect(props).toMatchObject({
      resultCount: 7,
      resultUnit: { singular: "file", plural: "files" },
      loading: false,
      loadingMore: false,
      error: null,
      hasResults: true,
      hasMore: true
    });
    expect(options.onLoadSettled).toHaveBeenCalledTimes(1);
  });

  it("switches to other files, which download instead of opening", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) =>
      new URL(String(input), "http://localhost").searchParams.get("category") === "files"
        ? page([attachment({ filename: "brief.pdf", contentType: "application/pdf" })])
        : page([])
    );
    await render(baseOptions({ serverFetch: fetchMock }));

    const filesButton = container!.querySelector<HTMLButtonElement>(
      "[data-slot='file-category-tabs'] button:nth-child(2)"
    );
    expect(filesButton?.textContent).toBe("Files");
    expect(filesButton?.getAttribute("aria-pressed")).toBe("false");
    await act(async () => filesButton!.click());
    await settle();

    expect(requestedUrl(fetchMock).searchParams.get("category")).toBe("files");
    expect(filesButton?.getAttribute("aria-pressed")).toBe("true");
    const downloads = [...container!.querySelectorAll("a[href$='?download=1']")];
    expect(downloads.map((link) => link.textContent)).toEqual(["brief.pdf", "Download"]);
    expect(container!.querySelector("img")).toBeNull();
  });

  it("describes an empty library, and an empty search, per category", async () => {
    await render(baseOptions());
    expect(view().libraryProps.empty).toEqual({
      title: "No photos attached",
      description: "Attachments from active, completed, and trashed tasks will appear here."
    });
    expect(view().libraryProps.hasResults).toBe(false);

    const fetchMock = vi.fn<typeof fetch>(async () => page([]));
    await render(baseOptions({ query: "invoice", serverFetch: fetchMock as never }));
    expect(requestedUrl(fetchMock).searchParams.get("query")).toBe("invoice");
    expect(view().libraryProps.empty).toEqual({
      title: "No matching photos",
      description: "Try another search or clear the current query."
    });

    await act(async () =>
      container!
        .querySelector<HTMLButtonElement>("[data-slot='file-category-tabs'] button:nth-child(2)")!
        .click()
    );
    await settle();
    expect(view().libraryProps.empty.title).toBe("No matching files");
  });

  it("appends the next page by cursor without duplicating an attachment", async () => {
    const first = attachment({});
    const second = attachment({ id: "a0000000-0000-4000-8000-000000000002", filename: "b.png" });
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page([first], { nextCursor: "cursor-2", total: 2 }))
      .mockResolvedValueOnce(page([first, second], { nextCursor: null, total: 2 }));
    await render(baseOptions({ serverFetch: fetchMock }));

    await act(async () => view().libraryProps.onLoadMore());
    await settle();

    expect(requestedUrl(fetchMock).searchParams.get("cursor")).toBe("cursor-2");
    expect([...container!.querySelectorAll("img")].map((image) => image.alt)).toEqual([
      "whiteboard.png",
      "b.png"
    ]);
    expect(view().libraryProps.hasMore).toBe(false);
  });

  it("shows a load failure and retries the same page", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "Files are unavailable right now." }), {
          status: 503,
          headers: { "content-type": "application/json" }
        })
      )
      .mockResolvedValueOnce(page([attachment({})]));
    const options = baseOptions({ serverFetch: fetchMock });
    await render(options);

    expect(view().libraryProps.error).toBe("Files are unavailable right now.");
    expect(view().libraryProps.loading).toBe(false);
    expect(options.onLoadSettled).toHaveBeenCalledTimes(1);

    await act(async () => view().libraryProps.onRetry());
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(view().libraryProps.error).toBeNull();
    expect(view().libraryProps.hasResults).toBe(true);
  });

  it("stays empty without a request in mock mode", async () => {
    const options = baseOptions({ mode: "mock" });
    await render(options);
    expect(options.serverFetch).not.toHaveBeenCalled();
    expect(view().libraryProps).toMatchObject({
      resultCount: 0,
      hasResults: false,
      hasMore: false,
      loading: false
    });
    expect(options.onLoadSettled).toHaveBeenCalledTimes(1);
  });

  it("reloads when the page refreshes, but not for a new settle callback", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => page([]));
    const options = baseOptions({ serverFetch: fetchMock });
    await render(options);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await render({ ...options, onLoadSettled: vi.fn() });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await render({ ...options, refreshRevision: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
