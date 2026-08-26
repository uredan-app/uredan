import { describe, expect, it, vi } from "vitest";

import { copyTaskAssistantHandoff, taskAssistantHandoffPrompt } from "./task-assistant-handoff";
import { tasksAsMarkdown } from "./task-copy";

function stubHandoffFetch(input: {
  checklistItems?: Array<{ title: string; completed: boolean }>;
  attachments?: Array<{ filename: string }>;
  checklistStatus?: number;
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
      const attachments = input.attachments ?? [];
      return Response.json({ attachments, nextCursor: null, total: attachments.length });
    }
    throw new Error(`Unexpected fetch ${url}`);
  });
}

describe("assistant task handoff", () => {
  it("prepares one provider-neutral prompt with only the task ID and user-visible Markdown", () => {
    expect(
      taskAssistantHandoffPrompt({
        id: "task-assistant-handoff\n",
        title: "  Prepare the review  ",
        notes: "  Keep the handoff reviewable.  ",
        completed: false
      })
    ).toBe(
      "Work on this Uredan task. Use the task ID to reference it through Uredan if needed.\n\n" +
        "Uredan task ID: task-assistant-handoff\n\n" +
        "- [ ] Prepare the review\n" +
        "    Keep the handoff reviewable."
    );
  });

  it("wraps the prompt with optional prefix and suffix messages", () => {
    expect(
      taskAssistantHandoffPrompt(
        {
          id: "task-assistant-handoff",
          title: "Prepare the review",
          completed: false,
          attachments: [{ filename: "brief.pdf" }]
        },
        {
          prefix: "Use the product UI guidelines.",
          suffix: "Ask before changing billing."
        }
      )
    ).toBe(
      "Use the product UI guidelines.\n\n" +
        "Work on this Uredan task. Use the task ID to reference it through Uredan if needed.\n\n" +
        "Uredan task ID: task-assistant-handoff\n\n" +
        "- [ ] Prepare the review\n" +
        "    Attachments\n" +
        "    - brief.pdf\n\n" +
        "Ask before changing billing."
    );
  });

  it("loads canonical checklist content and attachments before writing to the clipboard", async () => {
    const writeText = vi.fn(async () => undefined);
    const task = {
      id: "task-with-checklist",
      title: "Prepare agenda",
      notes: "Confirm the attendees.",
      completed: false,
      checklistProgress: { completed: 1, total: 2 },
      attachmentPreview: { filename: "agenda.pdf" }
    };
    const checklistItems = [
      { title: "Draft outline", completed: true },
      { title: "Share preview", completed: false }
    ];
    const attachments = [{ filename: "agenda.pdf" }];
    vi.stubGlobal("fetch", stubHandoffFetch({ checklistItems, attachments }));

    try {
      await copyTaskAssistantHandoff(task, writeText, { prefix: "", suffix: "" });
    } finally {
      vi.unstubAllGlobals();
    }

    expect(writeText).toHaveBeenCalledWith(
      "Work on this Uredan task. Use the task ID to reference it through Uredan if needed.\n\n" +
        "Uredan task ID: task-with-checklist\n\n" +
        tasksAsMarkdown([{ ...task, checklistItems, attachments }])
    );
  });

  it("does not claim a copy when checklist preparation or the clipboard write fails", async () => {
    const writeText = vi.fn(async () => {
      throw new Error("clipboard unavailable");
    });
    const task = {
      id: "task-copy-failure",
      title: "Prepare agenda",
      completed: false,
      attachments: []
    };

    await expect(
      copyTaskAssistantHandoff(task, writeText, { prefix: "", suffix: "" })
    ).rejects.toThrow("clipboard unavailable");
    expect(writeText).toHaveBeenCalledOnce();

    writeText.mockClear();
    vi.stubGlobal("fetch", stubHandoffFetch({ checklistStatus: 503 }));
    try {
      await expect(
        copyTaskAssistantHandoff(
          { ...task, attachments: undefined, checklistProgress: { completed: 0, total: 1 } },
          writeText,
          { prefix: "", suffix: "" }
        )
      ).rejects.toThrow("The checklist could not be loaded.");
    } finally {
      vi.unstubAllGlobals();
    }
    expect(writeText).not.toHaveBeenCalled();
  });
});
