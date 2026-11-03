// @vitest-environment happy-dom

import { ROLLOVER_COACHING_COPY, RolloverCoachingNotice } from "@uredan/ui";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlannerTask } from "./planner";
import {
  acknowledgeRolloverCoaching,
  EMPTY_ROLLOVER_COACHING_STATE,
  parseRolloverCoachingState,
  resetRolloverCoachingCache,
  ROLLOVER_COACHING_MAX_ENTRIES,
  ROLLOVER_COACHING_REPEAT_INTERVAL,
  ROLLOVER_COACHING_THRESHOLD,
  rolloverCoachingStorageKey,
  selectRolloverCoachingTask,
  useRolloverCoaching
} from "./rollover-coaching";
import { dateInTimeZone } from "./zoned-date";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const today = "2026-11-03";

function task(overrides: Partial<PlannerTask> & Pick<PlannerTask, "id">): PlannerTask {
  return {
    title: `Task ${overrides.id}`,
    priority: "none",
    plannedDate: today,
    backlogWeekStart: null,
    completed: false,
    rolloverCount: ROLLOVER_COACHING_THRESHOLD,
    sortKey: 1024,
    ...overrides
  };
}

function select(
  tasks: PlannerTask[],
  options: Partial<Parameters<typeof selectRolloverCoachingTask>[1]> = {}
) {
  return selectRolloverCoachingTask(tasks, {
    today,
    readOnly: false,
    state: EMPTY_ROLLOVER_COACHING_STATE,
    ...options
  });
}

describe("rollover coaching selection", () => {
  it("suggests a Today task only once it reaches the threshold", () => {
    expect(ROLLOVER_COACHING_THRESHOLD).toBe(3);
    expect(select([task({ id: "a", rolloverCount: 2 })])).toBeNull();
    expect(select([task({ id: "a", rolloverCount: 3 })])?.id).toBe("a");
  });

  it("ignores completed, trashed, checklist, and non-Today tasks", () => {
    expect(
      select([
        task({ id: "done", completed: true, rolloverCount: 9 }),
        task({ id: "trash", trashed: true, rolloverCount: 9 }),
        task({ id: "child", parentTaskId: "parent", rolloverCount: 9 }),
        task({ id: "tomorrow", plannedDate: "2026-11-04", rolloverCount: 9 }),
        task({ id: "braindump", plannedDate: null, rolloverCount: 9 })
      ])
    ).toBeNull();
  });

  it("chooses the most carried-forward task and keeps Today's order for ties", () => {
    expect(
      select([
        task({ id: "first", rolloverCount: 4 }),
        task({ id: "most", rolloverCount: 7 }),
        task({ id: "tied", rolloverCount: 7 })
      ])?.id
    ).toBe("most");
  });

  it("shows nothing while access is read-only", () => {
    expect(select([task({ id: "a", rolloverCount: 8 })], { readOnly: true })).toBeNull();
  });

  it("allows one resolution per local day and suppresses the task until it rolls three more times", () => {
    const acknowledged = acknowledgeRolloverCoaching(
      EMPTY_ROLLOVER_COACHING_STATE,
      { id: "a", rolloverCount: 3 },
      today
    );
    const other = task({ id: "b", rolloverCount: 5 });

    // Rate limit: no other suggestion on the same local day.
    expect(select([task({ id: "a" }), other], { state: acknowledged })).toBeNull();

    const nextDay = "2026-11-04";
    // The kept task stays quiet; another eligible task may appear.
    expect(
      select(
        [
          task({ id: "a", plannedDate: nextDay, rolloverCount: 4 }),
          { ...other, plannedDate: nextDay }
        ],
        {
          today: nextDay,
          state: acknowledged
        }
      )?.id
    ).toBe("b");
    expect(
      select(
        [
          task({
            id: "a",
            plannedDate: nextDay,
            rolloverCount: 3 + ROLLOVER_COACHING_REPEAT_INTERVAL - 1
          })
        ],
        {
          today: nextDay,
          state: acknowledged
        }
      )
    ).toBeNull();
    expect(
      select(
        [
          task({
            id: "a",
            plannedDate: nextDay,
            rolloverCount: 3 + ROLLOVER_COACHING_REPEAT_INTERVAL
          })
        ],
        {
          today: nextDay,
          state: acknowledged
        }
      )?.id
    ).toBe("a");
  });

  it("uses the saved-timezone day for the daily limit", () => {
    const instant = new Date("2026-11-03T23:30:00.000Z");
    const zagrebToday = dateInTimeZone(instant, "Europe/Zagreb");
    const newYorkToday = dateInTimeZone(instant, "America/New_York");
    expect(zagrebToday).toBe("2026-11-04");
    expect(newYorkToday).toBe("2026-11-03");

    const resolvedInNewYork = acknowledgeRolloverCoaching(
      EMPTY_ROLLOVER_COACHING_STATE,
      { id: "kept", rolloverCount: 3 },
      newYorkToday
    );
    const rolled = task({ id: "rolled", rolloverCount: 3 });

    expect(
      select([{ ...rolled, plannedDate: newYorkToday }], {
        today: newYorkToday,
        state: resolvedInNewYork
      })
    ).toBeNull();
    // After local midnight in the saved timezone, rollover moves work to the new Today
    // and the daily limit resets.
    expect(
      select([{ ...rolled, plannedDate: zagrebToday, rolloverCount: 4 }], {
        today: zagrebToday,
        state: resolvedInNewYork
      })?.id
    ).toBe("rolled");
  });
});

