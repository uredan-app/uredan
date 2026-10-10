import { describe, expect, it } from "vitest";

import {
  linearIssueDestinationContextV1Schema,
  linearIssueDestinationContextV2Schema,
  resolveLinearIssueDestinationContextV1,
  resolveLinearIssueDestinationContextV2
} from "../src";

const workspaceId = "11111111-1111-4111-8111-111111111111";
const viewerId = "22222222-2222-4222-8222-222222222222";
const teamId = "33333333-3333-4333-8333-333333333333";
const backlogId = "44444444-4444-4444-8444-444444444444";
const todoId = "55555555-5555-4555-8555-555555555555";
const triageId = "66666666-6666-4666-8666-666666666666";
const otherId = "77777777-7777-4777-8777-777777777777";
const time = "2026-10-10T00:00:00Z";
const state = (id: string, type: string, position: number) => ({
  id,
  name: type === "unstarted" ? "Todo" : type,
  type,
  position,
  updatedAt: time,
  teamId
});
const metadata = () => ({
  workspace: { id: workspaceId, name: "Synthetic workspace" },
  viewerId,
  team: { id: teamId, key: "SYN", name: "Synthetic team" },
  teamUpdatedAt: time,
  selectedTeam: { teamId, projectIds: [triageId, otherId], includeUnprojected: true },
  triageEnabled: false,
  triageState: state(triageId, "triage", -10),
  defaultState: state(todoId, "unstarted", 20),
  states: [
    state(backlogId, "backlog", 0),
    state(todoId, "unstarted", 20),
    state(triageId, "triage", -10)
  ],
  lastConfirmedAt: time
});

describe("separate configured Linear default context v2", () => {
  it("resolves exact configured Todo while frozen v1 still reports the documented Backlog candidate", () => {
    const input = metadata();
    const { defaultState: _defaultState, ...v1Input } = input;
    const v1 = resolveLinearIssueDestinationContextV1(v1Input);
    const v2 = resolveLinearIssueDestinationContextV2(input);
    expect(v1.apiDefaultCandidate).toMatchObject({ id: backlogId, type: "backlog" });
    expect(v2).toMatchObject({
      version: 2,
      effectiveDefaultCandidate: {
        id: todoId,
        type: "unstarted",
        basis: "configured_team_default"
      },
      liveVerified: false,
      publicationAuthorized: false
    });
    expect(linearIssueDestinationContextV1Schema.safeParse(v2).success).toBe(false);
    expect(linearIssueDestinationContextV2Schema.safeParse(v1).success).toBe(false);
  });

  it("uses exact Triage when enabled while binding changes in the configured team default", () => {
    const input = { ...metadata(), triageEnabled: true };
    const result = resolveLinearIssueDestinationContextV2(input);
    expect(result.effectiveDefaultCandidate).toMatchObject({
      id: triageId,
      type: "triage",
      basis: "triage_configuration"
    });
    expect(
      resolveLinearIssueDestinationContextV2({ ...input, defaultState: input.states[0]! })
        .catalogDigest
    ).not.toBe(result.catalogDigest);
  });

  it("keeps equivalent catalog/project ordering, fetch times and timestamp spelling stable", () => {
    const input = metadata();
    const changed = {
      ...input,
      teamUpdatedAt: "2026-10-10T00:00:00+00:00",
      lastConfirmedAt: "2026-10-10T01:00:00Z",
      states: [...input.states]
        .reverse()
        .map((s) => ({ ...s, updatedAt: "2026-10-10T00:00:00+00:00" })),
      selectedTeam: {
        ...input.selectedTeam,
        projectIds: [...input.selectedTeam.projectIds].reverse()
      }
    };
    expect(resolveLinearIssueDestinationContextV2(changed).catalogDigest).toBe(
      resolveLinearIssueDestinationContextV2(input).catalogDigest
    );
  });

  it.each([
    (x: ReturnType<typeof metadata>) => {
      x.defaultState = x.states[0]!;
    },
    (x: ReturnType<typeof metadata>) => {
      x.triageEnabled = true;
    },
    (x: ReturnType<typeof metadata>) => {
      x.viewerId = otherId;
    },
    (x: ReturnType<typeof metadata>) => {
      x.workspace.name = "Renamed";
    },
    (x: ReturnType<typeof metadata>) => {
      x.selectedTeam.projectIds.pop();
    },
    (x: ReturnType<typeof metadata>) => {
      x.selectedTeam.includeUnprojected = false;
    },
    (x: ReturnType<typeof metadata>) => {
      x.teamUpdatedAt = "2026-10-10T01:00:00Z";
    },
    (x: ReturnType<typeof metadata>) => {
      x.states.push(state(otherId, "duplicate", -100));
    }
  ])("binds default, authority, selection and every catalog state", (change) => {
    const input = metadata();
    change(input);
    expect(resolveLinearIssueDestinationContextV2(input).catalogDigest).not.toBe(
      resolveLinearIssueDestinationContextV2(metadata()).catalogDigest
    );
  });

  it.each([
    { ...metadata(), defaultState: null },
    { ...metadata(), triageEnabled: true, defaultState: null },
    { ...metadata(), defaultState: { ...metadata().defaultState, id: otherId } },
    { ...metadata(), defaultState: { ...metadata().defaultState, teamId: otherId } },
    { ...metadata(), defaultState: { ...metadata().defaultState, name: "Conflicting relation" } },
    { ...metadata(), states: [...metadata().states, metadata().states[0]!] },
    { ...metadata(), states: [] },
    {
      ...metadata(),
      defaultState: state(otherId, "future_category", 0),
      states: [...metadata().states, state(otherId, "future_category", 0)]
    },
    { ...metadata(), defaultState: metadata().triageState },
    { ...metadata(), triageEnabled: true, triageState: null },
    { ...metadata(), triageEnabled: true, triageState: metadata().defaultState },
    { ...metadata(), selectedTeam: { ...metadata().selectedTeam, teamId: otherId } },
    { ...metadata(), selectedTeam: { teamId, projectIds: [], includeUnprojected: false } }
  ])(
    "rejects missing, conflicting, foreign or unsupported defaults without guessing Backlog",
    (input) => {
      expect(() => resolveLinearIssueDestinationContextV2(input)).toThrow();
    }
  );
});
