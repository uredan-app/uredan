import { describe, expect, it, vi } from "vitest";

import {
  absoluteTaskAttachmentUrl,
  checklistItemsAsMarkdown,
  copyTasksToClipboard,
  tasksAsMarkdown,
  tasksAsPlainText
} from "./task-copy";

const tasks = [
  { id: "one", title: "Prepare agenda", notes: "Confirm the attendees.", completed: false },
  { id: "two", title: "Send notes", notes: null, completed: true }
];

const APP_ORIGIN = "https://app.uredan.example";

function attachmentContentUrl(attachmentId: string): string {
  return `/api/task-attachments/${attachmentId}/content`;
}

function stubCopyFetch(input: {
  checklistItems?: Array<{ title: string; completed: boolean }>;
  attachments?: Array<{ filename: string; contentType?: string; contentUrl?: string }>;
  checklistStatus?: number;
  attachmentsStatus?: number;
}) {
  return vi.fn(async (request: RequestInfo) => {
    const url = String(request);
    if (url.includes("/checklist")) {
      if (input.checklistStatus && input.checklistStatus !== 200) {
        return new Response(null, { status: input.checklistStatus });
      }
      return Response.json({ items: input.checklistItems ?? [] });
    }
    if (url.includes("/task-attachments")) {
      if (input.attachmentsStatus && input.attachmentsStatus !== 200) {
        return new Response(null, { status: input.attachmentsStatus });
      }
      const attachments = input.attachments ?? [];
      return Response.json({ attachments, nextCursor: null, total: attachments.length });
    }
    throw new Error(`Unexpected fetch ${url}`);
  });
}

