import { describe, expect, it } from "vitest";

import { errorMessage } from "./error-message";

describe("errorMessage", () => {
  it("uses a non-empty Error message", () => {
    expect(errorMessage(new Error("Request failed."), "Fallback.")).toBe("Request failed.");
  });

  it("uses the fallback for empty Error messages", () => {
    expect(errorMessage(new Error("   "), "Fallback.")).toBe("Fallback.");
  });

  it("uses the fallback for non-Error values", () => {
    expect(errorMessage("Request failed.", "Fallback.")).toBe("Fallback.");
  });
});
