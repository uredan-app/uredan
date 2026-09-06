import { describe, expect, it } from "vitest";

import {
  availableWorkPlanningDestination,
  createAvailableWorkSearchParams,
  mergeSeenWorkItemIds,
  parseAvailableWorkResponse,
  parseSeenWorkItemIds,
  plannerDateAvailableWorkDestination,
  unseenRenderedWorkItemIds
} from "./use-available-work";

const facets = {
  organizations: ["uredan-app"],
  repositories: [{ owner: "uredan-app", name: "uredan", sourceContainer: "uredan-app/uredan" }]
};

const item = {
  id: "00000000-0000-4000-8000-000000000501",
  provider: "github" as const,
  title: "Review the integration",
  itemKind: "pull_request" as const,
  lifecycleState: "open" as const,
  relationship: "review_requested" as const,
  repository: { owner: "uredan-app", name: "uredan", number: 344 },
  accountLabels: ["uredan-app"],
  externalUrl: "https://github.com/uredan-app/uredan/pull/344",
  providerUpdatedAt: "2026-08-20T10:00:00.000Z",
  lastConfirmedAt: "2026-08-20T10:01:00.000Z",
  stale: false
};

describe("Available work response", () => {
  it("uses the selected Planner day as the deterministic direct Add destination", () => {
    expect(plannerDateAvailableWorkDestination("2026-08-25")).toEqual({
      kind: "planner_date",
      plannedDate: "2026-08-25"
    });
  });

  it("maps shared planning-picker values to canonical Available work destinations", () => {
    expect(availableWorkPlanningDestination(null)).toEqual({ kind: "braindump" });
    expect(availableWorkPlanningDestination("2026-08-26")).toEqual({
      kind: "planner_date",
      plannedDate: "2026-08-26"
    });
    expect(availableWorkPlanningDestination("backlog:2026-08-31")).toEqual({
      kind: "weekly_backlog",
      backlogWeekStart: "2026-08-31"
    });
    expect(availableWorkPlanningDestination("next week")).toBeUndefined();
  });

  it("accepts a privacy-minimal canonical GitHub projection", () => {
    expect(
      parseAvailableWorkResponse({
        items: [item],
        nextCursor: null,
        sourcesConfigured: true,
        facets
      })
    ).toMatchObject({ items: [item] });
  });

  it("accepts a Discussion projection without requiring Issue or Pull Request identity", () => {
    const discussion = {
      ...item,
      itemKind: "discussion" as const,
      relationship: "author" as const,
      repository: { owner: "uredan-app", name: "uredan", number: 524 },
      externalUrl: "https://github.com/uredan-app/uredan/discussions/524"
    };
    expect(
      parseAvailableWorkResponse({
        items: [discussion],
        nextCursor: null,
        sourcesConfigured: true,
        facets
      })
    ).toMatchObject({ items: [discussion] });
  });

  it("rejects raw payload fields and URLs that disagree with authoritative identity", () => {
    expect(() =>
      parseAvailableWorkResponse({
        items: [{ ...item, body: "secret provider content" }],
        nextCursor: null,
        sourcesConfigured: true,
        facets
      })
    ).toThrow();
    expect(() =>
      parseAvailableWorkResponse({
        items: [{ ...item, externalUrl: "https://evil.example/uredan-app/uredan/pull/344" }],
        nextCursor: null,
        sourcesConfigured: true,
        facets
      })
    ).toThrow();
  });

  it("builds one stable query for organization, repository, status, and update date", () => {
    const search = createAvailableWorkSearchParams(
      {
        query: " roadmap ",
        itemKind: "issue",
        relationship: "author",
        organization: "uredan-app",
        repository: "uredan-app/uredan",
        lifecycle: "closed",
        updated: "week"
      },
      {
        cursor: "next-page",
        now: new Date("2026-08-25T12:00:00.000Z")
      }
    );

    expect(Object.fromEntries(search)).toEqual({
      pageSize: "25",
      cursor: "next-page",
      query: "roadmap",
      itemKind: "issue",
      relationship: "author",
      sourceOrganization: "uredan-app",
      sourceContainer: "uredan-app/uredan",
      lifecycleState: "closed",
      updatedAfter: "2026-08-18T12:00:00.000Z"
    });
  });

  it("keeps the device seen ledger bounded, versioned, and content-free", () => {
    const ids = Array.from(
      { length: 510 },
      (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`
    );
    const merged = mergeSeenWorkItemIds(ids.slice(10), ids.slice(0, 20));
    expect(merged).toHaveLength(500);
    expect(merged.slice(0, 20)).toEqual(ids.slice(0, 20));
    expect(parseSeenWorkItemIds(JSON.stringify({ version: 1, itemIds: merged }))).toEqual(merged);
    expect(parseSeenWorkItemIds(JSON.stringify({ version: 2, itemIds: merged }))).toEqual([]);
    expect(parseSeenWorkItemIds('{"version":1,"itemIds":[],"title":"private"}')).toEqual([]);
  });

  it("identifies only newly rendered item IDs before acknowledging the page", () => {
    const seenId = "00000000-0000-4000-8000-000000000501";
    const newId = "00000000-0000-4000-8000-000000000502";

    expect(unseenRenderedWorkItemIds([seenId], [seenId, newId, newId])).toEqual([newId]);
    expect(unseenRenderedWorkItemIds([seenId, newId], [seenId, newId])).toEqual([]);
  });
});
