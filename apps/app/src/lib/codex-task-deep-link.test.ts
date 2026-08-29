import { describe, expect, it, vi } from "vitest";

import { codexTaskDeepLink, codexTaskPrompt, openCodexTaskHandoff } from "./codex-task-deep-link";
import { tasksAsMarkdown } from "./task-copy";

describe("Codex task handoff", () => {
  it("prefills a bounded prompt with the task title and trimmed notes", () => {
    expect(
      codexTaskPrompt({
        id: "task-open-in-codex",
        title: "  Add Open in Codex & verify it  ",
        notes: "  Keep the prompt local.\r\nDo not submit it automatically.  ",
        completed: false
      })
    ).toBe(
      "Work on this Uredan task. Use the task ID to reference it through Uredan if needed.\n\n" +
        "Uredan task ID: task-open-in-codex\n\n" +
        "- [ ] Add Open in Codex & verify it\n" +
        "    Keep the prompt local.\n" +
        "    Do not submit it automatically."
    );
  });

  it("omits an empty notes section", () => {
    expect(
      codexTaskPrompt({
        id: "task-review-launch",
        title: "Review launch notes",
        notes: " \n ",
        completed: false
      })
    ).toBe(
      "Work on this Uredan task. Use the task ID to reference it through Uredan if needed.\n\n" +
        "Uredan task ID: task-review-launch\n\n- [ ] Review launch notes"
    );
  });

  it("encodes prompt content and matches the canonical repository by origin", () => {
    const link = codexTaskDeepLink({
      id: "task-redirect",
      title: "Fix redirect? owner=R&D",
      notes: "Check /sign-in #callback",
      completed: false
    });
    const parsed = new URL(link);

    expect(parsed.protocol).toBe("codex:");
    expect(parsed.hostname).toBe("new");
    expect(parsed.searchParams.get("prompt")).toBe(
      "Work on this Uredan task. Use the task ID to reference it through Uredan if needed.\n\n" +
        "Uredan task ID: task-redirect\n\n" +
        "- [ ] Fix redirect? owner=R&D\n" +
        "    Check /sign-in #callback"
    );
    expect(parsed.searchParams.get("originUrl")).toBe("https://github.com/uredan-app/uredan.git");
    expect(link).not.toContain("/Users/");
  });

  it("loads checklist items and forwards the exact Copy as Markdown task block", async () => {
    const navigate = vi.fn();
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
      vi.fn(async (request: RequestInfo) => {
        const url = String(request);
        if (url.includes("/checklist")) return Response.json({ items: checklistItems });
        if (url.includes("/task-attachments")) {
          return Response.json({ attachments: [], nextCursor: null, total: 0 });
        }
        throw new Error(`Unexpected fetch ${url}`);
      })
    );

    try {
      await openCodexTaskHandoff(task, navigate, { prefix: "", suffix: "" }, true);
    } finally {
      vi.unstubAllGlobals();
    }

    expect(navigate).toHaveBeenCalledOnce();
    const link = new URL(navigate.mock.calls[0]?.[0] ?? "");
    const prompt = link.searchParams.get("prompt") ?? "";
    expect(prompt).toBe(
      "Work on this Uredan task. Use the task ID to reference it through Uredan if needed.\n\n" +
        "Uredan task ID: task-with-checklist\n\n" +
        tasksAsMarkdown([{ ...task, checklistItems, attachments: [] }])
    );
  });

  it("does not open Codex when checklist preparation fails", async () => {
    const navigate = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 503 }))
    );

    try {
      await expect(
        openCodexTaskHandoff(
          {
            id: "task-with-checklist",
            title: "Prepare agenda",
            completed: false,
            checklistProgress: { completed: 0, total: 1 }
          },
          navigate,
          { prefix: "", suffix: "" },
          true
        )
      ).rejects.toThrow("The checklist could not be loaded.");
    } finally {
      vi.unstubAllGlobals();
    }

    expect(navigate).not.toHaveBeenCalled();
  });

  it("fails closed without preparing or navigating while external AI handoffs are paused", async () => {
    const navigate = vi.fn();
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    try {
      await expect(
        openCodexTaskHandoff(
          { id: "paused-handoff", title: "Calendar-derived task", completed: false },
          navigate,
          { prefix: "", suffix: "" }
        )
      ).rejects.toThrow("External AI handoffs are temporarily unavailable.");
    } finally {
      vi.unstubAllGlobals();
    }

    expect(fetch).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });
});
