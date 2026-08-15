import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { compactMarkdownLinkLabel, MarkdownContent, safeMarkdownUrl } from "./markdown-content";

describe("MarkdownContent", () => {
  it("renders compact title emphasis and shortens bare URLs without losing the destination", () => {
    const html = renderToStaticMarkup(
      <MarkdownContent variant="title">
        {"Review **launch** at https://example.com/a/very/long/path?mode=ready"}
      </MarkdownContent>
    );

    expect(html).toContain("<strong>launch</strong>");
    expect(html).toContain("example.com/a…");
    expect(html).toContain('href="https://example.com/a/very/long/path?mode=ready"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it("renders GitHub-flavored notes without executing raw HTML", () => {
    const html = renderToStaticMarkup(
      <MarkdownContent>
        {"# Notes\n\n- [x] Ready\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n<script>alert('x')</script>"}
      </MarkdownContent>
    );

    expect(html).toContain("<h1");
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("<table");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("rejects active URL protocols and compacts safe destinations", () => {
    expect(safeMarkdownUrl("javascript:alert(1)")).toBe("");
    expect(safeMarkdownUrl("data:text/html,hello")).toBe("");
    expect(safeMarkdownUrl("/tasks/today")).toBe("/tasks/today");
    expect(compactMarkdownLinkLabel("https://docs.example.com/launch/readiness/checklist")).toBe(
      "docs.example.com/launch…"
    );
  });
});
