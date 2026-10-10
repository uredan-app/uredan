import { describe, expect, it, vi } from "vitest";

import { createLinearWorkProvider, linearWorkQueries } from "./linear-work-provider";

const workspaceId = "11111111-1111-4111-8111-111111111111";
const viewerId = "22222222-2222-4222-8222-222222222222";
const teamId = "33333333-3333-4333-8333-333333333333";
const foreignId = "44444444-4444-4444-8444-444444444444";
const backlogId = "55555555-5555-4555-8555-555555555555";
const triageId = "66666666-6666-4666-8666-666666666666";
const todoId = "77777777-7777-4777-8777-777777777777";
const now = new Date("2026-10-09T00:00:00Z");
const scope = { teams: [{ teamId, projectIds: null, includeUnprojected: true }] };
const viewer = {
  id: viewerId,
  organization: { id: workspaceId, name: "Synthetic workspace", urlKey: "synthetic" }
};
const state = (id = backlogId, type = "backlog", position = 10) => ({
  id,
  name: type === "backlog" ? "Incoming work" : type === "triage" ? "Intake" : "Todo",
  type,
  position,
  updatedAt: now.toISOString(),
  archivedAt: null,
  team: { id: teamId }
});
const team = {
  id: teamId,
  key: "SYN",
  name: "Synthetic team",
  organization: { id: workspaceId },
  updatedAt: now.toISOString(),
  archivedAt: null,
  triageEnabled: false,
  triageIssueState: null,
  states: {
    nodes: [state(todoId, "unstarted", 0), state()],
    pageInfo: { hasNextPage: false, endCursor: null }
  }
};
const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(value), { status, headers });
const fixture = (data: unknown = { viewer, team }) => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json({ data }));
  const provider = createLinearWorkProvider({
    accessToken: "synthetic-token",
    context: { workspaceId, viewerId },
    fetch,
    now: () => now
  });
  return { fetch, provider };
};

