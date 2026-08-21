import { describe, expect, it } from "vitest";

import { parseGithubAccountsState } from "./github-integrations-controller";

const account = {
  id: "00000000-0000-4000-8000-000000000301",
  provider: "github" as const,
  label: "uredan-app",
  status: "healthy" as const,
  statusReason: null,
  lastConfirmedAt: "2026-08-20T10:00:00.000Z",
  installations: [
    {
      accountLabel: "uredan-app",
      repositorySelection: "selected" as const,
      repositoryCount: 1,
      status: "healthy" as const,
      lastConfirmedAt: "2026-08-20T10:00:00.000Z"
    }
  ]
};

const state = {
  enabled: true,
  available: true,
  readOnly: false,
  installationUrl: "https://github.com/apps/uredan-work/installations/new",
  accounts: [account]
};

describe("GitHub integrations Settings response", () => {
  it("accepts the bounded read-only account presentation contract", () => {
    expect(parseGithubAccountsState(state)).toEqual(state);
  });

  it("rejects secret-bearing, duplicate, unsafe, and off-origin account data", () => {
    expect(() =>
      parseGithubAccountsState({
        ...state,
        accounts: [{ ...account, accessToken: "secret" }]
      })
    ).toThrow();
    expect(() => parseGithubAccountsState({ ...state, accounts: [account, account] })).toThrow();
    expect(() =>
      parseGithubAccountsState({
        ...state,
        accounts: [{ ...account, label: "trusted\u202Elogin" }]
      })
    ).toThrow();
    expect(() =>
      parseGithubAccountsState({
        ...state,
        installationUrl: "https://example.com/apps/uredan-work/installations/new"
      })
    ).toThrow();
  });
});
