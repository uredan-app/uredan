export const COMPARISON_REVIEWED_AT = "2026-07-28";
export const COMPARISON_REVIEWED_LABEL = "July 28, 2026";

export type ComparisonGroupSlug =
  | "daily-planner-apps"
  | "task-management-apps"
  | "calendar-and-auto-scheduling-apps"
  | "project-and-workspace-tools";

export type ComparisonFaq = {
  question: string;
  answer: string;
};

export type ComparisonGroup = {
  slug: ComparisonGroupSlug;
  name: string;
  relationship: "Direct competitors" | "Adjacent alternatives" | "Indirect alternatives";
  eyebrow: string;
  description: string;
  introduction: string;
  decisionCriteria: readonly {
    title: string;
    description: string;
  }[];
  faq: readonly ComparisonFaq[];
  reviewedAt: string;
};

export type CompetitorDifference = {
  topic: string;
  uredan: string;
  competitor: string;
};

export type CompetitorComparison = {
  slug: string;
  name: string;
  group: ComparisonGroupSlug;
  relationship: "Direct alternative" | "Adjacent alternative" | "Indirect alternative";
  officialUrl: string;
  sourceUrl: string;
  sourceLabel: string;
  seoDescription: string;
  summary: string;
  productFocus: string;
  bestFor: string;
  watchFor: string;
  strengths: readonly [string, string, string];
  uredanStrengths: readonly [string, string, string];
  differences: readonly [
    CompetitorDifference,
    CompetitorDifference,
    CompetitorDifference,
    CompetitorDifference
  ];
  switchSteps: readonly [string, string, string];
  bottomLine: string;
  reviewedAt: string;
};

export type ComparisonRecord =
  | {
      kind: "group";
      group: ComparisonGroup;
    }
  | {
      kind: "competitor";
      competitor: CompetitorComparison;
    };
