import { describe, expect, it } from "vitest";

import { parseTaskLibraryView } from "./task-library-views";

const LIST_VIEW = "list:00000000-0000-4000-8000-000000000001" as const;

describe("parseTaskLibraryView", () => {
  it("accepts smart and management views", () => {
    expect(parseTaskLibraryView("today")).toBe("today");
    expect(parseTaskLibraryView("archived")).toBe("archived");
  });

  it("accepts decoded and URL-encoded List routes", () => {
    expect(parseTaskLibraryView(LIST_VIEW)).toBe(LIST_VIEW);
    expect(parseTaskLibraryView(encodeURIComponent(LIST_VIEW))).toBe(LIST_VIEW);
  });

  it("rejects malformed, unknown, and invalid List routes", () => {
    expect(parseTaskLibraryView("%E0%A4%A")).toBeNull();
    expect(parseTaskLibraryView("unknown")).toBeNull();
    expect(parseTaskLibraryView("list:not-a-uuid")).toBeNull();
  });
});
