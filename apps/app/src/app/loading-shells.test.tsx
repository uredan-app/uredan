import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ThemeRuntime } from "@/components/theme-runtime";
import { TasksLoadingSkeleton } from "@/components/tasks-loading-skeleton";

import PlannerLoading from "./planner/loading";

function regionCount(html: string, region: string): number {
  return Array.from(html.matchAll(new RegExp(`data-loading-region="${region}"`, "g"))).length;
}

describe("authenticated route loading shells", () => {
  it("holds the Planner shape without duplicating persistent navigation", () => {
    const html = renderToStaticMarkup(
      <ThemeRuntime
        initialAppearance={{ colorMode: "system", visualTheme: "neutral" }}
        initialPhase="day"
        initialTimeZone="UTC"
      >
        <PlannerLoading />
      </ThemeRuntime>
    );

    expect(html).toContain('aria-label="Loading Planner"');
    expect(html).not.toContain("Opening your saved planner");
    expect(html).toContain("uredan-app-canvas");
    expect(regionCount(html, "app-header")).toBe(0);
    expect(regionCount(html, "planner-braindump")).toBe(1);
    expect(regionCount(html, "planner-day")).toBe(3);
    expect(regionCount(html, "mobile-navigation")).toBe(0);
    expect(html).not.toContain("bg-stone-");
  });

  it("preserves the Tasks Braindump, local navigation, and result hierarchy", () => {
    const html = renderToStaticMarkup(<TasksLoadingSkeleton />);

    expect(html).toContain('aria-label="Loading Tasks"');
    expect(html).toContain("uredan-app-canvas");
    expect(regionCount(html, "app-header")).toBe(0);
    expect(regionCount(html, "tasks-braindump")).toBe(1);
    expect(regionCount(html, "task-library-navigation")).toBe(1);
    expect(regionCount(html, "task-library-content")).toBe(1);
    expect(regionCount(html, "mobile-navigation")).toBe(0);
    expect(Array.from(html.matchAll(/data-loading-task-row/g))).toHaveLength(7);
    expect(html).not.toContain("bg-stone-");
  });
});
