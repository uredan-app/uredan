import { describe, expect, it } from "vitest";

import { DEFAULT_PLANNER_TASK_STATUSES } from "./planner";
import {
  matchingTaskStatus,
  sharedTaskStatusOptions,
  sharedTaskStatusValue
} from "./task-status-context";

const workDoing = {
  ...DEFAULT_PLANNER_TASK_STATUSES[2]!,
  id: "work-doing"
};
const personalDoing = {
  ...DEFAULT_PLANNER_TASK_STATUSES[2]!,
  id: "personal-doing"
};
const workCatalog = DEFAULT_PLANNER_TASK_STATUSES.map((status) =>
  status.name === "Doing" ? workDoing : { ...status, id: `work-${status.name}` }
);
const personalCatalog = DEFAULT_PLANNER_TASK_STATUSES.map((status) =>
  status.name === "Doing" ? personalDoing : { ...status, id: `personal-${status.name}` }
);

describe("shared task status options", () => {
  it("returns one task's catalog unchanged", () => {
    expect(sharedTaskStatusOptions([{ statusOptions: DEFAULT_PLANNER_TASK_STATUSES }])).toEqual(
      DEFAULT_PLANNER_TASK_STATUSES
    );
  });

  it("keeps identically identified statuses across a selection", () => {
    expect(
      sharedTaskStatusOptions([
        { statusOptions: DEFAULT_PLANNER_TASK_STATUSES },
        { statusOptions: DEFAULT_PLANNER_TASK_STATUSES }
      ])
    ).toEqual(DEFAULT_PLANNER_TASK_STATUSES);
  });

  it("intersects List-specific catalogs by name and category", () => {
    const shared = sharedTaskStatusOptions([
      { statusOptions: workCatalog },
      { statusOptions: personalCatalog }
    ]);
    expect(shared.map(({ name }) => name)).toEqual(["New", "To Do", "Doing", "Done"]);
    expect(shared.find(({ name }) => name === "Doing")).toEqual(workDoing);
  });

  it("omits Status when any selected task has no catalog", () => {
    expect(
      sharedTaskStatusOptions([
        { statusOptions: DEFAULT_PLANNER_TASK_STATUSES },
        { statusOptions: [] }
      ])
    ).toEqual([]);
  });
});

describe("matching and shared current Status", () => {
  it("maps a shared named Status onto a different catalog identity", () => {
    expect(matchingTaskStatus({ statusOptions: personalCatalog }, workDoing)).toEqual(
      personalDoing
    );
  });

  it("returns the shared current Status when every selected task matches", () => {
    expect(
      sharedTaskStatusValue(
        [
          { status: workDoing, statusOptions: workCatalog },
          { status: personalDoing, statusOptions: personalCatalog }
        ],
        sharedTaskStatusOptions([
          { statusOptions: workCatalog },
          { statusOptions: personalCatalog }
        ])
      )
    ).toEqual(workDoing);
  });

  it("returns null when selected tasks sit in different Statuses", () => {
    expect(
      sharedTaskStatusValue(
        [
          {
            status: DEFAULT_PLANNER_TASK_STATUSES[0],
            statusOptions: DEFAULT_PLANNER_TASK_STATUSES
          },
          { status: DEFAULT_PLANNER_TASK_STATUSES[2], statusOptions: DEFAULT_PLANNER_TASK_STATUSES }
        ],
        DEFAULT_PLANNER_TASK_STATUSES
      )
    ).toBeNull();
  });
});
