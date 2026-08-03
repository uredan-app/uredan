import type { TaskQueryTask } from "@uredan/application";
import { describe, expect, it, vi } from "vitest";

import {
  createWeeklyReviewSummary,
  formatPlannedMinutes,
  formatWeeklyReviewPeriod,
  mockWeeklyReviewCompletion,
  shouldOfferWeeklyReview,
  WEEKLY_REVIEW_MOCK_COOKIE_NAME,
  weeklyReviewPeriod
} from "./weekly-review";
import { collectWeeklyReviewSummary } from "./weekly-review-server";

function completedTask(input: {
  id: string;
  title: string;
  completedAt: string;
  plannedMinutes?: number | null;
}): TaskQueryTask {
  return {
    id: input.id,
    version: 1,
    title: input.title,
    notes: null,
    plannedMinutes: input.plannedMinutes ?? null,
    priority: "none",
    organization: { kind: "braindump" },
    placement: { kind: "none" },
    due: null,
    lifecycle: {
      state: "completed",
      completedAt: input.completedAt,
      trashedAt: null
    },
    rolloverCount: 0,
    createdAt: "2026-07-01T08:00:00.000Z",
    updatedAt: input.completedAt,
    checklistProgress: null,
    labels: [],
    recurrenceStatus: null,
    reminder: null
  };
}

describe("weekly review", () => {
  it("offers only the unacknowledged Monday in the saved local week", () => {
    expect(shouldOfferWeeklyReview("2026-08-03", null)).toBe(true);
    expect(shouldOfferWeeklyReview("2026-08-04", null)).toBe(false);
    expect(shouldOfferWeeklyReview("2026-08-03", "2026-08-03")).toBe(false);
    expect(shouldOfferWeeklyReview("2026-08-03", "2026-07-27")).toBe(true);
  });

  it("reads the mock-only completion adapter independently from account logic", () => {
    expect(
      mockWeeklyReviewCompletion(`other=value; ${WEEKLY_REVIEW_MOCK_COOKIE_NAME}=2026-08-03`)
    ).toBe("2026-08-03");
    expect(mockWeeklyReviewCompletion(`${WEEKLY_REVIEW_MOCK_COOKIE_NAME}=not-a-date`)).toBeNull();
  });

  it("formats exact calendar ranges and planned estimates without calling them actual time", () => {
    expect(weeklyReviewPeriod("2026-08-03")).toEqual({
      periodStart: "2026-07-27",
      periodEnd: "2026-08-02"
    });
    expect(formatWeeklyReviewPeriod("2026-07-27", "2026-08-02")).toBe("July 27–August 2, 2026");
    expect(formatPlannedMinutes(45)).toBe("45m");
    expect(formatPlannedMinutes(120)).toBe("2h");
    expect(formatPlannedMinutes(135)).toBe("2h 15m");
    expect(
      createWeeklyReviewSummary("2026-08-03", [
        {
          id: "one",
          title: "One",
          plannedMinutes: 45,
          completedDate: "2026-07-29"
        },
        {
          id: "two",
          title: "Two",
          plannedMinutes: null,
          completedDate: "2026-07-30"
        }
      ])
    ).toMatchObject({ completedCount: 2, estimatedTaskCount: 1, plannedMinutes: 45 });
  });

  it("classifies completion instants in the saved timezone and stops after older work", async () => {
    const pages = [
      {
        tasks: [
          completedTask({
            id: "11111111-1111-4111-8111-111111111111",
            title: "Already this week",
            completedAt: "2026-08-02T22:30:00.000Z",
            plannedMinutes: 20
          }),
          completedTask({
            id: "22222222-2222-4222-8222-222222222222",
            title: "Sunday evening",
            completedAt: "2026-08-02T21:30:00.000Z",
            plannedMinutes: 45
          })
        ],
        nextCursor: "next"
      },
      {
        tasks: [
          completedTask({
            id: "33333333-3333-4333-8333-333333333333",
            title: "Monday morning",
            completedAt: "2026-07-27T00:30:00.000Z",
            plannedMinutes: 30
          }),
          completedTask({
            id: "44444444-4444-4444-8444-444444444444",
            title: "Older work",
            completedAt: "2026-07-26T21:30:00.000Z",
            plannedMinutes: 60
          })
        ],
        nextCursor: "unused"
      }
    ];
    const queryPage = vi.fn(async () => pages.shift()!);

    await expect(
      collectWeeklyReviewSummary({
        reviewWeekStart: "2026-08-03",
        timeZone: "Europe/Zagreb",
        queryPage
      })
    ).resolves.toMatchObject({
      periodStart: "2026-07-27",
      periodEnd: "2026-08-02",
      completedCount: 2,
      estimatedTaskCount: 2,
      plannedMinutes: 75,
      truncated: false,
      items: [
        expect.objectContaining({ title: "Sunday evening", completedDate: "2026-08-02" }),
        expect.objectContaining({ title: "Monday morning", completedDate: "2026-07-27" })
      ]
    });
    expect(queryPage).toHaveBeenCalledTimes(2);
  });

  it("marks a summary partial when newer completion pages exhaust the safety bound", async () => {
    let page = 0;
    const queryPage = vi.fn(async () => {
      page += 1;
      return {
        tasks: [
          completedTask({
            id: `${page.toString().padStart(8, "0")}-1111-4111-8111-111111111111`,
            title: `Current week ${page}`,
            completedAt: "2026-08-03T08:00:00.000Z"
          })
        ],
        nextCursor: `page-${page + 1}`
      };
    });

    await expect(
      collectWeeklyReviewSummary({
        reviewWeekStart: "2026-08-03",
        timeZone: "UTC",
        queryPage
      })
    ).resolves.toMatchObject({ completedCount: 0, truncated: true });
    expect(queryPage).toHaveBeenCalledTimes(10);
  });
});