describe("Linear issue destination metadata read", () => {
  it("uses one fixed read and the documented first Backlog candidate instead of Todo or a UI default", async () => {
    const f = fixture({
      viewer,
      team: {
        ...team,
        states: { ...team.states, nodes: [...team.states.nodes, state(foreignId, "backlog", 30)] }
      }
    });
    const result = await f.provider.getIssueDestination({ teamId, scope });
    expect(result).toMatchObject({
      workspace: { id: workspaceId, name: "Synthetic workspace" },
      viewerId,
      team: { id: teamId, key: "SYN", name: "Synthetic team" },
      selectedTeam: scope.teams[0],
      apiDefaultCandidate: {
        id: backlogId,
        name: "Incoming work",
        type: "backlog",
        basis: "documented_api_default"
      },
      liveVerified: false,
      publicationAuthorized: false
    });
    expect(result.catalogDigest).toMatch(/^[a-f0-9]{64}$/);
    const [endpoint, init] = f.fetch.mock.calls[0]!;
    expect(endpoint).toBe("https://api.linear.app/graphql");
    expect(init).toMatchObject({ method: "POST", redirect: "error", cache: "no-store" });
    expect(JSON.parse(init!.body as string)).toEqual({
      query: linearWorkQueries.issueDestination,
      variables: { id: teamId }
    });
    expect(linearWorkQueries.issueDestination).not.toMatch(
      /\b(?:mutation|defaultIssueState|template|description|email|users|attachments)\b/
    );
    expect(linearWorkQueries.issueDestination).toContain(
      "states(first: 100, includeArchived: false)"
    );
    expect(JSON.stringify(result)).not.toMatch(/synthetic-token|states|position|archivedAt/);
  });

  it("uses the exact Triage candidate when Triage is enabled", async () => {
    const f = fixture({
      viewer,
      team: { ...team, triageEnabled: true, triageIssueState: state(triageId, "triage") }
    });
    const result = await f.provider.getIssueDestination({ teamId, scope });
    expect(result.apiDefaultCandidate).toMatchObject({
      id: triageId,
      name: "Intake",
      type: "triage"
    });
    expect(result.publicationAuthorized).toBe(false);
  });

  it.each(["duplicate", "future_category"])(
    "retains an unrelated %s category in the catalog without replacing Backlog",
    async (type) => {
      const base = await fixture().provider.getIssueDestination({ teamId, scope });
      const f = fixture({
        viewer,
        team: {
          ...team,
          states: { ...team.states, nodes: [...team.states.nodes, state(foreignId, type, -100)] }
        }
      });
      const result = await f.provider.getIssueDestination({ teamId, scope });
      expect(result.apiDefaultCandidate).toEqual(base.apiDefaultCandidate);
      expect(result.catalogDigest).not.toBe(base.catalogDigest);
      expect(result).toMatchObject({ liveVerified: false, publicationAuthorized: false });
      expect(f.fetch).toHaveBeenCalledOnce();
    }
  );

  it.each(["", "a".repeat(65), " duplicate", "Duplicate", "future-category", "bad\u202etype"])(
    "rejects malformed workflow category %j even when Backlog is valid",
    async (type) => {
      const f = fixture({
        viewer,
        team: {
          ...team,
          states: { ...team.states, nodes: [...team.states.nodes, state(foreignId, type)] }
        }
      });
      await expect(f.provider.getIssueDestination({ teamId, scope })).rejects.toMatchObject({
        code: "invalid_response"
      });
    }
  );

  it.each([
    { teams: [] },
    { teams: [{ ...scope.teams[0]!, teamId: foreignId }] },
    { teams: [{ teamId, projectIds: [], includeUnprojected: false }] }
  ])("rejects an unselected or ineffective scope before I/O", async (scope) => {
    const f = fixture();
    await expect(f.provider.getIssueDestination({ teamId, scope })).rejects.toMatchObject({
      code: "scope_mismatch"
    });
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it("preserves project-only selected team restrictions without authorizing project or issue creation", async () => {
    const f = fixture();
    const selected = { teamId, projectIds: [foreignId], includeUnprojected: false };
    expect(
      await f.provider.getIssueDestination({ teamId, scope: { teams: [selected] } })
    ).toMatchObject({ selectedTeam: selected, publicationAuthorized: false });
  });

  it.each([null, { ...team, archivedAt: now.toISOString() }])(
    "reports missing/archived teams as unavailable without claiming deletion",
    async (team) => {
      const f = fixture({ viewer, team });
      await expect(f.provider.getIssueDestination({ teamId, scope })).rejects.toMatchObject({
        code: "resource_unavailable"
      });
    }
  );

  it.each([
    { ...team, id: foreignId },
    { ...team, organization: { id: foreignId } },
    {
      ...team,
      states: {
        ...team.states,
        nodes: [state(), { ...state(todoId, "unstarted"), team: { id: foreignId } }]
      }
    },
    {
      ...team,
      triageEnabled: true,
      triageIssueState: { ...state(triageId, "triage"), team: { id: foreignId } }
    }
  ])("rejects foreign team/workflow identities", async (team) => {
    const f = fixture({ viewer, team });
    await expect(f.provider.getIssueDestination({ teamId, scope })).rejects.toMatchObject({
      code: "identity_mismatch"
    });
  });

  it.each([
    { ...team, states: { nodes: [state()], pageInfo: { hasNextPage: true, endCursor: "next" } } },
    { ...team, states: { ...team.states, nodes: [state(), state()] } },
    { ...team, states: { ...team.states, nodes: [] } },
    { ...team, states: { ...team.states, nodes: [{ ...state(), archivedAt: now.toISOString() }] } },
    { ...team, states: { ...team.states, nodes: [state(todoId, "unstarted")] } },
    { ...team, states: { ...team.states, nodes: [state(), state(foreignId, "backlog")] } },
    { ...team, triageEnabled: true },
    { ...team, triageEnabled: true, triageIssueState: state() },
    { ...team, triageEnabled: true, triageIssueState: state(triageId, "future_category") },
    {
      ...team,
      triageEnabled: true,
      triageIssueState: { ...state(triageId, "triage"), archivedAt: now.toISOString() }
    },
    {
      ...team,
      triageEnabled: true,
      triageIssueState: state(triageId, "triage"),
      states: {
        ...team.states,
        nodes: [{ ...state(triageId, "triage"), name: "Conflicting intake" }]
      }
    },
    { ...team, states: { ...team.states, nodes: [state(backlogId, "future_category")] } }
  ])("fails closed on incomplete, ambiguous or unsupported destination metadata", async (team) => {
    const f = fixture({ viewer, team });
    await expect(f.provider.getIssueDestination({ teamId, scope })).rejects.toMatchObject({
      code: "invalid_response"
    });
  });

  it("rejects GraphQL partial success even with complete-looking destination metadata", async () => {
    const f = fixture();
    f.fetch.mockResolvedValueOnce(
      json({ data: { viewer, team }, errors: [{ message: "private provider details" }] })
    );
    await expect(f.provider.getIssueDestination({ teamId, scope })).rejects.toMatchObject({
      code: "invalid_response",
      message: "Linear work could not be read."
    });
  });

  it.each([401, 403])("rejects permission failure %s", async (status) => {
    const f = fixture();
    f.fetch.mockResolvedValueOnce(json({ data: { viewer, team } }, status));
    await expect(f.provider.getIssueDestination({ teamId, scope })).rejects.toMatchObject({
      code: "permission_required"
    });
  });

  it("preserves a final-read quota reset and blocks another read before I/O", async () => {
    const f = fixture();
    const reset = new Date(now.getTime() + 120_000);
    f.fetch.mockResolvedValueOnce(
      json({ data: { viewer, team } }, 200, {
        "X-RateLimit-Requests-Remaining": "0",
        "X-RateLimit-Requests-Reset": String(reset.getTime())
      })
    );
    await f.provider.getIssueDestination({ teamId, scope });
    expect(f.provider.getRetryAt()).toEqual(reset);
    await expect(f.provider.getIssueDestination({ teamId, scope })).rejects.toMatchObject({
      code: "rate_limited",
      retryAt: reset
    });
    expect(f.fetch).toHaveBeenCalledOnce();
  });

  it("uses the existing before-request authority fence without issuing a provider request", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const failure = new Error("Changed local authority");
    const source = createLinearWorkProvider({
      accessToken: "synthetic-token",
      context: { workspaceId, viewerId },
      fetch,
      beforeRequest: async () => {
        throw failure;
      }
    });
    await expect(source.getIssueDestination({ teamId, scope })).rejects.toBe(failure);
    expect(fetch).not.toHaveBeenCalled();
  });
});
