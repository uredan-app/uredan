// @vitest-environment happy-dom

import { act, cloneElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { PlannerTask } from "@/lib/planner";
import type { SyncFeatures } from "@/lib/planner-sync-protocol";
import type { ChecklistCommandReplica } from "@/lib/task-commands/checklist";
import { linkedAlert, pendingFailure } from "./rename-recovery-test-support";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("@uredan/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@uredan/ui")>();
  return {
    ...actual,
    TaskDurationPicker: ({
      onSuggest,
      onSelect,
      disabled
    }: {
      onSuggest?: () => Promise<number>;
      onSelect?: (value: number | null) => void | Promise<void>;
      disabled?: boolean;
    }) => (
      <div data-test-duration-suggestion={onSuggest ? "available" : "unavailable"}>
        <button
          type="button"
          data-test-duration-value
          disabled={disabled}
          onClick={() => void onSelect?.(15)}
        >
          Set 15 minutes
        </button>
      </div>
    ),
    TaskDayPicker: ({
      options
    }: {
      options: ReadonlyArray<{ label: string; value: string | null }>;
    }) => <div data-test-planning-options={options.map((option) => option.label).join("|")} />,
    TaskLabelPickerPopover: ({
      onSuggest,
      listLabelsOffline
    }: {
      onSuggest?: () => Promise<readonly string[]>;
      listLabelsOffline?: boolean;
    }) => (
      <div
        data-test-label-suggestion={onSuggest ? "available" : "unavailable"}
        data-test-list-labels-offline={listLabelsOffline ? "true" : "false"}
      />
    )
  };
});

import { TaskInspector } from "./task-inspector";

const task: PlannerTask = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "Prepare weekly review",
  notes: "Keep the review concise.",
  plannedMinutes: 45,
  plannedStartMinutes: 570,
  priority: "none",
  plannedDate: "2026-08-08",
  backlogWeekStart: null,
  completed: false,
  rolloverCount: 0,
  sortKey: 1,
  version: 3,
  listId: null,
  dueDate: null,
  dueTime: null,
  labelIds: [],
  labels: []
};

function inspectorElement(
  suggestions: boolean,
  inspectedTask = task,
  readOnly = false,
  onUnlinkCalendar = vi.fn(async () => undefined),
  online = true,
  onSetScheduledTime = vi.fn(async () => undefined),
  onSplitDuration?: (
    task: PlannerTask,
    originalPlannedMinutes: number,
    createdPlannedMinutes: number
  ) => Promise<void>,
  onAdvancedMetadataChange = vi.fn(),
  mode: "mock" | "live" = "mock"
) {
  return (
    <TaskInspector
      task={inspectedTask}
      today="2026-08-08"
      timeZone="Europe/Zagreb"
      mode={mode}
      online={online}
      dayOptions={[
        { label: "Today", value: "2026-08-08" },
        { label: "Tomorrow", value: "2026-08-09" },
        { label: "This week’s backlog", value: "backlog:2026-08-03" },
        { label: "Remove from plan", value: null }
      ]}
      dueDayOptions={[]}
      listOptions={[]}
      readOnly={readOnly}
      onSuggestDuration={suggestions ? async () => 60 : undefined}
      onSuggestLabels={suggestions ? async () => [] : undefined}
      onClose={vi.fn()}
      onUpdate={vi.fn(async () => undefined)}
      onMove={vi.fn(async () => undefined)}
      onSetScheduledTime={onSetScheduledTime}
      onSetDue={vi.fn(async () => undefined)}
      onSetStatus={vi.fn(async () => undefined)}
      onAssignList={vi.fn(async () => undefined)}
      onAdvancedMetadataChange={onAdvancedMetadataChange}
      onSplitDuration={onSplitDuration}
      onToggleComplete={vi.fn(async () => true)}
      onUnlinkCalendar={onUnlinkCalendar}
      onDelete={vi.fn()}
    />
  );
}

function renderInspector(suggestions: boolean, inspectedTask = task, readOnly = false): string {
  return renderToStaticMarkup(inspectorElement(suggestions, inspectedTask, readOnly));
}

describe("TaskInspector title", () => {
  it("keeps the title draft and ignores repeated blur until the save settles", async () => {
    const first = pendingFailure();
    const onUpdate = vi.fn(async () => undefined).mockReturnValueOnce(first.promise);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(cloneElement(inspectorElement(false), { onUpdate }));
      });
      const title = container.querySelector<HTMLTextAreaElement>('textarea[id$="-title"]')!;
      await act(async () => {
        title.focus();
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
          title,
          "Revised"
        );
        title.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        title.blur();
        title.focus();
        title.blur();
      });
      expect(onUpdate).toHaveBeenCalledTimes(1);
      expect(title.readOnly).toBe(true);
      expect(title.getAttribute("aria-busy")).toBe("true");
      await act(async () => first.reject(new Error("Title save failed.")));
      expect(title.readOnly).toBe(false);
      expect(title.value).toBe("Revised");
      expect(linkedAlert(title)).toContain("Title save failed.");

      await act(async () => {
        title.focus();
        title.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      expect(onUpdate).toHaveBeenCalledTimes(2);
      expect(onUpdate).toHaveBeenLastCalledWith(task, { title: "Revised" });
      expect(title.hasAttribute("aria-describedby")).toBe(false);
      expect(container.textContent).not.toContain("Title save failed.");
      await act(async () => {
        title.focus();
        title.blur();
      });
      expect(onUpdate).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });
});

