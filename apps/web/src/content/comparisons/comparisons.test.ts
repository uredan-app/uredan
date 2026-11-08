import { describe, expect, it } from "vitest";

import {
  COMPARISON_REVIEWED_AT,
  UREDAN_CURRENT_DESCRIPTION,
  UREDAN_CURRENT_LIMITS,
  UREDAN_CURRENT_SUMMARY,
  UREDAN_PRODUCT_UPDATED_AT,
  comparisonGroups,
  comparisonSlugs,
  competitors,
  getComparisonRecord,
  getCompetitorsForGroup,
  uredanCurrentCapabilities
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

  it("keeps the current Uredan profile separate from the competitor review snapshot", () => {
    expect(UREDAN_PRODUCT_UPDATED_AT).toBe("2026-11-08");
    expect(UREDAN_PRODUCT_UPDATED_AT).not.toBe(COMPARISON_REVIEWED_AT);
    expect(uredanCurrentCapabilities).toHaveLength(4);

    const currentProfile = [
      UREDAN_CURRENT_SUMMARY,
      UREDAN_CURRENT_DESCRIPTION,
      UREDAN_CURRENT_LIMITS,
      ...uredanCurrentCapabilities.flatMap(({ title, description }) => [title, description])
    ].join(" ");

    expect(currentProfile).toMatch(/weekly Backlogs/i);
    expect(currentProfile).toMatch(/manual Timeline/i);
    expect(currentProfile).toMatch(/recurrence/i);
    expect(currentProfile).toMatch(
      /timezone-aware reminders with opt-in background browser notifications/i
    );
    expect(currentProfile).toMatch(/checklists/i);
    expect(currentProfile).toMatch(/Todoist CSV import/i);
    expect(currentProfile).toMatch(/private attachments/i);
    expect(currentProfile).toMatch(/when enabled/i);
    expect(UREDAN_CURRENT_LIMITS).toMatch(/Google Calendar access is read-only/i);
    expect(UREDAN_CURRENT_LIMITS).toMatch(/single-user and web-first/i);
    expect(currentProfile).toMatch(/selected linked GitHub work/i);
    expect(currentProfile).toMatch(/approved ChatGPT and Codex owner cohort/i);
    expect(currentProfile).toMatch(/public connection setup remains unavailable/i);
  });

  it("does not deny the bounded calendar capability in Uredan's comparison claims", () => {
    const claims = [
      UREDAN_CURRENT_LIMITS,
      ...competitors.flatMap(({ differences }) => differences.map(({ uredan }) => uredan)),
      ...comparisonGroups.flatMap(({ introduction, faq }) => [
        introduction,
        ...faq.map(({ answer }) => answer)
      ])
    ];
    for (const claim of claims) {
      expect(claim).not.toMatch(
        /no external calendar|does not connect or import external calendars|external calendar integrations are not offered/i
      );
    }
  });
});
