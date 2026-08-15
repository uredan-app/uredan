import { describe, expect, it } from "vitest";

import { transformMarkdownSelection } from "./markdown-editor";

describe("MarkdownEditor formatting", () => {
  it("wraps selected inline text and selects only the content", () => {
    expect(transformMarkdownSelection("Review launch", 7, 13, "bold")).toEqual({
      value: "Review **launch**",
      start: 9,
      end: 15
    });
  });

  it("creates an editable destination for a selected link label", () => {
    expect(transformMarkdownSelection("Read brief", 5, 10, "link")).toEqual({
      value: "Read [brief](https://)",
      start: 13,
      end: 21
    });
  });

  it("formats every selected line as an ordered list", () => {
    expect(transformMarkdownSelection("One\nTwo", 0, 7, "ordered")).toEqual({
      value: "1. One\n2. Two",
      start: 0,
      end: 13
    });
  });
});
