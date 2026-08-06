import { describe, expect, it } from "vitest";

import { tasksAsMarkdown, tasksAsPlainText } from "./task-copy";

const tasks = [
  { id: "one", title: "Prepare agenda", completed: false },
  { id: "two", title: "Send notes", completed: true }
];

describe("task clipboard formatting", () => {
  it("copies tasks as an ordered Markdown checklist", () => {
    expect(tasksAsMarkdown(tasks)).toBe("- [ ] Prepare agenda\n- [x] Send notes");
  });

  it("copies tasks as one plain-text title per line", () => {
    expect(tasksAsPlainText(tasks)).toBe("Prepare agenda\nSend notes");
  });

  it("keeps a pasted title on one list line", () => {
    expect(tasksAsMarkdown([{ id: "one", title: "First\nSecond", completed: false }])).toBe(
      "- [ ] First Second"
    );
  });
});
