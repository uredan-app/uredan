import { describe, expect, it } from "vitest";

import {
  parseAvailableWorkResponse,
  plannerDateAvailableWorkDestination
} from "./use-available-work";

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

  it("accepts a privacy-minimal canonical GitHub projection", () => {
    expect(
      parseAvailableWorkResponse({ items: [item], nextCursor: null, sourcesConfigured: true })
    ).toMatchObject({ items: [item] });
  });

  it("rejects raw payload fields and URLs that disagree with authoritative identity", () => {
    expect(() =>
      parseAvailableWorkResponse({
        items: [{ ...item, body: "secret provider content" }],
        nextCursor: null,
        sourcesConfigured: true
      })
    ).toThrow();
    expect(() =>
      parseAvailableWorkResponse({
        items: [{ ...item, externalUrl: "https://evil.example/uredan-app/uredan/pull/344" }],
        nextCursor: null,
        sourcesConfigured: true
      })
    ).toThrow();
  });
});
