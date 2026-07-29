import { describe, expect, it, vi } from "vitest";

import { activateSettingsSessionForMcpResume, mcpResumeRelayPath } from "./mcp-resume";

describe("Settings MCP resume relay", () => {
  it("relays only after planner replica activation succeeds", async () => {
    const order: string[] = [];

    await activateSettingsSessionForMcpResume({
      activate: vi.fn(async () => {
        order.push("activation-started");
        await Promise.resolve();
        order.push("activation-complete");
      }),
      isCancelled: () => false,
      onActivationError: vi.fn(),
      relay: vi.fn(() => {
        order.push(`relay:${mcpResumeRelayPath}`);
      }),
      resumeRequested: true
    });

    expect(order).toEqual([
      "activation-started",
      "activation-complete",
      "relay:/auth/mcp?resume=1"
    ]);
  });

  it("does not relay when activation fails or the render was cancelled", async () => {
    const failedRelay = vi.fn();
    const activationError = vi.fn();
    await activateSettingsSessionForMcpResume({
      activate: vi.fn().mockRejectedValue(new Error("replica unavailable")),
      isCancelled: () => false,
      onActivationError: activationError,
      relay: failedRelay,
      resumeRequested: true
    });

    const cancelledRelay = vi.fn();
    await activateSettingsSessionForMcpResume({
      activate: vi.fn().mockResolvedValue(undefined),
      isCancelled: () => true,
      onActivationError: vi.fn(),
      relay: cancelledRelay,
      resumeRequested: true
    });

    expect(activationError).toHaveBeenCalledOnce();
    expect(failedRelay).not.toHaveBeenCalled();
    expect(cancelledRelay).not.toHaveBeenCalled();
  });

  it("activates ordinary Settings sessions without starting an MCP relay", async () => {
    const activate = vi.fn().mockResolvedValue(undefined);
    const relay = vi.fn();

    await activateSettingsSessionForMcpResume({
      activate,
      isCancelled: () => false,
      onActivationError: vi.fn(),
      relay,
      resumeRequested: false
    });

    expect(activate).toHaveBeenCalledOnce();
    expect(relay).not.toHaveBeenCalled();
  });
});
