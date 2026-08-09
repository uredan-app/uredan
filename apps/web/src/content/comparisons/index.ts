import { calendarPlannerCompetitors } from "@/content/comparisons/competitors/calendar-planners";
import { dailyPlannerCompetitors } from "@/content/comparisons/competitors/daily-planners";
import { taskManagerCompetitors } from "@/content/comparisons/competitors/task-managers";
import { workspaceCompetitors } from "@/content/comparisons/competitors/workspaces";
import { comparisonGroups } from "@/content/comparisons/groups";
import type {
  ComparisonGroup,
  ComparisonRecord,
  CompetitorComparison
} from "@/content/comparisons/model";

export { COMPARISON_REVIEWED_AT, COMPARISON_REVIEWED_LABEL } from "@/content/comparisons/model";
export {
  UREDAN_CURRENT_DESCRIPTION,
  UREDAN_CURRENT_LIMITS,
  UREDAN_CURRENT_SUMMARY,
  UREDAN_PRODUCT_UPDATED_AT,
  UREDAN_PRODUCT_UPDATED_LABEL,
  uredanCurrentCapabilities
} from "@/content/comparisons/uredan";
export type {
  ComparisonFaq,
  ComparisonGroup,
  ComparisonGroupSlug,
  ComparisonRecord,
  CompetitorComparison,
  CompetitorDifference
} from "@/content/comparisons/model";

export { comparisonGroups };

export const competitors = [
  ...dailyPlannerCompetitors,
  ...taskManagerCompetitors,
  ...calendarPlannerCompetitors,
  ...workspaceCompetitors
] as const satisfies readonly CompetitorComparison[];

export const comparisonSlugs = [
  ...comparisonGroups.map(({ slug }) => slug),
  ...competitors.map(({ slug }) => slug)
] as const;

export function getComparisonGroup(slug: string): ComparisonGroup | undefined {
  return comparisonGroups.find((group) => group.slug === slug);
}

export function getCompetitor(slug: string): CompetitorComparison | undefined {
  return competitors.find((competitor) => competitor.slug === slug);
}

export function getComparisonRecord(slug: string): ComparisonRecord | undefined {
  const group = getComparisonGroup(slug);
  if (group) return { kind: "group", group };

  const competitor = getCompetitor(slug);
  if (competitor) return { kind: "competitor", competitor };

  return undefined;
}

export function getCompetitorsForGroup(
  groupSlug: ComparisonGroup["slug"]
): readonly CompetitorComparison[] {
  return competitors.filter((competitor) => competitor.group === groupSlug);
}

export function getRelatedCompetitors(
  competitor: CompetitorComparison,
  limit = 3
): readonly CompetitorComparison[] {
  return competitors
    .filter(
      (candidate) =>
        candidate.slug !== competitor.slug &&
        (candidate.group === competitor.group || candidate.relationship === competitor.relationship)
    )
    .slice(0, limit);
}

export function getCompetitorFaq(competitor: CompetitorComparison) {
  return [
    {
      question: `Is Uredan a good ${competitor.name} alternative?`,
      answer: competitor.bottomLine
    },
    {
      question: `What is the biggest difference between Uredan and ${competitor.name}?`,
      answer: `${competitor.name} focuses on ${competitor.productFocus.toLowerCase()} Uredan keeps a day-first Planner at the center, with rolling day columns, Weekly Backlogs, an optional manual Timeline, Braindump, and a separate personal task library.`
    },
    {
      question: `Who should choose ${competitor.name} instead of Uredan?`,
      answer: `${competitor.bestFor} ${competitor.watchFor}`
    }
  ] as const;
}