describe("task clipboard formatting", () => {
  it("copies tasks as an ordered Markdown checklist", () => {
    expect(tasksAsMarkdown(tasks)).toBe(
      "- [ ] Prepare agenda\n    Confirm the attendees.\n- [x] Send notes"
    );
  });

  it("copies tasks as one plain-text title per line", () => {
    expect(tasksAsPlainText(tasks)).toBe("Prepare agenda\nSend notes");
  });

  it("keeps a pasted title on one list line", () => {
    expect(tasksAsMarkdown([{ id: "one", title: "First\nSecond", completed: false }])).toBe(
      "- [ ] First Second"
    );
  });

  it("preserves multiline Markdown notes as indented task context", () => {
    expect(
      tasksAsMarkdown([
        {
          id: "one",
          title: "Prepare agenda",
          notes: "Context paragraph\r\n- Confirm budget\n\nhttps://example.com/brief",
          completed: false
        }
      ])
    ).toBe(
      "- [ ] Prepare agenda\n    Context paragraph\n    - Confirm budget\n    \n    https://example.com/brief"
    );
  });

  it("omits whitespace-only notes", () => {
    expect(
      tasksAsMarkdown([{ id: "one", title: "Prepare agenda", notes: " \n ", completed: false }])
    ).toBe("- [ ] Prepare agenda");
  });

  it("nests checklist contents after task notes without losing completion", () => {
    expect(
      tasksAsMarkdown([
        {
          id: "one",
          title: "Prepare agenda",
          notes: "Confirm the attendees.",
          completed: false,
          checklistItems: [
            { title: "Draft outline", completed: true },
            { title: "Share\npreview", completed: false }
          ]
        }
      ])
    ).toBe(
      "- [ ] Prepare agenda\n    Confirm the attendees.\n    - [x] Draft outline\n    - [ ] Share preview"
    );
  });

  it("nests linked attachments after notes and checklist items", () => {
    expect(
      tasksAsMarkdown([
        {
          id: "one",
          title: "Prepare agenda",
          notes: "Confirm the attendees.",
          completed: false,
          checklistItems: [{ title: "Draft outline", completed: true }],
          attachments: [
            {
              filename: "agenda.pdf",
              contentType: "application/pdf",
              contentUrl: `${APP_ORIGIN}/api/task-attachments/one-pdf/content`
            },
            {
              filename: "preview\nsnap.png",
              contentType: "image/png",
              contentUrl: `${APP_ORIGIN}/api/task-attachments/one-png/content`
            }
          ]
        }
      ])
    ).toBe(
      "- [ ] Prepare agenda\n" +
        "    Confirm the attendees.\n" +
        "    - [x] Draft outline\n" +
        "    Attachments\n" +
        `    - [agenda.pdf](${APP_ORIGIN}/api/task-attachments/one-pdf/content)\n` +
        `    - ![preview snap.png](${APP_ORIGIN}/api/task-attachments/one-png/content)`
    );
  });

  it("keeps a bracketed filename and a spaced URL usable inside a Markdown link", () => {
    expect(
      tasksAsMarkdown([
        {
          id: "one",
          title: "Prepare agenda",
          completed: false,
          attachments: [
            {
              filename: "budget [final] (v2).xlsx",
              contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
              contentUrl: `${APP_ORIGIN}/api/task-attachments/budget final/content`
            }
          ]
        }
      ])
    ).toBe(
      "- [ ] Prepare agenda\n" +
        "    Attachments\n" +
        `    - [budget \\[final\\] (v2).xlsx](${APP_ORIGIN}/api/task-attachments/budget%20final/content)`
    );
  });

  it("falls back to the attachment filename when no content URL is known", () => {
    expect(
      tasksAsMarkdown([
        {
          id: "one",
          title: "Prepare agenda",
          completed: false,
          attachments: [{ filename: "agenda.pdf", contentType: "application/pdf" }]
        }
      ])
    ).toBe("- [ ] Prepare agenda\n    Attachments\n    - agenda.pdf");
  });

  it("omits an empty attachment section", () => {
    expect(
      tasksAsMarkdown([
        {
          id: "one",
          title: "Prepare agenda",
          completed: false,
          attachments: []
        }
      ])
    ).toBe("- [ ] Prepare agenda");
  });

  it("resolves attachment content URLs against the app origin", () => {
    expect(absoluteTaskAttachmentUrl(attachmentContentUrl("one"), APP_ORIGIN)).toBe(
      `${APP_ORIGIN}/api/task-attachments/one/content`
    );
    expect(absoluteTaskAttachmentUrl(attachmentContentUrl("one"), undefined)).toBeNull();
    expect(absoluteTaskAttachmentUrl("   ", APP_ORIGIN)).toBeNull();
    expect(absoluteTaskAttachmentUrl("javascript:alert(1)", APP_ORIGIN)).toBeNull();
  });

  it("copies a checklist as standalone Markdown", () => {
    expect(
      checklistItemsAsMarkdown([
        { title: "Draft outline", completed: true },
        { title: "Share preview", completed: false }
      ])
    ).toBe("- [x] Draft outline\n- [ ] Share preview");
  });

  it("loads projected checklist contents and attachments before copying task Markdown", async () => {
    const writeText = vi.fn();
    const fetchCopy = stubCopyFetch({
      checklistItems: [
        { title: "Draft outline", completed: true },
        { title: "Share preview", completed: false }
      ],
      attachments: [
        {
          filename: "agenda.pdf",
          contentType: "application/pdf",
          contentUrl: attachmentContentUrl("agenda-pdf")
        },
        {
          filename: "whiteboard.png",
          contentType: "image/png",
          contentUrl: attachmentContentUrl("whiteboard-png")
        }
      ]
    });
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    vi.stubGlobal("location", { origin: APP_ORIGIN });
    vi.stubGlobal("fetch", fetchCopy);

    try {
      await copyTasksToClipboard(
        [
          {
            id: "task-with-projected-checklist",
            title: "Prepare agenda",
            notes: "Confirm the attendees.",
            completed: false,
            checklistProgress: { completed: 1, total: 2 },
            attachmentPreview: { filename: "agenda.pdf" }
          }
        ],
        "markdown"
      );
    } finally {
      vi.unstubAllGlobals();
    }

    expect(fetchCopy).toHaveBeenCalledWith(
      "/api/task-system/tasks/task-with-projected-checklist/checklist",
      { cache: "no-store" }
    );
    expect(fetchCopy).toHaveBeenCalledWith(
      "/api/task-attachments?taskId=task-with-projected-checklist&limit=100",
      { cache: "no-store" }
    );
    expect(writeText).toHaveBeenCalledWith(
      "- [ ] Prepare agenda\n" +
        "    Confirm the attendees.\n" +
        "    - [x] Draft outline\n" +
        "    - [ ] Share preview\n" +
        "    Attachments\n" +
        `    - [agenda.pdf](${APP_ORIGIN}/api/task-attachments/agenda-pdf/content)\n` +
        `    - ![whiteboard.png](${APP_ORIGIN}/api/task-attachments/whiteboard-png/content)`
    );
  });

  it("does not request attachments when the task has no attachment preview", async () => {
    const writeText = vi.fn();
    const fetchCopy = stubCopyFetch({ attachments: [{ filename: "secret.pdf" }] });
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    vi.stubGlobal("fetch", fetchCopy);

    try {
      await copyTasksToClipboard(
        [{ id: "demo-review", title: "Prepare agenda", completed: false }],
        "markdown"
      );
    } finally {
      vi.unstubAllGlobals();
    }

    expect(fetchCopy).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledWith("- [ ] Prepare agenda");
  });

  it("does not copy Markdown when known attachments cannot be loaded", async () => {
    const writeText = vi.fn();
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    vi.stubGlobal("fetch", stubCopyFetch({ attachmentsStatus: 503 }));

    try {
      await expect(
        copyTasksToClipboard(
          [
            {
              id: "task-attachments",
              title: "Prepare agenda",
              completed: false,
              attachmentPreview: { filename: "agenda.pdf" }
            }
          ],
          "markdown"
        )
      ).rejects.toThrow("The attachments could not be loaded.");
    } finally {
      vi.unstubAllGlobals();
    }

    expect(writeText).not.toHaveBeenCalled();
  });
});
