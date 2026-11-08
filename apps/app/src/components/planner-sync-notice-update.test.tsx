// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  reportPlannerSyncUpdate,
  resetPlannerSyncUpdateStateForTests
} from "@/lib/planner-sync-update";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const notifications = vi.hoisted(() => ({
  dismiss: vi.fn(),
  error: vi.fn(),
  info: vi.fn()
}));

vi.mock("@uredan/ui", () => ({ notifications }));

import { PlannerSyncNotice } from "./planner-sync-notice";

type PublishedOptions = {
  id: string;
  description?: string;
  action?: { label: string; onClick: () => void };
  onDismiss?: () => void;
};

function lastInfo(): [string, PublishedOptions] {
  return notifications.info.mock.calls.at(-1) as [string, PublishedOptions];
}

describe("PlannerSyncNotice update state", () => {
  let container: HTMLDivElement;
  let root: Root;
  const onReload = vi.fn();

  function render(phase: "idle" | "error", pendingCount = 0) {
    act(() => {
      root.render(
        <PlannerSyncNotice
          phase={phase}
          pendingCount={pendingCount}
          conflictCount={0}
          onRetry={() => undefined}
          onReview={() => undefined}
          onReload={onReload}
        />
      );
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    resetPlannerSyncUpdateStateForTests();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    resetPlannerSyncUpdateStateForTests();
  });

  it("stays silent until the server or a response shows this code is out of date", () => {
    render("idle");
    expect(notifications.info).not.toHaveBeenCalled();
    expect(notifications.dismiss).toHaveBeenCalledWith("planner-sync-status");
  });

  it("publishes a persistent Reload action when sync needs newer code", () => {
    render("error", 3);
    expect(notifications.error).toHaveBeenCalledTimes(1);
    act(() => reportPlannerSyncUpdate("required"));

    const [message, options] = lastInfo();
    expect(message).toBe("Update available");
    expect(options).toMatchObject({
      id: "planner-sync-status",
      duration: Number.POSITIVE_INFINITY,
      description: "Reload to finish syncing. 3 changes are saved on this device.",
      action: { label: "Reload" }
    });
    // The same notification ID replaces the generic failure in place.
    expect(notifications.error).toHaveBeenCalledTimes(1);

    options.action!.onClick();
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it("keeps a dismissed optional reload hint closed", () => {
    render("idle");
    act(() => reportPlannerSyncUpdate("available"));
    const [, options] = lastInfo();
    expect(options.description).toBe("Reload when convenient to use the latest version of Uredan.");

    notifications.info.mockClear();
    act(() => options.onDismiss!());
    render("idle", 1);
    expect(notifications.info).not.toHaveBeenCalled();

    // A later hard requirement is shown again.
    act(() => reportPlannerSyncUpdate("required"));
    expect(lastInfo()[1].description).toBe(
      "Reload to finish syncing. 1 change is saved on this device."
    );
  });
});
