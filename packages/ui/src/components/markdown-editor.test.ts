import { describe, expect, it } from "vitest";

import { markdownSchema, normalizeMarkdownValue } from "./markdown-editor";

describe("MarkdownEditor contract", () => {
  it("exposes only Markdown-representable blocks", () => {
    expect(Object.keys(markdownSchema.blockSchema)).toEqual([
      "paragraph",
      "heading",
      "quote",
      "bulletListItem",
      "numberedListItem",
      "checkListItem",
      "codeBlock",
      "divider",
      "table",
      "image"
    ]);
  });

  it("exposes only portable Markdown text styles", () => {
    expect(Object.keys(markdownSchema.styleSchema)).toEqual(["bold", "italic", "strike", "code"]);
  });

  it("drops export-only trailing whitespace without changing authored leading space", () => {
    expect(normalizeMarkdownValue("  Keep the indentation\n\n")).toBe("  Keep the indentation");
  });
});
