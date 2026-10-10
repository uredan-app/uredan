import { describe, expect, it, vi } from "vitest";

import { createLinearWorkProvider, linearWorkQueries } from "./linear-work-provider";

const workspaceId = "11111111-1111-4111-8111-111111111111";
const viewerId = "22222222-2222-4222-8222-222222222222";
const teamId = "33333333-3333-4333-8333-333333333333";
const backlogId = "44444444-4444-4444-8444-444444444444";
const todoId = "55555555-5555-4555-8555-555555555555";
const triageId = "66666666-6666-4666-8666-666666666666";
const otherId = "77777777-7777-4777-8777-777777777777";
const now = new Date("2026-10-10T00:00:00Z");
const scope = { teams: [{ teamId, projectIds: null, includeUnprojected: true }] };
const viewer = {
  id: viewerId,
  organization: { id: workspaceId, name: "Synthetic", urlKey: "synthetic" }
};
const state = (id: string, type: string) => ({
  id,
  name: type,
  type,
  position: 0,
  updatedAt: now.toISOString(),
  archivedAt: null,
  team: { id: teamId }
});
const team = {
  id: teamId,
  key: "SYN",
  name: "Synthetic",
  organization: { id: workspaceId },
  updatedAt: now.toISOString(),
  archivedAt: null,
  triageEnabled: false,
  triageIssueState: state(triageId, "triage"),
  defaultIssueState: state(todoId, "unstarted"),
  states: {
    nodes: [state(backlogId, "backlog"), state(todoId, "unstarted"), state(triageId, "triage")],
    pageInfo: { hasNextPage: false, endCursor: null }
  }
};
const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers });
function fixture(destination: unknown = team) {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(json({ data: { viewer, team: destination } }));
  return {
    fetch,
    provider: createLinearWorkProvider({
      accessToken: "synthetic-token",
      context: { workspaceId, viewerId },
      fetch,
      now: () => now
    })
  };
}

describe("separate configured-default Linear metadata read", () => {
  it("reads the exact configured default with a fixed v2 query without changing v1 or granting publication", async () => {
    const f = fixture();
    const result = await f.provider.getIssueDestinationV2({ teamId, scope });
    expect(result).toMatchObject({
      version: 2,
      effectiveDefaultCandidate: {
        id: todoId,
        type: "unstarted",
        basis: "configured_team_default"
      },
      liveVerified: false,
      publicationAuthorized: false
    });
    expect(JSON.parse(f.fetch.mock.calls[0]![1]!.body as string)).toEqual({
      query: linearWorkQueries.issueDestinationV2,
      variables: { id: teamId }
    });
    expect(linearWorkQueries.issueDestinationV2).toContain("defaultIssueState");
    expect(linearWorkQueries.issueDestination).not.toContain("defaultIssueState");
    expect(linearWorkQueries.issueDestinationV2).not.toMatch(
      /\b(?:mutation|template|description|email|users|attachments)\b/
    );
    expect(JSON.stringify(result)).not.toMatch(/synthetic-token|states|position|archivedAt/);
  });
  it("resolves enabled Triage from the complete catalog", async () => {
    expect(
      await fixture({ ...team, triageEnabled: true }).provider.getIssueDestinationV2({
        teamId,
        scope
      })
    ).toMatchObject({
      effectiveDefaultCandidate: { id: triageId, type: "triage", basis: "triage_configuration" },
      publicationAuthorized: false
    });
  });
  it.each([
    { ...team, defaultIssueState: null },
    { ...team, triageEnabled: true, defaultIssueState: null },
    { ...team, defaultIssueState: { ...team.defaultIssueState, id: otherId } },
    { ...team, defaultIssueState: { ...team.defaultIssueState, name: "Conflicting" } },
    { ...team, defaultIssueState: { ...team.defaultIssueState, archivedAt: now.toISOString() } },
    {
      ...team,
      defaultIssueState: state(otherId, "future_category"),
      states: { ...team.states, nodes: [...team.states.nodes, state(otherId, "future_category")] }
    },
    { ...team, states: { ...team.states, pageInfo: { hasNextPage: true, endCursor: "next" } } },
    {
      ...team,
      triageEnabled: true,
      states: { ...team.states, nodes: team.states.nodes.filter((s) => s.id !== triageId) }
    }
  ])(
    "fails closed on missing, archived, unknown, conflicting or incomplete default metadata",
    async (t) => {
      await expect(
        fixture(t).provider.getIssueDestinationV2({ teamId, scope })
      ).rejects.toMatchObject({ code: "invalid_response" });
    }
  );
  it("rejects a foreign default relation before returning metadata", async () => {
    await expect(
      fixture({
        ...team,
        defaultIssueState: { ...team.defaultIssueState, team: { id: otherId } }
      }).provider.getIssueDestinationV2({ teamId, scope })
    ).rejects.toMatchObject({ code: "identity_mismatch" });
  });
  it("rejects unselected scope before I/O", async () => {
    const f = fixture();
    await expect(
      f.provider.getIssueDestinationV2({ teamId, scope: { teams: [] } })
    ).rejects.toMatchObject({ code: "scope_mismatch" });
    expect(f.fetch).not.toHaveBeenCalled();
  });
  it("rejects GraphQL partial success", async () => {
    const f = fixture();
    f.fetch.mockResolvedValueOnce(
      json({ data: { viewer, team }, errors: [{ message: "private details" }] })
    );
    await expect(f.provider.getIssueDestinationV2({ teamId, scope })).rejects.toMatchObject({
      code: "invalid_response"
    });
  });
  it("checks current authority before any provider request", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const error = new Error("Changed authority");
    const provider = createLinearWorkProvider({
      accessToken: "synthetic-token",
      context: { workspaceId, viewerId },
      fetch,
      beforeRequest: async () => {
        throw error;
      }
    });
    await expect(provider.getIssueDestinationV2({ teamId, scope })).rejects.toBe(error);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("preserves quota recovery and blocks the next read", async () => {
    const f = fixture();
    const retryAt = new Date(now.getTime() + 120_000);
    f.fetch.mockResolvedValueOnce(
      json({ data: { viewer, team } }, 200, {
        "X-RateLimit-Requests-Remaining": "0",
        "X-RateLimit-Requests-Reset": String(retryAt.getTime())
      })
    );
    await f.provider.getIssueDestinationV2({ teamId, scope });
    await expect(f.provider.getIssueDestinationV2({ teamId, scope })).rejects.toMatchObject({
      code: "rate_limited",
      retryAt
    });
    expect(f.fetch).toHaveBeenCalledOnce();
  });
});