describe("TaskInspector AI suggestions", () => {
  it("keeps optional Gmail controls hidden until a relevant connected account resolves", () => {
    const mockHtml = renderInspector(false);
    const liveHtml = renderToStaticMarkup(
      inspectorElement(
        false,
        task,
        false,
        vi.fn(async () => undefined),
        true,
        vi.fn(async () => undefined),
        undefined,
        vi.fn(),
        "live"
      )
    );

    expect(mockHtml).not.toContain("data-gmail-task-draft-state");
    expect(liveHtml).not.toContain("data-gmail-task-draft-state");
    expect(liveHtml).not.toContain("Checking Gmail draft availability");
  });

  it("reads Azure DevOps provenance only for owners the server marks eligible", async () => {
    const owner = "33333333-3333-4333-8333-333333333333";
    const fetcher = vi.fn<typeof fetch>(async (url) =>
      /\/external-source\/v[23]$/.test(String(url))
        ? Response.json({ taskId: task.id, sources: [] })
        : Response.json({ error: "not_found" }, { status: 404 })
    );
    vi.stubGlobal("fetch", fetcher);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const live = (azureDevOpsSourcesEnabled?: boolean) =>
      cloneElement(
        inspectorElement(
          false,
          task,
          false,
          vi.fn(async () => undefined),
          true,
          vi.fn(async () => undefined),
          undefined,
          vi.fn(),
          "live"
        ),
        { ownerId: owner, azureDevOpsSourcesEnabled }
      );
    const azureReads = () =>
      fetcher.mock.calls.filter(([url]) => String(url).endsWith("/external-source/v3"));

    try {
      await act(async () => root.render(live()));
      await act(async () => undefined);
      expect(azureReads()).toEqual([]);
      await act(async () => root.render(live(true)));
      await act(async () => undefined);
      expect(azureReads()).toHaveLength(1);
    } finally {
      await act(async () => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });

  // The task is at version 3 here. A removal that started from 3 is this view's own write; one
  // that started from 4 followed an edit this view has not seen, such as a rename elsewhere.
  for (const { name, previousTaskVersion, taskVersion, adopted } of [
    { name: "adopts", previousTaskVersion: 3, taskVersion: 4, adopted: 4 },
    { name: "leaves to the next pull", previousTaskVersion: 4, taskVersion: 5, adopted: null }
  ]) {
    it(`${name} the task version a removal reports from ${previousTaskVersion}`, async () => {
      const owner = "33333333-3333-4333-8333-333333333333";
      const saved = (id: string, filename: string, createdAt: string) => ({
        id,
        taskId: task.id,
        taskTitle: task.title,
        taskCompleted: false,
        taskTrashed: false,
        filename,
        contentType: "image/png",
        sizeBytes: 10,
        createdAt,
        contentUrl: `/api/task-attachments/${id}/content`
      });
      const older = saved(
        "44444444-4444-4444-8444-444444444444",
        "older.png",
        "2026-08-08T08:00:00.000Z"
      );
      const newer = saved(
        "55555555-5555-4555-8555-555555555555",
        "newer.png",
        "2026-08-08T09:00:00.000Z"
      );
      const fetcher = vi.fn<typeof fetch>(async (url, init) => {
        if (String(url).startsWith("/api/task-attachments?")) {
          // The library lists the newest first.
          return Response.json({ attachments: [newer, older], nextCursor: null, total: 2 });
        }
        if (init?.method === "DELETE" && String(url) === `/api/task-attachments/${older.id}`) {
          return Response.json({
            attachmentId: older.id,
            removed: true,
            previousTaskVersion,
            taskVersion
          });
        }
        return Response.json({ error: "not_found" }, { status: 404 });
      });
      vi.stubGlobal("fetch", fetcher);
      const onAdvancedMetadataChange = vi.fn();
      const container = document.createElement("div");
      document.body.append(container);
      const root = createRoot(container);
      const preview = (attachment: typeof older) => ({
        id: attachment.id,
        filename: attachment.filename,
        contentType: attachment.contentType
      });

      try {
        await act(async () =>
          root.render(
            cloneElement(
              inspectorElement(
                false,
                task,
                false,
                vi.fn(async () => undefined),
                true,
                vi.fn(async () => undefined),
                undefined,
                onAdvancedMetadataChange,
                "live"
              ),
              { ownerId: owner }
            )
          )
        );
        await act(async () => undefined);
        // The preview is the oldest image, as the server chooses it.
        expect(onAdvancedMetadataChange).toHaveBeenLastCalledWith(task.id, {
          attachmentPreview: preview(older)
        });

        const remove = container.querySelector<HTMLButtonElement>(
          `button[aria-label="Remove ${older.filename}"]`
        );
        await act(async () => remove!.click());
        await act(async () => undefined);

        expect(fetcher).toHaveBeenCalledWith(`/api/task-attachments/${older.id}`, {
          method: "DELETE"
        });
        expect(onAdvancedMetadataChange).toHaveBeenLastCalledWith(task.id, {
          ...(adopted === null ? {} : { version: adopted }),
          attachmentPreview: preview(newer)
        });
        if (adopted === null) {
          expect(
            onAdvancedMetadataChange.mock.calls.some(([, values]) =>
              Object.hasOwn(values, "version")
            )
          ).toBe(false);
        }
      } finally {
        await act(async () => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
      }
    });
  }

  // The same rule after adding: an image pasted as a link and added from version 3 is this
  // view's own write; one whose add started from 4 followed an edit this view has not seen.
  for (const { name, previousTaskVersion, taskVersion, adopted } of [
    { name: "adopts", previousTaskVersion: 3, taskVersion: 4, adopted: 4 },
    { name: "leaves to the next pull", previousTaskVersion: 4, taskVersion: 5, adopted: null }
  ]) {
    it(`${name} the task version an added image reports from ${previousTaskVersion}`, async () => {
      const owner = "33333333-3333-4333-8333-333333333333";
      // The server saves the attachment under the ID the inspector generated.
      const added = (id: string) => ({
        id,
        taskId: task.id,
        taskTitle: task.title,
        taskCompleted: false,
        taskTrashed: false,
        filename: "garden.jpg",
        contentType: "image/jpeg",
        sizeBytes: 10,
        createdAt: "2026-08-08T10:00:00.000Z",
        contentUrl: `/api/task-attachments/${id}/content`
      });
      let addedId: string | null = null;
      const fetcher = vi.fn<typeof fetch>(async (url, init) => {
        if (String(url).startsWith("/api/task-attachments?")) {
          return Response.json({ attachments: [], nextCursor: null, total: 0 });
        }
        if (init?.method === "POST" && String(url) === "/api/task-attachments") {
          addedId = (JSON.parse(String(init.body)) as { attachmentId: string }).attachmentId;
          return Response.json(
            { attachment: added(addedId), previousTaskVersion, taskVersion },
            { status: 201 }
          );
        }
        return Response.json({ error: "not_found" }, { status: 404 });
      });
      vi.stubGlobal("fetch", fetcher);
      const onAdvancedMetadataChange = vi.fn();
      const container = document.createElement("div");
      document.body.append(container);
      const root = createRoot(container);

      try {
        await act(async () =>
          root.render(
            cloneElement(
              inspectorElement(
                false,
                task,
                false,
                vi.fn(async () => undefined),
                true,
                vi.fn(async () => undefined),
                undefined,
                onAdvancedMetadataChange,
                "live"
              ),
              { ownerId: owner }
            )
          )
        );
        await act(async () => undefined);

        // Paste an image link into the title, which the inspector adds as an attachment.
        const title = container.querySelector<HTMLTextAreaElement>("textarea")!;
        const paste = new Event("paste", { bubbles: true, cancelable: true });
        Object.defineProperty(paste, "clipboardData", {
          value: { files: [], getData: () => "https://images.example.test/garden.jpg" }
        });
        await act(async () => {
          title.dispatchEvent(paste);
        });
        await act(async () => undefined);

        expect(fetcher).toHaveBeenCalledWith(
          "/api/task-attachments",
          expect.objectContaining({ method: "POST" })
        );
        expect(onAdvancedMetadataChange).toHaveBeenLastCalledWith(task.id, {
          ...(adopted === null ? {} : { version: adopted }),
          attachmentPreview: { id: addedId, filename: "garden.jpg", contentType: "image/jpeg" }
        });
        if (adopted === null) {
          expect(
            onAdvancedMetadataChange.mock.calls.some(([, values]) =>
              Object.hasOwn(values, "version")
            )
          ).toBe(false);
        }
      } finally {
        await act(async () => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
      }
    });
  }

  it("exposes duration and label suggestions only when their callbacks are available", () => {
    const available = renderInspector(true);
    expect(available).toContain('data-test-duration-suggestion="available"');
    expect(available).toContain('data-test-label-suggestion="available"');

    const unavailable = renderInspector(false);
    expect(unavailable).toContain('data-test-duration-suggestion="unavailable"');
    expect(unavailable).toContain('data-test-label-suggestion="unavailable"');
  });

  it("keeps a long task title in the editable field without a duplicate header subtitle", () => {
    const longTitle =
      "Prepare the unusually detailed weekly review with every open question and decision";
    const html = renderInspector(false, { ...task, title: longTitle });

    const header = html.match(/<header[^>]*>[\s\S]*?<\/header>/)?.[0];
    expect(header).toContain("Task details");
    expect(header).not.toContain(longTitle);
    expect(html).toContain(`>${longTitle}</textarea>`);
    expect(html).toContain("whitespace-pre-wrap break-words");
    expect(html).toContain(`<textarea data-slot="textarea"`);
    expect(html).toContain(`rows="2"`);
    expect(html).toContain(`maxLength="360"`);
    expect(html).toContain(`maxLength="4000"`);
  });

  it("offers explicit assistant handoffs in the task header", () => {
    const html = renderInspector(false);
    const header = html.match(/<header[^>]*>[\s\S]*?<\/header>/)?.[0] ?? "";
    expect(header).toContain("data-task-inspector-copy-assistant");
    expect(header).toContain("data-task-inspector-open-codex");
    expect(header).toContain("Copy for assistant");
    expect(header).toContain("Open in Codex");
    expect(header).toContain("data-task-inspector-close");
  });

  it("keeps non-mutating assistant handoffs available when task details are read only", () => {
    const html = renderInspector(false, task, true);
    expect(html).toContain("data-task-inspector-copy-assistant");
    expect(html).toContain("data-task-inspector-open-codex");
  });

  it("keeps the owner primary and lets them cancel an active external work session", async () => {
    const sessionTask: PlannerTask = {
      ...task,
      workSessions: [
        {
          id: "22222222-2222-4222-8222-222222222222",
          taskId: task.id,
          provider: "codex",
          clientName: "Codex",
          role: "worker",
          status: "working",
          referenceId: "thread-123",
          referenceUrl: "codex://task/thread-123",
          version: 1,
          startedAt: "2026-08-20T10:00:00.000Z",
          updatedAt: "2026-08-20T10:00:00.000Z",
          finishedAt: null
        }
      ]
    };
    const onAdvancedMetadataChange = vi.fn();
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          inspectorElement(
            false,
            sessionTask,
            false,
            vi.fn(async () => undefined),
            true,
            vi.fn(async () => undefined),
            undefined,
            onAdvancedMetadataChange
          )
        );
      });
      expect(container.textContent).toContain("You");
      expect(container.textContent).toContain("Owner");
      expect(container.textContent).toContain("Codex");
      const cancel = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Cancel Codex work session"]'
      );
      expect(cancel).not.toBeNull();

      await act(async () => cancel!.click());
      expect(onAdvancedMetadataChange).toHaveBeenCalledWith(task.id, {
        version: 4,
        workSessions: [
          expect.objectContaining({
            id: "22222222-2222-4222-8222-222222222222",
            status: "cancelled",
            version: 2,
            finishedAt: expect.any(String)
          })
        ]
      });
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }

    const readOnlyHtml = renderInspector(false, sessionTask, true);
    const readOnlyCancel = readOnlyHtml.match(
      /<button[^>]*aria-label="Cancel Codex work session"[^>]*>/
    )?.[0];
    expect(readOnlyCancel).toContain("disabled");
  });

  it("puts the Google Calendar mark and unlink action at the bottom of task details", () => {
    const html = renderInspector(false, {
      ...task,
      origin: {
        kind: "google_calendar",
        externalHref: "https://calendar.google.com/calendar/event?eid=weekly-review"
      }
    });

    const sourceIndex = html.indexOf('aria-label="Google Calendar source"');
    expect(sourceIndex).toBeGreaterThan(html.indexOf("Scheduled time"));
    expect(sourceIndex).toBeLessThan(html.indexOf("data-task-inspector-completion"));
    expect(html).not.toContain("Created from");
    expect(html).not.toContain("Task changes do not update Google Calendar.");
    expect(html).toContain('src="/providers/google-calendar.svg"');
    expect(html).toContain("Unlink");
    expect(html).toContain('href="https://calendar.google.com/calendar/event?eid=weekly-review"');
  });

  it("requires confirmation before unlinking the calendar origin", async () => {
    const linkedTask: PlannerTask = {
      ...task,
      origin: {
        kind: "google_calendar",
        externalHref: "https://calendar.google.com/calendar/event?eid=weekly-review"
      }
    };
    const onUnlinkCalendar = vi.fn(async () => undefined);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(inspectorElement(false, linkedTask, false, onUnlinkCalendar));
      });
      const trigger = [...container.querySelectorAll("button")].find(
        (button) => button.textContent?.trim() === "Unlink"
      );
      expect(trigger).toBeDefined();

      await act(async () => trigger!.click());
      expect(onUnlinkCalendar).not.toHaveBeenCalled();
      const dialog = document.querySelector('[role="alertdialog"]');
      expect(dialog?.textContent).toContain("Unlink this task from Google Calendar?");
      expect(dialog?.textContent).toContain("The task and Google event will stay unchanged");

      const confirm = [...document.querySelectorAll("button")].find(
        (button) => button.textContent?.trim() === "Unlink task"
      );
      expect(confirm).toBeDefined();
      await act(async () => confirm!.click());
      expect(onUnlinkCalendar).toHaveBeenCalledWith(linkedTask);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("keeps the origin linked and offers retry when unlinking fails", async () => {
    const linkedTask: PlannerTask = {
      ...task,
      origin: {
        kind: "google_calendar",
        externalHref: "https://calendar.google.com/calendar/event?eid=weekly-review"
      }
    };
    const onUnlinkCalendar = vi.fn(async () => {
      throw new Error("Calendar unlink failed");
    });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(inspectorElement(false, linkedTask, false, onUnlinkCalendar));
      });
      const trigger = [...container.querySelectorAll("button")].find(
        (button) => button.textContent?.trim() === "Unlink"
      );
      await act(async () => trigger!.click());
      const confirm = [...document.querySelectorAll("button")].find(
        (button) => button.textContent?.trim() === "Unlink task"
      );
      await act(async () => confirm!.click());

      const dialog = document.querySelector('[role="alertdialog"]');
      expect(dialog?.textContent).toContain("Calendar unlink failed");
      expect(dialog?.textContent).toContain("Try unlinking again");
      expect(container.querySelector('[aria-label="Google Calendar source"]')).not.toBeNull();
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("shows a linked Gmail source with account and capture provenance", () => {
    const html = renderInspector(false, {
      ...task,
      origin: {
        kind: "gmail",
        linkId: "00000000-0000-4000-8000-000000000397",
        externalHref:
          "https://mail.google.com/mail/u/0/?view=pt&th=synthetic_thread_397&search=all&source=sync&tf=1",
        accountLabel: "work@example.com",
        connectionState: "connected",
        sourceState: "available",
        draftThreadAvailable: true,
        capturedAt: "2026-09-02T08:15:00.000Z",
        lastConfirmedAt: "2026-09-02T08:15:00.000Z",
        linkVersion: 1
      }
    });

    const source = html.match(/<section aria-label="Gmail source"[\s\S]*?<\/section>/)?.[0];
    expect(source).toContain("Open in Gmail");
    expect(source).toContain("work@example.com");
    expect(source).toContain("Captured Sep 2, 2026");
    expect(source).toContain("Last confirmed at capture Sep 2, 2026");
    expect(source).toContain('href="https://mail.google.com/mail/u/0/?view=pt&amp;th=');
    expect(source).toContain("Unlink");
  });

  it("retains unavailable, disconnected Gmail provenance and confirms link removal", async () => {
    const gmailTask: PlannerTask = {
      ...task,
      origin: {
        kind: "gmail",
        linkId: "00000000-0000-4000-8000-000000000398",
        externalHref: null,
        accountLabel: "personal@example.com",
        connectionState: "disconnected",
        sourceState: "unavailable",
        draftThreadAvailable: false,
        capturedAt: "2026-09-02T08:15:00.000Z",
        lastConfirmedAt: "2026-09-02T08:15:00.000Z",
        linkVersion: 2
      }
    };
    const onUnlink = vi.fn(async () => undefined);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    const readOnlySource = renderInspector(false, gmailTask, true).match(
      /<section aria-label="Gmail source"[\s\S]*?<\/section>/
    )?.[0];
    expect(readOnlySource).toContain("From Gmail · Message");
    expect(readOnlySource).toContain("Disconnected. Source link unavailable");
    expect(readOnlySource).toContain("disabled");

    try {
      await act(async () => {
        root.render(inspectorElement(false, gmailTask, false, onUnlink));
      });
      expect(container.textContent).toContain("Disconnected. Source link unavailable");
      expect(container.textContent).toContain("personal@example.com");
      expect(
        container.querySelector('[data-slot="task-source"][data-source-state="disconnected"]')
      ).not.toBeNull();
      expect(container.querySelector('section[aria-label="Gmail source"] a')).toBeNull();

      const trigger = [...container.querySelectorAll("button")].find(
        (button) => button.textContent?.trim() === "Unlink"
      );
      await act(async () => trigger!.click());
      const dialog = document.querySelector('[role="alertdialog"]');
      expect(dialog?.textContent).toContain("Unlink this task from Gmail?");
      expect(dialog?.textContent).toContain("task and Gmail message will stay unchanged");

      const confirm = [...document.querySelectorAll("button")].find(
        (button) => button.textContent?.trim() === "Unlink task"
      );
      await act(async () => confirm!.click());
      expect(onUnlink).toHaveBeenCalledWith(gmailTask);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("disables unlink while task details are read only or offline", () => {
    const linkedTask: PlannerTask = {
      ...task,
      origin: {
        kind: "google_calendar",
        externalHref: "https://calendar.google.com/calendar/event?eid=weekly-review"
      }
    };
    const readOnlyHtml = renderToStaticMarkup(inspectorElement(false, linkedTask, true));
    const offlineHtml = renderToStaticMarkup(
      inspectorElement(
        false,
        linkedTask,
        false,
        vi.fn(async () => undefined),
        false
      )
    );

    const readOnlySource = readOnlyHtml.match(
      /<section aria-label="Google Calendar source"[\s\S]*?<\/section>/
    )?.[0];
    const offlineSource = offlineHtml.match(
      /<section aria-label="Google Calendar source"[\s\S]*?<\/section>/
    )?.[0];
    expect(readOnlySource).toContain("disabled");
    expect(offlineSource).toContain("disabled");
  });

  it("keeps scheduled time visible and disables it until the task has a planned day", () => {
    const scheduled = renderInspector(false);
    expect(scheduled).toContain("Scheduled time");
    expect(scheduled).toContain('type="time"');
    expect(scheduled).toContain('value="09:30"');
    expect(scheduled).not.toContain("Plan this task for a day to set its scheduled time.");

    const unplanned = renderInspector(false, {
      ...task,
      plannedDate: null,
      plannedStartMinutes: null
    });
    expect(unplanned).toContain("Scheduled time");
    expect(unplanned).toContain("Plan this task for a day to set its scheduled time.");
    expect(unplanned).toContain('type="time"');
    expect(unplanned).toContain("disabled");
  });

  it("saves a changed scheduled time without requiring blur", async () => {
    vi.useFakeTimers();
    const onSetScheduledTime = vi.fn(async () => undefined);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          inspectorElement(
            false,
            task,
            false,
            vi.fn(async () => undefined),
            true,
            onSetScheduledTime
          )
        );
      });
      const input = container.querySelector<HTMLInputElement>('input[type="time"]');
      expect(input).not.toBeNull();

      await act(async () => {
        input!.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
          input,
          "10:15"
        );
        input!.dispatchEvent(new Event("input", { bubbles: true }));
        input!.dispatchEvent(new Event("change", { bubbles: true }));
        await vi.advanceTimersByTimeAsync(601);
      });

      expect(onSetScheduledTime).toHaveBeenCalledWith(task, 615);
      expect(document.activeElement).toBe(input);
    } finally {
      vi.useRealTimers();
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("never autosaves a cleared or unsettled scheduled time", async () => {
    vi.useFakeTimers();
    const onSetScheduledTime = vi.fn(async () => undefined);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    async function type(input: HTMLInputElement, value: string) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
          input,
          value
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
        await vi.advanceTimersByTimeAsync(1_000);
      });
    }

    try {
      await act(async () => {
        root.render(
          inspectorElement(
            false,
            task,
            false,
            vi.fn(async () => undefined),
            true,
            onSetScheduledTime
          )
        );
      });
      const input = container.querySelector<HTMLInputElement>('input[type="time"]')!;
      input.focus();

      // Clearing the field before retyping must not unschedule the task.
      await type(input, "");
      // Any complete minute is valid, independent of the auto-arrangement increment.
      await type(input, "10:13");
      expect(onSetScheduledTime).toHaveBeenCalledExactlyOnceWith(task, 613);
    } finally {
      vi.useRealTimers();
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("suggests the reduced original duration when splitting a task", async () => {
    const onSplitDuration = vi.fn(async () => undefined);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          inspectorElement(
            false,
            task,
            false,
            vi.fn(async () => undefined),
            true,
            vi.fn(async () => undefined),
            onSplitDuration
          )
        );
      });
      const splitTrigger = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Split task"]'
      );
      expect(splitTrigger).not.toBeNull();
      expect(splitTrigger?.textContent?.trim()).toBe("");
      expect(splitTrigger?.parentElement?.textContent).toContain("Planned time");
      await act(async () => splitTrigger!.click());

      const dialog = document.querySelector('[role="dialog"]');
      const durationButtons = dialog?.querySelectorAll<HTMLButtonElement>(
        "[data-test-duration-value]"
      );
      expect(durationButtons?.length).toBe(2);
      await act(async () => durationButtons?.[0]?.click());
      const create = [...(dialog?.querySelectorAll("button") ?? [])].find(
        (button) => button.textContent?.trim() === "Create split task"
      );
      await act(async () => create?.click());

      expect(onSplitDuration).toHaveBeenCalledWith(task, 30, 15);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("says why Split needs a connection offline unless a split saves on this device", async () => {
    const replicaWith = (features: SyncFeatures | null, held: PlannerTask | undefined) =>
      ({
        getSnapshot: () => ({ syncFeatures: features, queuedChanges: [] }),
        getTask: (taskId: string) => (taskId === task.id ? held : undefined),
        subscribe: () => () => undefined,
        write: vi.fn(),
        readProjectedEntities: vi.fn()
      }) as unknown as ChecklistCommandReplica;
    const advertised: SyncFeatures = { entityKinds: [], mutationKinds: ["split-duration"] };
    const closed: SyncFeatures = { entityKinds: [], mutationKinds: [] };
    const reason = "Connect to the internet to split this task.";
    const onSplitDuration = vi.fn(async () => undefined);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const splitTrigger = async (
      checklistReplica: ChecklistCommandReplica | undefined,
      {
        online = false,
        inspected = task,
        readOnly = false
      }: { online?: boolean; inspected?: PlannerTask; readOnly?: boolean } = {}
    ) => {
      await act(async () => {
        root.render(
          cloneElement(
            inspectorElement(
              false,
              inspected,
              readOnly,
              vi.fn(async () => undefined),
              online,
              vi.fn(async () => undefined),
              onSplitDuration,
              vi.fn(),
              "live"
            ),
            { checklistReplica }
          )
        );
      });
      return container.querySelector<HTMLButtonElement>('button[aria-label="Split task"]')!;
    };
    const describedBy = (element: Element) =>
      (element.getAttribute("aria-describedby") ?? "")
        .split(" ")
        .filter(Boolean)
        .map((id) => document.getElementById(id)?.textContent?.trim() ?? "")
        .join(" ");

    try {
      // Offline, with no saved split: not advertised, or the replica lacks the task.
      for (const replica of [
        undefined,
        replicaWith(closed, task),
        replicaWith(advertised, undefined)
      ]) {
        const trigger = await splitTrigger(replica);
        expect(trigger.disabled).toBe(false);
        expect(describedBy(trigger)).toBe(reason);
      }

      // Opening it, by touch or keyboard alike, shows why, with every choice disabled.
      await act(async () => (await splitTrigger(undefined)).click());
      const dialog = document.querySelector('[role="dialog"]')!;
      expect(describedBy(dialog)).toContain(reason);
      const choices = [...dialog.querySelectorAll<HTMLButtonElement>("button")].filter(
        (button) =>
          button.hasAttribute("data-test-duration-value") ||
          ["Keep previous duration", "Create split task"].includes(button.textContent?.trim() ?? "")
      );
      expect(choices).toHaveLength(4);
      expect(choices.every((button) => button.disabled)).toBe(true);
      await act(async () =>
        [...dialog.querySelectorAll("button")]
          .find((button) => button.textContent?.trim() === "Cancel")!
          .click()
      );
      expect(onSplitDuration).not.toHaveBeenCalled();

      // A split that saves on this device, and any split online, gives no reason.
      for (const trigger of [
        await splitTrigger(replicaWith(advertised, task)),
        await splitTrigger(undefined, { online: true })
      ]) {
        expect(trigger.disabled).toBe(false);
        expect(trigger.hasAttribute("aria-describedby")).toBe(false);
      }

      // Read-only details, and a task no split accepts, stay disabled with no connection reason.
      for (const options of [
        { readOnly: true },
        { inspected: { ...task, completed: true } },
        { inspected: { ...task, parentTaskId: "00000000-0000-4000-8000-000000000009" } }
      ]) {
        const trigger = await splitTrigger(undefined, options);
        expect(trigger.disabled).toBe(true);
        expect(trigger.hasAttribute("aria-describedby")).toBe(false);
      }
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("disables Create split task when the connection drops with the dialog open", async () => {
    const onSplitDuration = vi.fn(async () => undefined);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const render = (online: boolean) =>
      act(async () => {
        root.render(
          inspectorElement(
            false,
            task,
            false,
            vi.fn(async () => undefined),
            online,
            vi.fn(async () => undefined),
            onSplitDuration,
            vi.fn(),
            "live"
          )
        );
      });
    const create = () =>
      [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
        (button) => button.textContent?.trim() === "Create split task"
      );

    try {
      await render(true);
      await act(async () =>
        container.querySelector<HTMLButtonElement>('button[aria-label="Split task"]')!.click()
      );
      await act(async () =>
        document
          .querySelector<HTMLButtonElement>('[role="dialog"] [data-test-duration-value]')!
          .click()
      );
      expect(create()?.disabled).toBe(false);

      await render(false);

      const dialog = document.querySelector('[role="dialog"]')!;
      expect(dialog.textContent).toContain("Connect to the internet to split this task.");
      expect(create()?.disabled).toBe(true);
      await act(async () => create()!.click());
      expect(onSplitDuration).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("offers Remove from plan only when task details has an existing placement", () => {
    const planned = renderInspector(false);
    expect(planned).toContain(
      'data-test-planning-options="Today|Tomorrow|This week’s backlog|Remove from plan"'
    );

    const backlog = renderInspector(false, {
      ...task,
      plannedDate: null,
      backlogWeekStart: "2026-08-03",
      plannedStartMinutes: null
    });
    expect(backlog).toContain(
      'data-test-planning-options="Today|Tomorrow|This week’s backlog|Remove from plan"'
    );

    const unplanned = renderInspector(false, {
      ...task,
      plannedDate: null,
      backlogWeekStart: null,
      plannedStartMinutes: null
    });
    expect(unplanned).toContain('data-test-planning-options="Today|Tomorrow|This week’s backlog"');
    expect(unplanned).not.toContain("Remove from plan");
  });

  it("places the task completion action before Trash and adapts it to task state", () => {
    const active = renderInspector(false);
    const completionIndex = active.indexOf("data-task-inspector-completion");
    const trashIndex = active.indexOf("data-task-inspector-trash");

    expect(completionIndex).toBeGreaterThan(-1);
    expect(completionIndex).toBeLessThan(trashIndex);
    expect(active).toContain("Complete task");
    expect(renderInspector(false, { ...task, completed: true })).toContain("Reopen task");
  });

  it("disables task completion in read-only details", () => {
    const html = renderInspector(false, task, true);
    const completion = html.match(/<button[^>]*data-task-inspector-completion[^>]*>/)?.[0];

    expect(completion).toContain("disabled");
  });

  it("uses a native button for the attachment file picker", () => {
    const html = renderInspector(false);
    const addFilesIndex = html.indexOf("Add files");
    const triggerStart = html.lastIndexOf("<button", addFilesIndex);
    const triggerEnd = html.indexOf(">", triggerStart);
    const trigger = html.slice(triggerStart, triggerEnd + 1);

    expect(addFilesIndex).toBeGreaterThan(-1);
    expect(triggerStart).toBeGreaterThan(-1);
    expect(trigger).toContain('type="button"');
    expect(html).toContain('aria-label="Choose files to attach"');
    expect(html).toContain('tabindex="-1"');
  });
});

/**
 * Whether the Status trigger says a choice needs a connection: it stays available, described by
 * the reason, and its choices are disabled.
 */
function needsConnection(html: string): boolean {
  const trigger = html.match(/<button[^>]*data-task-status-trigger[^>]*>/)?.[0];
  expect(trigger, "the Status trigger").toBeDefined();
  expect(trigger).not.toMatch(/ disabled=""/);
  const described = trigger!.match(/aria-describedby="([^"]+)"/)?.[1];
  if (!described) return false;
  expect(html).toContain(`id="${described}"`);
  expect(html).toContain("Connect to the internet to change status.");
  return true;
}

describe("TaskInspector Status picker offline", () => {
  const statuses: NonNullable<PlannerTask["statusOptions"]> = [
    {
      id: "22222222-2222-4222-8222-222222222221",
      name: "To do",
      colorToken: "stone",
      category: "not_started",
      isDefault: true,
      position: 0
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      name: "Done",
      colorToken: "green",
      category: "complete",
      isDefault: true,
      position: 1
    }
  ];
  const withStatus: PlannerTask = { ...task, status: statuses[0], statusOptions: statuses };

  /** Whether the details' Status picker needs a connection, for a live page online or offline. */
  function statusNeedsConnection(
    online: boolean,
    statusChoiceNeedsConnection?: (task: PlannerTask) => boolean
  ): boolean {
    const element = inspectorElement(
      false,
      withStatus,
      false,
      undefined,
      online,
      undefined,
      undefined,
      undefined,
      "live"
    );
    const html = renderToStaticMarkup(
      statusChoiceNeedsConnection ? cloneElement(element, { statusChoiceNeedsConnection }) : element
    );
    return needsConnection(html);
  }

  it("needs a connection whenever the page is offline without the page's check", () => {
    expect(statusNeedsConnection(true)).toBe(false);
    expect(statusNeedsConnection(false)).toBe(true);
  });

  it("shows the options and Status the page gives a task without its own, such as a capture", () => {
    const capture: PlannerTask = { ...task, status: undefined, statusOptions: undefined };
    const element = inspectorElement(
      false,
      capture,
      false,
      undefined,
      true,
      undefined,
      undefined,
      undefined,
      "live"
    );
    expect(renderToStaticMarkup(element)).not.toContain("data-task-status-trigger");
    const fromCache = vi.fn((shown: PlannerTask) => ({
      ...shown,
      status: statuses[0],
      statusOptions: statuses
    }));
    const html = renderToStaticMarkup(cloneElement(element, { statusPickerTask: fromCache }));
    expect(html.match(/<button[^>]*data-task-status-trigger[^>]*>/)?.[0]).toContain(
      `aria-label="Status for ${task.title}: To do"`
    );
    expect(fromCache).toHaveBeenCalledWith(capture);
  });

  it("follows the page's check for the inspected task", () => {
    const check = vi.fn((_task: PlannerTask) => false);
    expect(statusNeedsConnection(false, check)).toBe(false);
    expect(check).toHaveBeenCalledWith(withStatus);
    expect(statusNeedsConnection(true, () => true)).toBe(true);
  });
});

describe("TaskInspector List labels offline", () => {
  const listId = "33333333-3333-4333-8333-333333333331";
  const inList: PlannerTask = { ...task, listId };

  /** Whether the details' Labels picker disables the task's List labels (`listLabelsOffline`). */
  function listLabelsNeedConnection(
    online: boolean,
    check?: (task: PlannerTask) => boolean
  ): boolean {
    const element = inspectorElement(
      false,
      inList,
      false,
      undefined,
      online,
      undefined,
      undefined,
      undefined,
      "live"
    );
    const html = renderToStaticMarkup(
      cloneElement(element, {
        listOptions: [{ id: listId, name: "Client launch", icon: null }],
        labelOptions: [],
        onSetLabels: vi.fn(async () => undefined),
        ...(check ? { listLabelsNeedConnection: check } : {})
      })
    );
    const offline = html.match(/data-test-list-labels-offline="(true|false)"/)?.[1];
    expect(offline, "the Labels picker").toBeDefined();
    return offline === "true";
  }

  it("needs a connection whenever the page is offline without the page's check", () => {
    expect(listLabelsNeedConnection(true)).toBe(false);
    expect(listLabelsNeedConnection(false)).toBe(true);
  });

  it("follows the page's check for the inspected task", () => {
    const check = vi.fn((_task: PlannerTask) => false);
    expect(listLabelsNeedConnection(false, check)).toBe(false);
    expect(check).toHaveBeenCalledWith(expect.objectContaining({ id: task.id, listId }));
    expect(listLabelsNeedConnection(true, () => true)).toBe(true);
  });
});

describe("TaskInspector Move to Trash", () => {
  it("shows why a Move to Trash failed in the details, which stay open", async () => {
    const message = "Moving this task to Trash needs a connection. Try again when you’re online.";
    const onDelete = vi.fn(async () => {
      throw new Error(message);
    });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(cloneElement(inspectorElement(false), { onDelete }));
      });
      const trash = container.querySelector<HTMLButtonElement>("[data-task-inspector-trash]");
      await act(async () => trash!.click());

      expect(onDelete).toHaveBeenCalledTimes(1);
      expect(container.textContent).toContain(message);
      expect(container.textContent).toContain("Task not moved");
      // The details stay usable, so the person can try again.
      expect(container.querySelector("[data-task-inspector-trash]")).not.toBeNull();
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });
});
