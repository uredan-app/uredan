// @vitest-environment happy-dom

import { notifications } from "@uredan/ui";
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PlannerSyncNotice } from "./planner-sync-notice";

const DURABILITY_WARNING =
  "Some changes have waited more than 3 days on this device. Go online and open Uredan so they can sync before the browser clears unsynced data.";

describe("planner sync notice announcements", () => {
  let container: HTMLDivElement;
  let root: Root;
  let warning: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;
  let info: ReturnType<typeof vi.spyOn>;
  let dismiss: ReturnType<typeof vi.spyOn>;
  const base: ComponentProps<typeof PlannerSyncNotice> = {
    phase: "offline",
    pendingCount: 1,
    conflictCount: 0,
    onRetry: () => undefined,
    onReview: () => undefined
  };

  async function render(props: Partial<ComponentProps<typeof PlannerSyncNotice>>) {
    await act(async () => root.render(<PlannerSyncNotice {...base} {...props} />));
  }

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    warning = vi.spyOn(notifications, "warning").mockReturnValue("planner-sync-status");
    error = vi.spyOn(notifications, "error").mockReturnValue("planner-sync-status");
    info = vi.spyOn(notifications, "info").mockReturnValue("planner-sync-status");
    dismiss = vi.spyOn(notifications, "dismiss").mockReturnValue("planner-sync-status");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("announces the durability warning once while offline edits continue", async () => {
    await render({ durabilityWarning: DURABILITY_WARNING });
    await render({ durabilityWarning: DURABILITY_WARNING, pendingCount: 2 });
    await render({ durabilityWarning: DURABILITY_WARNING, pendingCount: 3 });

    expect(warning).toHaveBeenCalledTimes(1);
    expect(warning).toHaveBeenCalledWith(
      "Changes waiting to sync",
      expect.objectContaining({ id: "planner-sync-status", description: DURABILITY_WARNING })
    );
  });

  it("keeps a failing sync's notice through each retry instead of announcing it again", async () => {
    const failing = { pendingCount: 2, durabilityWarning: DURABILITY_WARNING };
    await render({ ...failing, phase: "error" });
    await render({ ...failing, phase: "syncing" });
    await render({ ...failing, phase: "error" });
    await render({ ...failing, phase: "syncing" });
    await render({ ...failing, phase: "error" });

    expect(error).toHaveBeenCalledTimes(1);
    expect(warning).not.toHaveBeenCalled();
    expect(dismiss).not.toHaveBeenCalled();
  });

  it("still clears once a retry succeeds and announces a new state", async () => {
    await render({ phase: "error", pendingCount: 1 });
    await render({ phase: "syncing", pendingCount: 1 });
    await render({ phase: "idle", pendingCount: 0 });
    expect(dismiss).toHaveBeenCalledWith("planner-sync-status");

    await render({ phase: "offline", pendingCount: 1 });
    expect(info).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("drops a routine offline notice while syncing, as before", async () => {
    await render({ phase: "offline", pendingCount: 1 });
    await render({ phase: "syncing", pendingCount: 1 });
    expect(dismiss).toHaveBeenCalledWith("planner-sync-status");
  });
});
