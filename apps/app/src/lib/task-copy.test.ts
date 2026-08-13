import { describe, expect, it } from "vitest";

import { tasksAsMarkdown, tasksAsPlainText } from "./task-copy";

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
});
