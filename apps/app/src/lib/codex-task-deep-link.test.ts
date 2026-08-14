import { describe, expect, it } from "vitest";

import { codexTaskDeepLink, codexTaskPrompt } from "./codex-task-deep-link";

describe("Codex task handoff", () => {
  it("prefills a bounded prompt with the task title and trimmed notes", () => {
    expect(
      codexTaskPrompt({
        title: "  Add Open in Codex & verify it  ",
        notes: "  Keep the prompt local.\r\nDo not submit it automatically.  "
      })
    ).toBe(
      "Work on this Uredan task:\n\n" +
        "Add Open in Codex & verify it\n\n" +
        "Keep the prompt local.\nDo not submit it automatically."
    );
  });

  it("omits an empty notes section", () => {
    expect(codexTaskPrompt({ title: "Review launch notes", notes: " \n " })).toBe(
      "Work on this Uredan task:\n\nReview launch notes"
    );
  });

  it("encodes prompt content and matches the canonical repository by origin", () => {
    const link = codexTaskDeepLink({
      title: "Fix redirect? owner=R&D",
      notes: "Check /sign-in #callback"
    });
    const parsed = new URL(link);

    expect(parsed.protocol).toBe("codex:");
    expect(parsed.hostname).toBe("new");
    expect(parsed.searchParams.get("prompt")).toBe(
      "Work on this Uredan task:\n\nFix redirect? owner=R&D\n\nCheck /sign-in #callback"
    );
    expect(parsed.searchParams.get("originUrl")).toBe("https://github.com/uredan-app/uredan.git");
    expect(link).not.toContain("/Users/");
  });
});
