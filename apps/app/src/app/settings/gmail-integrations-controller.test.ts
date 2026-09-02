import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams()
}));

import {
  gmailCallbackNotification,
  presentGmailIntegrationAccount
} from "./gmail-integrations-controller";

describe("Gmail integrations callback copy", () => {
  it("explains an unsupported Google account without implying a permission failure", () => {
    expect(gmailCallbackNotification("unsupported_account")).toEqual({
      level: "error",
      message: "This Google account is not supported by the current Gmail connection."
    });
    expect(gmailCallbackNotification("unsupported_account").message).not.toContain("permission");
  });
});

describe("Gmail integrations account presentation", () => {
  const account = {
    id: "00000000-0000-4000-8000-000000000397",
    provider: "gmail" as const,
    label: "work@example.com",
    health: "healthy" as const,
    state: null,
    statusReason: null,
    captureGranted: true,
    draftGranted: false,
    lastSuccessfulProviderActionAt: "2026-09-02T08:15:00.000Z"
  };
  const state = {
    enabled: true,
    available: true,
    readOnly: false,
    captureEnabled: true,
    draftRolloutEnabled: false,
    accounts: [account]
  };

  it("shows server-enabled current-message capture independently from drafts", () => {
    expect(presentGmailIntegrationAccount(account, state)).toMatchObject({
      captureStatus: "enabled",
      draftPermissionStatus: "disabled"
    });
  });

  it("keeps a granted account visibly disabled when only the capture gate is off", () => {
    expect(
      presentGmailIntegrationAccount(account, { ...state, captureEnabled: false })
    ).toMatchObject({ captureGranted: true, captureStatus: "disabled" });
  });
});
