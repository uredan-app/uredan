import { describe, expect, it } from "vitest";

import {
  COMPARISON_REVIEWED_AT,
  comparisonGroups,
  comparisonSlugs,
  competitors,
  getComparisonRecord,
  getCompetitorsForGroup
} from "@/content/comparisons";

describe("comparison catalog", () => {
  it("publishes a substantial, classified competitor set", () => {
    expect(competitors.length).toBeGreaterThanOrEqual(15);
    expect(
      competitors.filter(({ relationship }) => relationship === "Direct alternative")
    ).not.toHaveLength(0);
    expect(
      competitors.filter(({ relationship }) => relationship === "Adjacent alternative")
    ).not.toHaveLength(0);
    expect(
      competitors.filter(({ relationship }) => relationship === "Indirect alternative")
    ).not.toHaveLength(0);
  });

  it("keeps route slugs unique, static, and resolvable", () => {
    expect(new Set(comparisonSlugs).size).toBe(comparisonSlugs.length);

    for (const slug of comparisonSlugs) {
      expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(getComparisonRecord(slug)).toBeDefined();
    }
  });

  it("keeps every group populated and every competitor connected", () => {
    const knownGroups = new Set(comparisonGroups.map(({ slug }) => slug));

    for (const group of comparisonGroups) {
      expect(getCompetitorsForGroup(group.slug).length).toBeGreaterThanOrEqual(3);
      expect(group.decisionCriteria).toHaveLength(3);
      expect(group.faq).toHaveLength(3);
      expect(group.reviewedAt).toBe(COMPARISON_REVIEWED_AT);
    }

    for (const competitor of competitors) {
      expect(knownGroups.has(competitor.group)).toBe(true);
    }
  });

  it("requires unique, decision-useful content and current first-party sources", () => {
    const descriptions = new Set<string>();
    const summaries = new Set<string>();
    const verdicts = new Set<string>();

    for (const competitor of competitors) {
      expect(competitor.seoDescription.length).toBeGreaterThanOrEqual(110);
      expect(competitor.seoDescription.length).toBeLessThanOrEqual(180);
      expect(descriptions.has(competitor.seoDescription)).toBe(false);
      expect(summaries.has(competitor.summary)).toBe(false);
      expect(verdicts.has(competitor.bottomLine)).toBe(false);

      descriptions.add(competitor.seoDescription);
      summaries.add(competitor.summary);
      verdicts.add(competitor.bottomLine);

      expect(new URL(competitor.officialUrl).protocol).toBe("https:");
      expect(new URL(competitor.sourceUrl).protocol).toBe("https:");
      expect(competitor.sourceLabel.length).toBeGreaterThan(5);
      expect(competitor.reviewedAt).toBe(COMPARISON_REVIEWED_AT);
      expect(competitor.strengths).toHaveLength(3);
      expect(competitor.uredanStrengths).toHaveLength(3);
      expect(competitor.differences).toHaveLength(4);
      expect(new Set(competitor.differences.map(({ topic }) => topic)).size).toBe(4);
      expect(competitor.switchSteps).toHaveLength(3);
    }
  });
});
