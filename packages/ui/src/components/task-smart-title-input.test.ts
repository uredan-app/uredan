import { describe, expect, it } from "vitest";

import { removeTaskDirectiveToken, taskDirectiveTokenAtCaret } from "./task-smart-title-input";

describe("task smart directives", () => {
  it("finds only a caret-adjacent token that begins at a text boundary", () => {
    expect(taskDirectiveTokenAtCaret("Plan @dee", 9)).toEqual({
      start: 5,
      end: 9,
      trigger: "@",
      query: "dee"
    });
    expect(taskDirectiveTokenAtCaret("mail@example.com", 16)).toBeNull();
    expect(taskDirectiveTokenAtCaret("https://example.com/#plan", 25)).toBeNull();
  });

  it("removes only the selected token and preserves surrounding text", () => {
    expect(
      removeTaskDirectiveToken("Plan @deep tomorrow", {
        start: 5,
        end: 10,
        trigger: "@",
        query: "deep"
      })
    ).toEqual({ value: "Plan tomorrow", caret: 5 });
  });

  it("leaves unknown directive-like text untouched until a result is selected", () => {
    const value = "Explain !help output";
    expect(taskDirectiveTokenAtCaret(value, value.length)).toBeNull();
    expect(value).toBe("Explain !help output");
  });
});
