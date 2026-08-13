import { describe, expect, it, vi } from "vitest";

import {
  checklistItemsAsMarkdown,
  copyTasksToClipboard,
  tasksAsMarkdown,
  tasksAsPlainText
} from "./task-copy";

const tasks = [
  { id: "one", title: "Prepare agenda", notes: "Confirm the attendees.", completed: false },
  { id: "two", title: "Send notes", notes: null, completed: true }
];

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

  it("copies a checklist as standalone Markdown", () => {
    expect(
      checklistItemsAsMarkdown([
        { title: "Draft outline", completed: true },
        { title: "Share preview", completed: false }
      ])
    ).toBe("- [x] Draft outline\n- [ ] Share preview");
  });

  it("loads projected checklist contents before copying task Markdown", async () => {
    const writeText = vi.fn();
    const fetchChecklist = vi.fn(async () =>
      Response.json({
        items: [
          { title: "Draft outline", completed: true },
          { title: "Share preview", completed: false }
        ]
      })
    );
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    vi.stubGlobal("fetch", fetchChecklist);

    try {
      await copyTasksToClipboard(
        [
          {
            id: "task-with-projected-checklist",
            title: "Prepare agenda",
            notes: "Confirm the attendees.",
            completed: false,
            checklistProgress: { completed: 1, total: 2 }
          }
        ],
        "markdown"
      );
    } finally {
      vi.unstubAllGlobals();
    }

    expect(fetchChecklist).toHaveBeenCalledWith(
      "/api/task-system/tasks/task-with-projected-checklist/checklist",
      { cache: "no-store" }
    );
    expect(writeText).toHaveBeenCalledWith(
      "- [ ] Prepare agenda\n" +
        "    Confirm the attendees.\n" +
        "    - [x] Draft outline\n" +
        "    - [ ] Share preview"
    );
  });
});
