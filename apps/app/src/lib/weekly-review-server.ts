import type { TaskQueryTask } from "@uredan/application";

import { createBrowserTaskApplication } from "./task-application-server";
import { createTaskSystemContextForOwner } from "./task-system-server";
import { dateInTimeZone } from "./zoned-date";
import {
  createWeeklyReviewSummary,
  weeklyReviewPeriod,
  type WeeklyReviewItem,
  type WeeklyReviewPrompt,
  type WeeklyReviewSummary
} from "./weekly-review";

const SUMMARY_PAGE_SIZE = 100;
const MAX_SUMMARY_PAGES = 10;

type WeeklyReviewQueryPage = {
  tasks: TaskQueryTask[];
  nextCursor: string | null;
};

export async function collectWeeklyReviewSummary(input: {
  reviewWeekStart: string;
  timeZone: string;
  queryPage(cursor?: string): Promise<WeeklyReviewQueryPage>;
}): Promise<WeeklyReviewSummary> {
  const { periodStart, periodEnd } = weeklyReviewPeriod(input.reviewWeekStart);
  const items: WeeklyReviewItem[] = [];
  let cursor: string | undefined;
  let reachedEarlierTask = false;

  for (let pageNumber = 0; pageNumber < MAX_SUMMARY_PAGES; pageNumber += 1) {
    const page = await input.queryPage(cursor);
    for (const task of page.tasks) {
      if (task.lifecycle.state !== "completed") continue;
      const completedDate = dateInTimeZone(new Date(task.lifecycle.completedAt), input.timeZone);
      if (completedDate > periodEnd) continue;
      if (completedDate < periodStart) {
        reachedEarlierTask = true;
        break;
      }
      items.push({
        id: task.id,
        title: task.title,
        plannedMinutes: task.plannedMinutes,
        completedDate
      });
    }

    if (reachedEarlierTask || page.nextCursor === null) {
      return createWeeklyReviewSummary(input.reviewWeekStart, items);
    }
    cursor = page.nextCursor;
  }

  return createWeeklyReviewSummary(input.reviewWeekStart, items, true);
}

function demoWeeklyReview(reviewWeekStart: string): WeeklyReviewSummary {
  const { periodStart } = weeklyReviewPeriod(reviewWeekStart);
  const completionDates = [1, 3, 5].map((offset) => {
    const date = new Date(`${periodStart}T12:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  });
  return createWeeklyReviewSummary(reviewWeekStart, [
    {
      id: "weekly-review-brief",
      title: "Draft the product brief",
      plannedMinutes: 60,
      completedDate: completionDates[0]!
    },
    {
      id: "weekly-review-navigation",
      title: "Test planner navigation",
      plannedMinutes: 30,
      completedDate: completionDates[1]!
    },
    {
      id: "weekly-review-checklist",
      title: "Prepare the launch checklist",
      plannedMinutes: 45,
      completedDate: completionDates[2]!
    }
  ]);
}

export async function loadWeeklyReviewPrompt(input: {
  mode: "mock" | "live";
  ownerId: string;
  reviewWeekStart: string;
  timeZone: string;
}): Promise<WeeklyReviewPrompt> {
  if (input.mode === "mock") {
    return {
      status: "ready",
      reviewWeekStart: input.reviewWeekStart,
      summary: demoWeeklyReview(input.reviewWeekStart)
    };
  }

  const browser = createBrowserTaskApplication(
    createTaskSystemContextForOwner({
      ownerId: input.ownerId,
      today: input.reviewWeekStart,
      now: new Date()
    })
  );
  const summary = await collectWeeklyReviewSummary({
    reviewWeekStart: input.reviewWeekStart,
    timeZone: input.timeZone,
    async queryPage(cursor) {
      return browser.application.query(browser.principal, {
        view: "completed",
        filters: [],
        sort: "completed_desc",
        limit: SUMMARY_PAGE_SIZE,
        ...(cursor === undefined ? {} : { cursor })
      });
    }
  });
  return { status: "ready", reviewWeekStart: input.reviewWeekStart, summary };
}
