import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  ALPHA_NOTICE_STORAGE_KEY,
  AlphaBanner,
  AlphaFlag,
  AlphaIdentity,
  AlphaNoticeBootScript
} from "./alpha-banner";
import { BraindumpPanel } from "./braindump-panel";
import { Button } from "./button";
import { calculatePlannedRepeatMinutes, calculateRemainingMinutes, DayColumn } from "./day-column";
import { calculateDayTimeBreakdown, describeDailyCapacity } from "./day-time-breakdown";
import { EmptyState } from "./empty-state";
import { getPlanBillingSummary } from "./pricing-card";
import { formatTaskStartTime, getTaskMetadata, TaskCard, type TaskCardTask } from "./task-card";
import { TaskComposer } from "./task-composer";
import { TaskList } from "./task-list";
import { formatPlannedDuration } from "./task-property-controls";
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
  it("describes capacity without a score or blocking language", () => {
    expect(describeDailyCapacity(300, 360)).toBe("1 hour remains within your 6 hours capacity.");
    expect(describeDailyCapacity(420, 360)).toBe("1 hour is planned beyond your 6 hours capacity.");
    expect(describeDailyCapacity(360, 360)).toBe(
      "Remaining planned time matches your 6 hours capacity."
    );
  });

  it("aggregates completed and remaining task counts with their planned time", () => {
    const breakdown = calculateDayTimeBreakdown([
      {
        plannedMinutes: 60,
        priority: "high",
        listName: "Work",
        labels: [
          { name: "Focus", colorToken: "blue" },
          { name: "Client", colorToken: "violet" }
        ]
      },
      {
        plannedMinutes: 30,
        priority: "medium",
        listName: "Work",
        labels: [{ name: "Focus", colorToken: "blue" }]
      },
      {
        plannedMinutes: 45,
        priority: "low",
        listName: "Personal",
        labels: []
      },
      {
        plannedMinutes: 20,
        completed: true,
        priority: "high",
        listName: "Work",
        labels: [{ name: "Done", colorToken: "green" }]
      },
      { plannedMinutes: null, priority: "none", listName: null, labels: [] }
    ]);

    expect(breakdown).toMatchObject({
      totalMinutes: 155,
      totalCount: 5,
      completedMinutes: 20,
      completedCount: 1,
      remainingMinutes: 135,
      remainingCount: 4
    });
    expect(breakdown.lists).toMatchObject([
      {
        label: "Work",
        remainingMinutes: 90,
        remainingCount: 2,
        completedCount: 1,
        totalCount: 3
      },
      {
        label: "Personal",
        remainingMinutes: 45,
        remainingCount: 1,
        completedCount: 0,
        totalCount: 1
      },
      {
        label: "No list",
        remainingMinutes: 0,
        remainingCount: 1,
        completedCount: 0,
        totalCount: 1
      }
    ]);
    expect(breakdown.labels).toMatchObject([
      { label: "Focus", remainingMinutes: 90, completedCount: 0, totalCount: 2 },
      { label: "Client", remainingMinutes: 60, completedCount: 0, totalCount: 1 },
      { label: "No labels", remainingMinutes: 45, completedCount: 0, totalCount: 2 },
      { label: "Done", remainingMinutes: 0, completedCount: 1, totalCount: 1 }
    ]);
    expect(breakdown.priorities).toMatchObject([
      { label: "High priority", remainingMinutes: 60, completedCount: 1, totalCount: 2 },
      { label: "Medium priority", remainingMinutes: 30, completedCount: 0, totalCount: 1 },
      { label: "Low priority", remainingMinutes: 45, completedCount: 0, totalCount: 1 },
      { label: "No priority", remainingMinutes: 0, completedCount: 0, totalCount: 1 }
    ]);
  });

  it("counts undurationed and completed tasks without fabricating planned time", () => {
    const breakdown = calculateDayTimeBreakdown([
      {
        plannedMinutes: null,
        priority: "none",
        listName: "Someday",
        labels: [{ name: "Waiting" }, { name: " Waiting " }]
      },
      {
        priority: "none",
        listName: "Someday",
        labels: []
      },
      {
        plannedMinutes: 30,
        completed: true,
        priority: "high",
        listName: "Done",
        labels: [{ name: "Finished" }]
      }
    ]);

    expect(breakdown).toMatchObject({
      totalMinutes: 30,
      totalCount: 3,
      completedMinutes: 30,
      completedCount: 1,
      remainingMinutes: 0,
      remainingCount: 2
    });
    expect(breakdown.lists).toMatchObject([
      {
        label: "Someday",
        remainingMinutes: 0,
        remainingCount: 2,
        completedCount: 0,
        totalCount: 2
      },
      {
        label: "Done",
        remainingMinutes: 0,
        remainingCount: 0,
        completedCount: 1,
        totalCount: 1
      }
    ]);
    expect(breakdown.labels).toMatchObject([
      { label: "No labels", remainingCount: 1, completedCount: 0, totalCount: 1 },
      { label: "Waiting", remainingCount: 1, completedCount: 0, totalCount: 1 },
      { label: "Finished", remainingCount: 0, completedCount: 1, totalCount: 1 }
    ]);
    expect(breakdown.priorities).toMatchObject([
      { label: "High priority", remainingCount: 0, completedCount: 1, totalCount: 1 },
      { label: "No priority", remainingCount: 2, completedCount: 0, totalCount: 2 }
    ]);
  });

  it("uses an icon button accessible name as its hover title", () => {
    const derived = renderToStaticMarkup(<Button aria-label="Add task">+</Button>);
    const explicit = renderToStaticMarkup(
      <Button aria-label="Add task" title="Create a task">
        +
      </Button>
    );

    expect(derived).toContain('aria-label="Add task"');
    expect(derived).toContain('title="Add task"');
    expect(explicit).toContain('title="Create a task"');
  });

  it("renders the alpha disclaimer as a passive named landmark", () => {
    const html = renderToStaticMarkup(<AlphaBanner />);

    expect(html).toContain('aria-label="Alpha notice"');
    expect(html).toContain("Uredan is in alpha.");
    expect(html).toContain("no time limit until subscriptions launch");
    expect(html).not.toContain("<button");
  });

  it("overlays the Alpha flag without making it part of the identity control", () => {
    const flag = renderToStaticMarkup(<AlphaFlag />);
    const identity = renderToStaticMarkup(
      <AlphaIdentity>
        <a href="/">Uredan</a>
      </AlphaIdentity>
    );
    const script = renderToStaticMarkup(<AlphaNoticeBootScript />);

    expect(flag).toContain('data-slot="alpha-flag"');
    expect(flag).toContain('aria-label="Alpha version"');
    expect(flag).toContain("Alpha");
    expect(identity).toContain('data-slot="alpha-identity"');
    expect(identity).toContain("relative inline-flex w-fit");
    expect(identity).toContain("pointer-events-none absolute");
    expect(identity).toContain('<a href="/">Uredan</a><span');
    expect(script).toContain('id="uredan-alpha-notice-state"');
    expect(script).toContain(ALPHA_NOTICE_STORAGE_KEY);
    expect(script).toContain("alphaNoticeDismissed");
  });

  it("describes task metadata for assistive and alternate presentations", () => {
    expect(getTaskMetadata({ ...task, recurrenceStatus: "paused" })).toEqual([
      "45 minutes",
      "High priority",
      "Rolled over 2 times",
      "Repeating paused"
    ]);
  });

  it("formats planned time as hours and minutes from one hour onward", () => {
    expect(formatPlannedDuration(45)).toBe("45m");
    expect(formatPlannedDuration(60)).toBe("1h");
    expect(formatPlannedDuration(61)).toBe("1h 1m");
    expect(formatPlannedDuration(360)).toBe("6h");
    expect(formatPlannedDuration(405)).toBe("6h 45m");
    expect(formatPlannedDuration(1440)).toBe("24h");
    expect(formatPlannedDuration(61, "long")).toBe("1 hour 1 minute");
    expect(formatPlannedDuration(405, "long")).toBe("6 hours 45 minutes");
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

  it("renders full planned-repeat metadata and includes its duration in capacity", () => {
    const previews = [
      {
        key: "task-1:2026-07-28",
        sourceTaskId: "11111111-1111-4111-8111-111111111111",
        date: "2026-07-28",
        dateLabel: "Tuesday, July 28, 2026",
        title: "Prepare weekly review",
        notes: "Bring the metrics",
        plannedMinutes: 45,
        priority: "high" as const,
        listName: "Work",
        labels: [{ name: "Focus", colorToken: "blue" as const }],
        checklistTotal: 2,
        reminderLabel: "Jul 28 · 09:00",
        reminderTimeZone: "Europe/Zagreb"
      }
    ];
    const html = renderToStaticMarkup(
      <DayColumn
        dateLabel="Tomorrow"
        tasks={[]}
        plannedRepeatPreviews={previews}
        onDismissPlannedRepeat={() => undefined}
      />
    );

    expect(calculatePlannedRepeatMinutes(previews)).toBe(45);
    expect(html).toContain('aria-label="45 minutes remaining planned time, 45m"');
    expect(html).toContain('title="Planned repeat"');
    expect(html).not.toContain(">Planned repeat<");
    expect(html).toContain("Bring the metrics");
    expect(html).toContain("Work");
    expect(html).toContain("Jul 28 · 09:00");
    expect(html).toContain("0/2");
    expect(html).toContain("Focus");
    expect(html).toContain("bg-muted/35");
    expect(html).toContain('aria-label="Dismiss Prepare weekly review on Tuesday, July 28, 2026"');
    const previewMarkup = html.slice(html.indexOf('data-slot="planned-repeat-preview"'));
    expect(previewMarkup.indexOf(">45m<")).toBeLessThan(
      previewMarkup.indexOf(">Prepare weekly review</span>")
    );
    expect(previewMarkup).toContain('data-slot="task-card-time-row"');
    expect(previewMarkup).not.toContain("lucide-clock-3");
    expect(html).not.toContain("data-task-completion");
  });

  it("shows compact remaining planned time in loaded desktop day headers", () => {
    const loaded = renderToStaticMarkup(
      <DayColumn
        dateLabel="Today"
        tasks={[task, { ...task, id: "task-2", plannedMinutes: 15, completed: true }]}
      />
    );
    const empty = renderToStaticMarkup(<DayColumn dateLabel="Tomorrow" tasks={[]} />);
    const pastEmpty = renderToStaticMarkup(<DayColumn dateLabel="Yesterday" tasks={[]} isPast />);
    const pastLoaded = renderToStaticMarkup(
      <DayColumn dateLabel="Yesterday" tasks={[task]} isPast />
    );
    const pastCompleted = renderToStaticMarkup(
      <DayColumn dateLabel="Yesterday" tasks={[{ ...task, completed: true }]} isPast />
    );
    const pastUnavailable = renderToStaticMarkup(
      <DayColumn dateLabel="Yesterday" tasks={[]} remainingMinutes={null} isPast />
    );

    expect(loaded).toContain('aria-label="45 minutes remaining planned time, 45m"');
    expect(loaded).toContain(">45m</button>");
    expect(empty).toContain('aria-label="0 minutes remaining planned time, 0m"');
    expect(empty).toContain(">0m</button>");
    expect(pastEmpty).not.toContain('data-slot="day-column-planned-time"');
    expect(pastLoaded).toContain('aria-label="45 minutes remaining planned time, 45m"');
    expect(pastLoaded).toContain(">45m</button>");
    expect(pastCompleted).toContain('aria-label="0 minutes remaining planned time, 0m"');
    expect(pastCompleted).toContain(">0m</button>");
    expect(pastUnavailable).toContain('aria-label="Planned time unavailable"');
    expect(pastUnavailable).toContain(">—</span>");
  });

  it("keeps completed day tasks collapsed on current and future days", () => {
    const html = renderToStaticMarkup(
      <DayColumn
        dateLabel="Today"
        tasks={[task, { ...task, id: "task-2", title: "Finished review", completed: true }]}
      />
    );

    expect(html).not.toContain("Finished review");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Completed, 1");
  });

  it("shows completed day tasks on previous days", () => {
    const html = renderToStaticMarkup(
      <DayColumn
        dateLabel="Yesterday"
        isPast
        tasks={[task, { ...task, id: "task-2", title: "Finished review", completed: true }]}
      />
    );

    expect(html).toContain("Finished review");
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain("Completed, 1");
  });

  it("keeps an empty dated day quiet while allowing contextual backlog guidance", () => {
    const emptyDay = renderToStaticMarkup(<DayColumn dateLabel="Tomorrow" tasks={[]} />);
    const emptyBacklog = renderToStaticMarkup(
      <DayColumn
        dateLabel="Backlog"
        tasks={[]}
        emptyTitle="Nothing waiting this week"
        emptyDescription="Keep flexible work here until it belongs on a day."
      />
    );

    expect(emptyDay).not.toContain('data-slot="empty-state"');
    expect(emptyDay).not.toContain("A clear day");
    expect(emptyBacklog).toContain("Nothing waiting this week");
    expect(emptyBacklog).toContain("Keep flexible work here until it belongs on a day.");
  });

  it("uses the explicit planner task placeholder", () => {
    const html = renderToStaticMarkup(
      <DayColumn dateLabel="Today" tasks={[]} onAddTask={() => undefined} />
    );

    expect(html).toContain('placeholder="Add a task"');
    expect(html).toContain('data-slot="day-column-content"');
    expect(html).toContain("md:min-h-0 md:scroll-fade md:overflow-y-auto");
  });

  it("keeps the desktop Braindump translucent while its mobile surface stays flat", () => {
    const html = renderToStaticMarkup(<BraindumpPanel tasks={[]} />);

    expect(html).not.toContain("plan them when ready");
    expect(html).toContain("bg-transparent");
    expect(html).toContain("md:bg-background/80");
    expect(html).toContain("md:backdrop-blur-xl");
    expect(html).toContain("min-h-11");
    expect(html).toContain("py-1.5");
    expect(html).toContain("scroll-fade gap-2 overflow-y-auto");
    expect(html).toContain("p-2.5");
  });

  it("lets Tasks Braindump match sibling panel padding", () => {
    const html = renderToStaticMarkup(<BraindumpPanel tasks={[]} contentClassName="p-3" />);
    expect(html).toContain(
      'data-slot="side-panel-content" class="flex min-h-0 flex-1 flex-col scroll-fade gap-2 overflow-y-auto p-3"'
    );
    expect(html).not.toContain("p-2.5");
  });

  it("uses one compact layout for shared task stacks", () => {
    const html = renderToStaticMarkup(
      <TaskList>
        <TaskCard task={task} readOnly />
        <TaskCard task={{ ...task, id: "task-2" }} readOnly />
      </TaskList>
    );

    expect(html).toContain('data-slot="task-list"');
    expect(html).toContain('data-slot="task-list" class="grid min-w-0 gap-1"');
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

  it("allows an empty-state title to follow a page heading without skipping a level", () => {
    const html = renderToStaticMarkup(
      <EmptyState headingLevel={2} title="No matching tasks" description="Try another view." />
    );
    expect(html).toContain("<h2");
    expect(html).not.toContain("<h3");
  });

  it("exposes a stable destination selector with compact idle capture", () => {
    const html = renderToStaticMarkup(
      <TaskComposer
        destinationId="2026-07-28"
        destinationLabel="Tuesday"
        onSubmit={() => undefined}
      />
    );

    expect(html).toContain('data-task-composer="2026-07-28"');
    expect(html).toContain("Add task to Tuesday");
    expect(html).toContain('data-slot="textarea"');
    expect(html).toContain("data-task-composer-title");
    expect(html).toContain('rows="1"');
    expect(html).not.toContain('data-slot="task-composer-actions"');
    expect(html).not.toContain("data-actions-visible");
    expect(html).not.toContain("<button");
    expect(html).toContain('maxLength="360"');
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
      />
    );

    expect(html.indexOf(`View details for ${task.title}`)).toBeLessThan(
      html.indexOf(`Complete: ${task.title}`)
    );
    expect(html.indexOf(`Complete: ${task.title}`)).toBeLessThan(html.indexOf(">Plan<"));
    expect(html).not.toContain(`Reorder ${task.title}`);
    expect(html).toContain("px-2 py-0");
    expect(html).toContain("px-1 pb-0 text-left");
    expect(html).toContain("px-1 pb-0");
    expect(html).toContain("pt-0");
    expect(html).toContain('data-slot="task-card-time-row"');
    expect(html).not.toContain("flex-col justify-center");
  });

  it("keeps completion and reopening icon-only with complete accessible names", () => {
    const active = renderToStaticMarkup(<TaskCard task={task} onToggle={() => undefined} />);
    const completed = renderToStaticMarkup(
      <TaskCard task={{ ...task, completed: true }} onToggle={() => undefined} />
    );

    expect(active).toContain(`aria-label="Complete: ${task.title}"`);
    expect(completed).toContain(`aria-label="Reopen: ${task.title}"`);
    expect(active).not.toContain(">Complete</span>");
    expect(completed).not.toContain(">Reopen</span>");
    expect(active).toContain('data-task-completion-state="active"');
    expect(completed).toContain('data-task-completion-state="completed"');
    expect(completed).toContain("bg-success text-background");
    expect(completed).toContain('data-completed="true"');
    expect(completed).not.toContain('data-deemphasized="true"');
    expect(completed).toContain("data-[completed]:bg-muted/35");
    expect(completed).toContain("data-[completed]:hover:bg-card");
    expect(completed).toContain("data-[completed]:focus-within:bg-card");
    expect(completed).toContain("data-[selected]:hover:bg-selection-surface");
    expect(completed).toContain("data-[selected]:focus-within:bg-selection-surface");
    expect(completed).not.toContain("data-[completed]:opacity-");
    expect(completed).not.toContain("line-through");
    expect(active).not.toContain('role="checkbox"');
  });

  it("can de-emphasize an active card without changing its semantic surface", () => {
    const html = renderToStaticMarkup(<TaskCard task={task} deemphasized />);

    expect(html).toContain('data-deemphasized="true"');
    expect(html).toContain("data-[deemphasized]:opacity-70");
    expect(html).toContain("data-[deemphasized]:[&amp;_.text-muted-foreground]:text-foreground");
    expect(html).toContain("data-[deemphasized]:hover:opacity-100");
    expect(html).toContain("data-[deemphasized]:focus-within:opacity-100");
    expect(html).toContain("bg-card");
  });

  it("places assigned duration above the title before completion and secondary actions", () => {
    const html = renderToStaticMarkup(
      <TaskCard
        task={task}
        onToggle={() => undefined}
        priorityControl={<button type="button">Priority control</button>}
        durationControl={<button type="button">Duration control</button>}
      />
    );

    expect(html.indexOf(">Duration control<")).toBeLessThan(
      html.indexOf(`View details for ${task.title}`)
    );
    expect(html.indexOf(`View details for ${task.title}`)).toBeLessThan(
      html.indexOf(`Complete: ${task.title}`)
    );
    expect(html.indexOf(`Complete: ${task.title}`)).toBeLessThan(
      html.indexOf(">Priority control<")
    );
    expect(html).toContain('data-slot="task-card-header"');
    expect(html).toContain('data-slot="task-card-action-row"');
  });

  it("shows a persisted start above the title without turning it into a filled badge", () => {
    const html = renderToStaticMarkup(
      <TaskCard
        task={{ ...task, plannedStartMinutes: 920, plannedStartPassed: true }}
        showPlannedStart
        onEdit={() => undefined}
      />
    );

    expect(formatTaskStartTime(920)).toBe("15:20");
    expect(html.indexOf('data-task-card-start-time="15:20"')).toBeLessThan(
      html.indexOf('data-slot="task-card-title"')
    );
    expect(html).toContain('data-state="past"');
    expect(html).toContain("bg-transparent");
    expect(html).toContain("text-warning-foreground");
    expect(html).toContain(`aria-label="View details for ${task.title}"`);
    expect(html).toContain('aria-description="Scheduled at 15:20, passed"');
    expect(getTaskMetadata({ ...task, plannedStartMinutes: 920 })).toContain("Scheduled at 15:20");

    const hidden = renderToStaticMarkup(
      <TaskCard task={{ ...task, plannedStartMinutes: 920, plannedStartPassed: true }} />
    );
    const completed = renderToStaticMarkup(
      <TaskCard
        task={{
          ...task,
          completed: true,
          plannedStartMinutes: 920,
          plannedStartPassed: true
        }}
        showPlannedStart
      />
    );
    expect(hidden).not.toContain('data-task-card-start-time="15:20"');
    expect(completed).toContain('data-state="scheduled"');
    expect(completed).not.toContain("text-warning-foreground");
  });

  it("places independent scheduled-time and duration controls together before the title", () => {
    const html = renderToStaticMarkup(
      <TaskCard
        task={{ ...task, plannedStartMinutes: 920 }}
        showPlannedStart
        plannedStartControl={<button type="button">Scheduled time control</button>}
        durationControl={<button type="button">Duration control</button>}
        onEdit={() => undefined}
      />
    );

    expect(html.indexOf("Scheduled time control")).toBeLessThan(
      html.indexOf('data-slot="task-card-time-separator"')
    );
    expect(html.indexOf('data-slot="task-card-time-separator"')).toBeLessThan(
      html.indexOf("Duration control")
    );
    expect(html.indexOf("Duration control")).toBeLessThan(
      html.indexOf(`View details for ${task.title}`)
    );
    expect(html).toContain('data-task-card-start-time="15:20"');
  });

  it("places an assigned duration in the leading timing row without an icon", () => {
    const html = renderToStaticMarkup(
      <TaskCard task={{ ...task, priority: "none" }} onEdit={() => undefined} />
    );

    expect(html).toContain('data-slot="task-card-time-row"');
    expect(html.indexOf(">45m<")).toBeLessThan(html.indexOf('data-slot="task-card-title"'));
    expect(html).not.toContain('data-slot="task-card-time-separator"');
    expect(html).not.toContain("lucide-clock-3");
  });

  it("keeps a planned-date control's icon on the same optical line as its value", () => {
    const html = renderToStaticMarkup(
      <TaskCard
        task={{ ...task, plannedDateLabel: "Aug 19" }}
        plannedDateControl={<button type="button">Planned date control</button>}
      />
    );

    const classNames = html.replace(/&amp;/g, "&").replace(/&gt;/g, ">");

    expect(html).toContain('data-task-card-planned-date="Aug 19"');
    expect(classNames).toContain("[&>*>svg]:translate-y-1");
    expect(classNames).toContain("[&>*>span]:translate-y-1");
  });

  it("shows Braindump placement above the title only where a surface mixes placements", () => {
    const braindump = renderToStaticMarkup(
      <TaskCard
        task={{ ...task, plannedMinutes: null, inBraindump: true }}
        onEdit={() => undefined}
      />
    );
    const withDuration = renderToStaticMarkup(
      <TaskCard task={{ ...task, inBraindump: true }} onEdit={() => undefined} />
    );
    const braindumpProjection = renderToStaticMarkup(
      <TaskCard task={{ ...task, plannedMinutes: null }} onEdit={() => undefined} />
    );

    expect(braindump).toContain('data-task-card-braindump="true"');
    expect(braindump).toContain('aria-label="In Braindump"');
    expect(braindump).toContain("lucide-inbox");
    expect(braindump.indexOf('data-task-card-braindump="true"')).toBeLessThan(
      braindump.indexOf('data-slot="task-card-title"')
    );
    expect(braindump).not.toContain('data-slot="task-card-time-separator"');
    expect(withDuration.indexOf('data-task-card-braindump="true"')).toBeLessThan(
      withDuration.indexOf('data-slot="task-card-time-separator"')
    );
    expect(withDuration.indexOf('data-slot="task-card-time-separator"')).toBeLessThan(
      withDuration.indexOf(">45m<")
    );
    expect(braindumpProjection).not.toContain('data-slot="task-card-time-row"');
    expect(braindumpProjection).not.toContain("lucide-inbox");
    expect(getTaskMetadata({ ...task, inBraindump: true })).toContain("In Braindump");
  });

  it("lets long task titles wrap and clamps notes to two lines", () => {
    const longTitle =
      "Prepare the unusually detailed weekly review with every open question and decision";
    const longNotes =
      "Keep every visible part of the task readable by wrapping the note inside the card.";
    const html = renderToStaticMarkup(
      <TaskCard task={{ ...task, title: longTitle, notes: longNotes }} onToggle={() => undefined} />
    );

    expect(html).toContain(longTitle);
    expect(html).toContain(longNotes);
    expect(html).toContain('data-slot="task-card-title"');
    expect(html).toContain('data-slot="task-card-notes"');
    expect(html).toContain("whitespace-normal break-words");
    expect(html).toContain("line-clamp-2");
    expect(html).not.toContain("block truncate text-[0.9375rem]");
    expect(html).not.toContain("block w-full truncate text-xs");
  });

  it("top-aligns a cached attachment thumbnail with the task text", () => {
    const html = renderToStaticMarkup(
      <TaskCard
        task={{
          ...task,
          attachmentPreview: {
            id: "attachment-1",
            filename: "garden.jpg",
            contentType: "image/jpeg",
            thumbnailDataUrl: "data:image/webp;base64,UklGRg=="
          }
        }}
      />
    );

    expect(html).toContain('data-slot="task-card-attachment-preview"');
    expect(html).toContain('src="data:image/webp;base64,UklGRg=="');
    expect(html).toContain("items-start gap-0.5");
    expect(html).not.toContain("items-center gap-2");
  });

  it("uses an assigned priority flag and plain accessible due date instead of badges", () => {
    const html = renderToStaticMarkup(
      <TaskCard
        task={{
          ...task,
          priority: "high",
          dueLabel: "Jul 26",
          dueState: "overdue"
        }}
      />
    );

    expect(html).toContain('data-task-priority="high"');
    expect(html).toContain('aria-label="High priority"');
    expect(html).toContain("lucide-flag-triangle-right");
    expect(html).toContain("text-error-foreground");
    expect(html).toContain("text-muted-foreground");
    expect(html).toContain('aria-label="Overdue: Jul 26"');
    expect(html).toContain('aria-hidden="true" class="uredan-task-card-action-text">Jul 26</span>');
    expect(html).not.toContain('data-slot="badge"');
  });

  it("uses compact hours and minutes for multi-hour task metadata", () => {
    const html = renderToStaticMarkup(<TaskCard task={{ ...task, plannedMinutes: 405 }} />);

    expect(html).toContain("6h 45m");
    expect(getTaskMetadata({ ...task, plannedMinutes: 405 })).toContain("6 hours 45 minutes");
    expect(html).not.toContain("405m");
  });

  it("keeps quiet unset controls mounted in their stable property order", () => {
    const html = renderToStaticMarkup(
      <TaskCard
        task={{ ...task, plannedMinutes: null, priority: "none", dueLabel: null }}
        priorityControl={<button type="button">Priority control</button>}
        durationControl={<button type="button">Duration control</button>}
        dueControl={<button type="button">Due control</button>}
        labelControl={<button type="button">Labels control</button>}
        planningControl={<button type="button">Plan control</button>}
      />
    );

    expect(html.indexOf(">Priority control<")).toBeLessThan(html.indexOf(">Duration control<"));
    expect(html.indexOf(">Duration control<")).toBeLessThan(html.indexOf(">Due control<"));
    expect(html.indexOf(">Due control<")).toBeLessThan(html.indexOf(">Labels control<"));
    expect(html.indexOf(">Labels control<")).toBeLessThan(
      html.indexOf('data-slot="task-card-rollover-count"')
    );
    expect(html.indexOf('data-slot="task-card-rollover-count"')).toBeLessThan(
      html.indexOf(">Plan control<")
    );
    expect(html).toContain('role="img" aria-label="Rolled over 2 times"');
    expect(html).toContain('data-slot="task-card-rollover-value" aria-hidden="true"');
    expect(html.match(/uredan-task-card-unset-control/g)).toHaveLength(4);
    expect(html).toContain('data-assigned="false"');
  });

  it("keeps an unset status control quiet until the card is hovered", () => {
    const unset = renderToStaticMarkup(
      <TaskCard task={task} statusControl={<button type="button">Status control</button>} />
    );
    const assigned = renderToStaticMarkup(
      <TaskCard
        task={{
          ...task,
          status: {
            id: "status-1",
            name: "In progress",
            colorToken: "blue",
            category: "in_progress",
            isDefault: false,
            position: 1
          }
        }}
        statusControl={<button type="button">Status control</button>}
      />
    );

    const statusSlot = (html: string) =>
      html.slice(
        html.indexOf('data-task-card-property-control="status"'),
        html.indexOf(">Status control<")
      );

    expect(unset).toContain('data-task-card-property-control="status"');
    expect(statusSlot(unset)).toContain('data-assigned="false"');
    expect(statusSlot(unset)).toContain("uredan-task-card-unset-control");
    expect(statusSlot(assigned)).toContain('data-assigned="true"');
    expect(statusSlot(assigned)).not.toContain("uredan-task-card-unset-control");
  });

  it("renders assigned label colors to the left of their visible names", () => {
    const html = renderToStaticMarkup(
      <TaskCard
        task={{ ...task, labels: ["Deep work", "Waiting"], labelColorTokens: ["blue", "amber"] }}
      />
    );

    expect(html.indexOf('data-label-color="blue"')).toBeLessThan(html.indexOf(">Deep work</span>"));
    expect(html.indexOf('data-label-color="amber"')).toBeLessThan(html.indexOf(">Waiting</span>"));
    expect(html.match(/data-label-indicator="tag"/g)).toHaveLength(2);
    expect(html).not.toContain("data-task-label-trigger");
  });

  it("renders recurrence as quiet accessible task metadata", () => {
    const active = renderToStaticMarkup(
      <TaskCard task={{ ...task, recurrenceStatus: "active" }} />
    );
    const paused = renderToStaticMarkup(
      <TaskCard task={{ ...task, recurrenceStatus: "paused" }} />
    );

    expect(active).toContain('aria-label="Repeating task"');
    expect(active).toContain('aria-label="View details for Prepare weekly review. Repeating task"');
    expect(active).not.toContain(">Paused<");
    expect(paused).toContain('aria-label="Repeating task, paused"');
    expect(paused).toContain(
      'aria-label="View details for Prepare weekly review. Repeating task, paused"'
    );
    expect(paused).toContain(">Paused<");
  });

  it("renders active external work without treating it as task ownership or completion", () => {
    const html = renderToStaticMarkup(
      <TaskCard
        task={{
          ...task,
          workSessions: [
            {
              id: "session-1",
              provider: "codex",
              clientName: "Codex",
              role: "worker",
              status: "working",
              referenceUrl: "codex://task/thread-123",
              updatedAt: "2026-08-20T10:00:00.000Z"
            },
            {
              id: "session-2",
              provider: "review",
              clientName: "Review bot",
              role: "reviewer",
              status: "waiting",
              referenceUrl: null,
              updatedAt: "2026-08-20T10:01:00.000Z"
            },
            {
              id: "session-3",
              provider: "verify",
              clientName: "Verifier",
              role: "verifier",
              status: "completed",
              referenceUrl: "javascript:alert(1)",
              updatedAt: "2026-08-20T10:02:00.000Z"
            }
          ]
        }}
      />
    );

    expect(html).toContain('href="codex://task/thread-123"');
    expect(html).toContain('aria-label="Review bot, reviewer, waiting"');
    expect(html).not.toContain("javascript:alert");
    expect(html).not.toContain("Verifier");
    expect(
      getTaskMetadata({
        ...task,
        workSessions: [
          {
            id: "session-1",
            provider: "codex",
            clientName: "Codex",
            role: "worker",
            status: "working",
            referenceUrl: null,
            updatedAt: "2026-08-20T10:00:00.000Z"
          }
        ]
      })
    ).toContain("External work Codex");
  });

  it("uses a supplied recurrence action in the standard task action order", () => {
    const html = renderToStaticMarkup(
      <TaskCard
        task={{ ...task, recurrenceStatus: "active" }}
        recurrenceControl={<button type="button">Repeat control</button>}
      />
    );

    expect(html).toContain('data-task-card-property-control="recurrence"');
    expect(html).toContain(">Repeat control<");
    expect(html).not.toContain('role="img" aria-label="Repeating task"');
    expect(html.indexOf(`Complete: ${task.title}`)).toBeLessThan(html.indexOf(">Repeat control<"));
  });

  it("renders an accessible collapsed checklist disclosure when inline content is supplied", () => {
    const html = renderToStaticMarkup(
      <TaskCard
        task={{ ...task, checklistProgress: { completed: 1, total: 2 } }}
        checklistExpandedContent={<div>Checklist editor</div>}
      />
    );

    expect(html).toContain(`aria-label="Expand checklist for ${task.title}: 1 of 2 complete, 1/2"`);
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("Checklist editor");
  });

  it("renders a reminder summary without hiding its timezone or delivery state", () => {
    const scheduled = renderToStaticMarkup(
      <TaskCard
        task={{
          ...task,
          reminderLabel: "Jul 30 · 09:00",
          reminderStatus: "scheduled",
          reminderTimeZone: "Europe/Zagreb"
        }}
      />
    );
    const suspended = renderToStaticMarkup(
      <TaskCard
        task={{
          ...task,
          reminderLabel: "Jul 30 · 09:00",
          reminderStatus: "suspended",
          reminderTimeZone: "Europe/Zagreb"
        }}
      />
    );

    expect(scheduled).toContain('aria-label="Reminder Jul 30 · 09:00 Europe/Zagreb"');
    expect(suspended).toContain(
      'aria-label="Reminder Jul 30 · 09:00 Europe/Zagreb. Notifications paused"'
    );
    expect(suspended).toContain("Jul 30 · 09:00 · Paused");
  });
});
