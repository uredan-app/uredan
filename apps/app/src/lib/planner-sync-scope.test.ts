import { describe, expect, it } from "vitest";

import {
  createPlannerSyncScopeToken,
  PlannerSyncScopeUnavailableError,
  validPlannerSyncScopeToken
} from "./planner-sync-scope";

const secret = "planner-sync-scope-test-secret-at-least-32-characters";

describe("planner sync session scope", () => {
  it("accepts only the authenticated owner and session binding", () => {
    const ownerToken = createPlannerSyncScopeToken("owner-a", "session-a", secret);

    expect(ownerToken).toMatch(/^[a-f0-9]{64}$/);
    expect(validPlannerSyncScopeToken("owner-a", "session-a", ownerToken, secret)).toBe(true);
    expect(validPlannerSyncScopeToken("owner-b", "session-a", ownerToken, secret)).toBe(false);
    expect(validPlannerSyncScopeToken("owner-a", "session-b", ownerToken, secret)).toBe(false);
    expect(validPlannerSyncScopeToken("owner-a", "session-a", "not-a-token", secret)).toBe(false);
  });

  it("fails closed when its environment secret is unavailable", () => {
    expect(() => createPlannerSyncScopeToken("owner-a", "session-a", "short")).toThrow(
      PlannerSyncScopeUnavailableError
    );
  });
});
