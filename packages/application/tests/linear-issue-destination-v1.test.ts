import { describe, expect, it } from "vitest";

import { resolveLinearIssueDestinationContextV1 } from "../src";

const workspaceId = "11111111-1111-4111-8111-111111111111";
const viewerId = "22222222-2222-4222-8222-222222222222";
const teamId = "33333333-3333-4333-8333-333333333333";
const backlogId = "44444444-4444-4444-8444-444444444444";
const todoId = "55555555-5555-4555-8555-555555555555";
const projectId = "66666666-6666-4666-8666-666666666666";
const secondProjectId = "77777777-7777-4777-8777-777777777777";
const time = "2026-10-09T00:00:00Z";
const metadata = () => ({
  workspace: { id: workspaceId, name: "Synthetic workspace" },
  viewerId,
  team: { id: teamId, key: "SYN", name: "Synthetic team" },
  teamUpdatedAt: time,
  selectedTeam: { teamId, projectIds: [projectId, secondProjectId], includeUnprojected: true },
  triageEnabled: false,
  triageState: null,
  states: [
    {
      id: backlogId,
      name: "Incoming",
      type: "backlog" as const,
      position: 10,
      updatedAt: time,
      teamId
    },
    { id: todoId, name: "Todo", type: "unstarted" as const, position: 0, updatedAt: time, teamId }
  ],
  lastConfirmedAt: time
});

describe("canonical Linear issue destination context", () => {
  it("keeps a stable digest across fetch times, ordering, project ordering and equivalent instants", () => {
    const original = metadata();
    const changed = metadata();
    changed.lastConfirmedAt = "2026-10-09T01:00:00Z";
    changed.teamUpdatedAt = "2026-10-09T00:00:00+00:00";
    changed.states.reverse();
    changed.selectedTeam.projectIds.reverse();
    expect(resolveLinearIssueDestinationContextV1(changed).catalogDigest).toBe(
      resolveLinearIssueDestinationContextV1(original).catalogDigest
    );
  });

  it.each([
    (x: ReturnType<typeof metadata>) => {
      x.workspace.id = secondProjectId;
    },
    (x: ReturnType<typeof metadata>) => {
      x.workspace.name = "Renamed workspace";
    },
    (x: ReturnType<typeof metadata>) => {
      x.viewerId = secondProjectId;
    },
    (x: ReturnType<typeof metadata>) => {
      x.team.key = "NEW";
    },
    (x: ReturnType<typeof metadata>) => {
      x.team.name = "Renamed team";
    },
    (x: ReturnType<typeof metadata>) => {
      x.teamUpdatedAt = "2026-10-09T01:00:00Z";
    },
    (x: ReturnType<typeof metadata>) => {
      x.selectedTeam.projectIds.pop();
    },
    (x: ReturnType<typeof metadata>) => {
      x.selectedTeam.includeUnprojected = false;
    },
    (x: ReturnType<typeof metadata>) => {
      x.states[0]!.name = "New incoming label";
    },
    (x: ReturnType<typeof metadata>) => {
      x.states[1]!.position = 20;
    },
    (x: ReturnType<typeof metadata>) => {
      x.states[1]!.updatedAt = "2026-10-09T01:00:00Z";
    }
  ])("binds changes in authority, restrictions and the complete destination catalog", (change) => {
    const input = metadata();
    change(input);
    expect(resolveLinearIssueDestinationContextV1(input).catalogDigest).not.toBe(
      resolveLinearIssueDestinationContextV1(metadata()).catalogDigest
    );
  });

  it("never turns a resolved candidate into live verification or publication authority", () => {
    expect(resolveLinearIssueDestinationContextV1(metadata())).toMatchObject({
      liveVerified: false,
      publicationAuthorized: false,
      apiDefaultCandidate: { id: backlogId, type: "backlog" }
    });
  });

  it.each(["duplicate", "future_category"])(
    "binds an unrelated %s category while keeping the exact Backlog candidate",
    (type) => {
      const original = metadata();
      const unrelated = {
        id: secondProjectId,
        name: "Other workflow state",
        type,
        position: -100,
        updatedAt: time,
        teamId
      };
      const result = resolveLinearIssueDestinationContextV1({
        ...original,
        states: [...original.states, unrelated]
      });
      expect(result.apiDefaultCandidate).toEqual(
        resolveLinearIssueDestinationContextV1(original).apiDefaultCandidate
      );
      expect(result.catalogDigest).not.toBe(
        resolveLinearIssueDestinationContextV1(original).catalogDigest
      );
      expect(result.catalogDigest).not.toBe(
        resolveLinearIssueDestinationContextV1({
          ...original,
          states: [...original.states, { ...unrelated, type: "changed_category" }]
        }).catalogDigest
      );
      expect(result).toMatchObject({ liveVerified: false, publicationAuthorized: false });
    }
  );

  it.each(["", "a".repeat(65), " duplicate", "Duplicate", "future-category", "bad\u202etype"])(
    "rejects malformed workflow category %j without discarding it from the catalog",
    (type) => {
      const original = metadata();
      expect(() =>
        resolveLinearIssueDestinationContextV1({
          ...original,
          states: [...original.states, { ...original.states[1]!, id: secondProjectId, type }]
        })
      ).toThrow();
    }
  );

  it("rejects an unknown-only catalog instead of guessing a default", () => {
    const original = metadata();
    expect(() =>
      resolveLinearIssueDestinationContextV1({
        ...original,
        states: [{ ...original.states[0]!, type: "future_category" }]
      })
    ).toThrow();
  });

  it("accepts matching Triage metadata through both relations with equivalent timestamp spelling", () => {
    const triage = {
      id: projectId,
      name: "Intake",
      type: "triage" as const,
      position: 0,
      updatedAt: time,
      teamId
    };
    expect(
      resolveLinearIssueDestinationContextV1({
        ...metadata(),
        triageEnabled: true,
        triageState: triage,
        states: [...metadata().states, { ...triage, updatedAt: "2026-10-09T00:00:00+00:00" }]
      }).apiDefaultCandidate
    ).toMatchObject({ id: projectId, type: "triage" });
  });
});
