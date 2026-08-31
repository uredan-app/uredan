import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams()
}));

import { gmailCallbackNotification } from "./gmail-integrations-controller";

describe("Gmail integrations callback copy", () => {
  it("explains an unsupported Google account without implying a permission failure", () => {
    expect(gmailCallbackNotification("unsupported_account")).toEqual({
      level: "error",
      message: "This Google account is not supported by the current Gmail connection."
    });
    expect(gmailCallbackNotification("unsupported_account").message).not.toContain("permission");
  });
});
