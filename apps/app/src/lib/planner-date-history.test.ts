import { describe, expect, it } from "vitest";

import {
  isPlannerDateHistoryEntry,
  plannerDateFromUrl,
  plannerDateHistoryUpdate
} from "./planner-date-history";

describe("planner date history", () => {
  it("pushes the first dated navigation and replaces later dates", () => {
    const first = plannerDateHistoryUpdate({
      href: "https://app.uredan.test/planner?start=2026-08-17&view=planner",
      state: { keep: true },
      selectedDate: "2026-08-20",
      today: "2026-08-19"
    });
    expect(first.mode).toBe("push");
    expect(first.url).toBe("https://app.uredan.test/planner?view=planner&date=2026-08-20");
    expect(first.state.keep).toBe(true);
    expect(isPlannerDateHistoryEntry(first.state)).toBe(true);

    const next = plannerDateHistoryUpdate({
      href: first.url,
      state: first.state,
      selectedDate: "2026-08-21",
      today: "2026-08-19"
    });
    expect(next.mode).toBe("replace");
    expect(plannerDateFromUrl(next.url, "2026-08-19")).toBe("2026-08-21");
  });

  it("removes the date when returning to today and rejects invalid URL dates", () => {
    const update = plannerDateHistoryUpdate({
      href: "https://app.uredan.test/planner?date=2026-08-20",
      state: { __uredanPlannerDateEntry: true },
      selectedDate: "2026-08-19",
      today: "2026-08-19"
    });
    expect(update.mode).toBe("replace");
    expect(new URL(update.url).searchParams.has("date")).toBe(false);
    expect(plannerDateFromUrl("https://app.uredan.test/planner?date=2026-02-31", "today")).toBe(
      "today"
    );
  });
});