describe("rollover coaching storage", () => {
  it("keeps only valid, bounded entries", () => {
    let state = EMPTY_ROLLOVER_COACHING_STATE;
    for (let index = 0; index < ROLLOVER_COACHING_MAX_ENTRIES + 5; index += 1) {
      state = acknowledgeRolloverCoaching(state, { id: `task-${index}`, rolloverCount: 3 }, today);
    }
    expect(Object.keys(state.acknowledged)).toHaveLength(ROLLOVER_COACHING_MAX_ENTRIES);
    expect(state.acknowledged["task-0"]).toBeUndefined();
    expect(state.acknowledged[`task-${ROLLOVER_COACHING_MAX_ENTRIES + 4}`]).toBe(3);

    expect(parseRolloverCoachingState("not json")).toEqual(EMPTY_ROLLOVER_COACHING_STATE);
    expect(
      parseRolloverCoachingState(
        JSON.stringify({
          acknowledged: { good: 4, negative: -1, fraction: 1.5, text: "3" },
          lastResolvedOn: "yesterday"
        })
      )
    ).toEqual({ acknowledged: { good: 4 }, lastResolvedOn: null });
  });

  it("stores only task IDs and counts", () => {
    const serialized = JSON.stringify(
      acknowledgeRolloverCoaching(
        EMPTY_ROLLOVER_COACHING_STATE,
        task({ id: "a", notes: "secret" }),
        today
      )
    );
    expect(serialized).toBe(`{"acknowledged":{"a":3},"lastResolvedOn":"${today}"}`);
  });
});

describe("rollover coaching copy", () => {
  it("stays nonjudgmental", () => {
    const copy = [
      ROLLOVER_COACHING_COPY.heading,
      ROLLOVER_COACHING_COPY.body("Write the letter"),
      ROLLOVER_COACHING_COPY.keep,
      ROLLOVER_COACHING_COPY.reschedule,
      ROLLOVER_COACHING_COPY.complete,
      ROLLOVER_COACHING_COPY.braindump,
      ROLLOVER_COACHING_COPY.failure
    ]
      .join(" ")
      .toLowerCase();
    for (const word of [
      "overdue",
      "late",
      "behind",
      "again",
      "fail",
      "procrastin",
      "should",
      "!"
    ]) {
      expect(copy).not.toContain(word);
    }
    expect(copy).not.toMatch(/\d/);
  });
});

function CoachingHarness({
  tasks,
  date,
  readOnly = false,
  onComplete = vi.fn()
}: {
  tasks: PlannerTask[];
  date: string;
  readOnly?: boolean;
  onComplete?: () => void | Promise<void>;
}) {
  const [state, acknowledge] = useRolloverCoaching("owner-1");
  const suggested = selectRolloverCoachingTask(tasks, { today: date, readOnly, state });
  if (!suggested) return <p>No suggestion</p>;
  return (
    <RolloverCoachingNotice
      taskTitle={suggested.title}
      currentDate={date}
      rescheduleOptions={[]}
      onKeep={() => acknowledge(suggested, date)}
      onReschedule={() => acknowledge(suggested, date)}
      onComplete={async () => {
        await onComplete();
        acknowledge(suggested, date);
      }}
      onReturnToBraindump={() => acknowledge(suggested, date)}
    />
  );
}

describe("rollover coaching notice in a planner day", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
    resetRolloverCoachingCache();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function render(element: ReactElement) {
    act(() => root.render(element));
  }

  function buttonNamed(name: string) {
    return [...container.querySelectorAll("button")].find(
      (candidate) => candidate.textContent === name
    );
  }

  it("persists Keep today and stays suppressed after a reload", async () => {
    const tasks = [task({ id: "a", title: "Draft the letter", rolloverCount: 3 })];
    render(<CoachingHarness tasks={tasks} date={today} />);
    expect(container.textContent).toContain("“Draft the letter” has carried forward a few times.");

    await act(async () => buttonNamed(ROLLOVER_COACHING_COPY.keep)?.click());
    expect(container.textContent).toBe("No suggestion");
    expect(
      JSON.parse(window.localStorage.getItem(rolloverCoachingStorageKey("owner-1")) ?? "{}")
    ).toEqual({ acknowledged: { a: 3 }, lastResolvedOn: today });

    // A reload reads the stored acknowledgement instead of the in-memory cache.
    act(() => root.unmount());
    resetRolloverCoachingCache();
    root = createRoot(container);
    render(<CoachingHarness tasks={tasks} date="2026-11-05" />);
    expect(container.textContent).toBe("No suggestion");
  });

  it("keeps the notice and records nothing when an action is rejected", async () => {
    const tasks = [task({ id: "a", rolloverCount: 4 })];
    render(
      <CoachingHarness
        tasks={tasks}
        date={today}
        onComplete={async () => {
          throw new Error("Rejected");
        }}
      />
    );
    await act(async () => buttonNamed(ROLLOVER_COACHING_COPY.complete)?.click());
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      ROLLOVER_COACHING_COPY.failure
    );
    expect(window.localStorage.getItem(rolloverCoachingStorageKey("owner-1"))).toBeNull();
  });

  it("does not render for read-only access", () => {
    render(<CoachingHarness tasks={[task({ id: "a", rolloverCount: 9 })]} date={today} readOnly />);
    expect(container.textContent).toBe("No suggestion");
  });
});
