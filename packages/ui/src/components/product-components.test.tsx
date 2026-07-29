import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { getBraindumpCountLabel } from "./braindump-panel";
import { calculateRemainingMinutes } from "./day-column";
import { EmptyState } from "./empty-state";
import { getPlanBillingSummary } from "./pricing-card";
import { getTaskMetadata, TaskCard, type TaskCardTask } from "./task-card";
import { TaskComposer } from "./task-composer";
import { getTrialTimeRemaining } from "./trial-banner";

const task: TaskCardTask = {
  id: "task-1",
  title: "Prepare weekly review",
  plannedMinutes: 45,
  priority: "high",
  completed: false,
  rolloverCount: 2
};

describe("shared product components", () => {
  it("describes task metadata for assistive and alternate presentations", () => {
    expect(getTaskMetadata(task)).toEqual(["45 min", "High priority", "Rolled over 2 times"]);
  });

  it("totals only incomplete planned minutes", () => {
    expect(
      calculateRemainingMinutes([
        task,
        { ...task, id: "task-2", plannedMinutes: 15, completed: true },
        { ...task, id: "task-3", plannedMinutes: null }
      ])
    ).toBe(45);
  });

  it("uses grammatical Braindump task counts", () => {
    expect(getBraindumpCountLabel(0)).toBe("0 tasks");
    expect(getBraindumpCountLabel(1)).toBe("1 task");
    expect(getBraindumpCountLabel(2)).toBe("2 tasks");
  });

  it("calculates the exact trial countdown and expiry", () => {
    expect(
      getTrialTimeRemaining("2026-07-30T12:00:00.000Z", "2026-07-27T10:00:00.000Z").label
    ).toBe("3d 2h left");
    expect(
      getTrialTimeRemaining("2026-07-27T09:00:00.000Z", "2026-07-27T10:00:00.000Z")
    ).toMatchObject({ expired: true, label: "Trial ended" });
  });

  it("keeps annual pricing disclosure together", () => {
    expect(
      getPlanBillingSummary({
        key: "annual_eur",
        name: "Annual",
        price: "€407.49",
        interval: "/year",
        description: "Annual access",
        weeklyEquivalent: "€7.99/week",
        billingNote: "billed annually",
        features: []
      })
    ).toBe("€7.99/week · billed annually");
  });

  it("renders a semantic empty-state heading and description", () => {
    const html = renderToStaticMarkup(
      <EmptyState title="Nothing here yet" description="Capture a task." />
    );
    expect(html).toContain("<h3");
    expect(html).toContain("Nothing here yet");
    expect(html).toContain("Capture a task.");
  });

  it("exposes a stable destination selector for inline task capture", () => {
    const html = renderToStaticMarkup(
      <TaskComposer
        destinationId="2026-07-28"
        destinationLabel="Tuesday"
        onSubmit={() => undefined}
      />
    );

    expect(html).toContain('data-task-composer="2026-07-28"');
    expect(html).toContain("Add task to Tuesday");
    expect(html.indexOf('data-slot="input"')).toBeLessThan(
      html.indexOf('data-slot="task-composer-actions"')
    );
    expect(html).not.toContain("<button");
  });

  it("marks the task currently shown in details as selected", () => {
    const html = renderToStaticMarkup(<TaskCard task={task} selected onEdit={() => undefined} />);

    expect(html).toContain('data-selected="true"');
    expect(html).toContain('aria-pressed="true"');
  });

  it("renders task details before completion and secondary actions", () => {
    const html = renderToStaticMarkup(
      <TaskCard
        task={task}
        onEdit={() => undefined}
        onToggle={() => undefined}
        planningControl={<button type="button">Plan</button>}
        dragHandleProps={{}}
      />
    );

    expect(html.indexOf(`View details for ${task.title}`)).toBeLessThan(
      html.indexOf(`Complete: ${task.title}`)
    );
    expect(html.indexOf(`Complete: ${task.title}`)).toBeLessThan(html.indexOf(">Plan<"));
    expect(html.indexOf(">Plan<")).toBeLessThan(html.indexOf(`Reorder ${task.title}`));
  });
});
