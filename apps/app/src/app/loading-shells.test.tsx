import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PlannerLoading from "./planner/loading";
import TasksLoading from "./tasks/loading";

function regionCount(html: string, region: string): number {
  return Array.from(html.matchAll(new RegExp(`data-loading-region="${region}"`, "g"))).length;
}

describe("authenticated route loading shells", () => {
  it("preserves the Planner rail hierarchy with semantic surfaces", () => {
    const html = renderToStaticMarkup(<PlannerLoading />);

    expect(html).toContain('aria-label="Loading planner"');
    expect(html).toContain("uredan-app-canvas");
    expect(regionCount(html, "app-header")).toBe(1);
    expect(regionCount(html, "planner-mobile-strip")).toBe(1);
    expect(regionCount(html, "planner-braindump")).toBe(1);
    expect(regionCount(html, "planner-backlog")).toBe(1);
    expect(regionCount(html, "planner-day")).toBe(3);
    expect(regionCount(html, "mobile-navigation")).toBe(1);
    expect(html).not.toContain("bg-stone-");
  });

  it("preserves the Tasks Braindump, local navigation, and result hierarchy", () => {
    const html = renderToStaticMarkup(<TasksLoading />);

    expect(html).toContain('aria-label="Loading Tasks"');
    expect(html).toContain("uredan-app-canvas");
    expect(regionCount(html, "app-header")).toBe(1);
    expect(regionCount(html, "tasks-braindump")).toBe(1);
    expect(regionCount(html, "task-library-navigation")).toBe(1);
    expect(regionCount(html, "task-library-content")).toBe(1);
    expect(regionCount(html, "mobile-navigation")).toBe(1);
    expect(Array.from(html.matchAll(/data-loading-task-row/g))).toHaveLength(7);
    expect(html).not.toContain("bg-stone-");
  });
});
