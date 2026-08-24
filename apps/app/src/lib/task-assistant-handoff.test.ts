import { describe, expect, it, vi } from "vitest";

import { copyTaskAssistantHandoff, taskAssistantHandoffPrompt } from "./task-assistant-handoff";
import { tasksAsMarkdown } from "./task-copy";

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

  it("loads canonical checklist content before writing to the clipboard", async () => {
    const writeText = vi.fn(async () => undefined);
    const task = {
      id: "task-with-checklist",
      title: "Prepare agenda",
      notes: "Confirm the attendees.",
      completed: false,
      checklistProgress: { completed: 1, total: 2 }
    };
    const checklistItems = [
      { title: "Draft outline", completed: true },
      { title: "Share preview", completed: false }
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ items: checklistItems }))
    );

    try {
      await copyTaskAssistantHandoff(task, writeText);
    } finally {
      vi.unstubAllGlobals();
    }

    expect(writeText).toHaveBeenCalledWith(
      "Work on this Uredan task. Use the task ID to reference it through Uredan if needed.\n\n" +
        "Uredan task ID: task-with-checklist\n\n" +
        tasksAsMarkdown([{ ...task, checklistItems }])
    );
  });

  it("does not claim a copy when checklist preparation or the clipboard write fails", async () => {
    const writeText = vi.fn(async () => {
      throw new Error("clipboard unavailable");
    });
    const task = {
      id: "task-copy-failure",
      title: "Prepare agenda",
      completed: false
    };

    await expect(copyTaskAssistantHandoff(task, writeText)).rejects.toThrow(
      "clipboard unavailable"
    );
    expect(writeText).toHaveBeenCalledOnce();

    writeText.mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 503 }))
    );
    try {
      await expect(
        copyTaskAssistantHandoff(
          { ...task, checklistProgress: { completed: 0, total: 1 } },
          writeText
        )
      ).rejects.toThrow("The checklist could not be loaded.");
    } finally {
      vi.unstubAllGlobals();
    }
    expect(writeText).not.toHaveBeenCalled();
  });
});
