// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PlannerSignOutDialog } from "./planner-sign-out-dialog";

/**
 * The sign-out question while planner changes have not synced. Files still on this device (ADR
 * 0056, "Sign-out") are counted apart: "3 planner changes and 2 files have not reached the server".
 */

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function question(pendingCount: number, conflictCount: number, fileCount?: number) {
  await act(async () =>
    root.render(
      <PlannerSignOutDialog
        open
        pendingCount={pendingCount}
        conflictCount={conflictCount}
        {...(fileCount === undefined ? {} : { fileCount })}
        signingOut={false}
        error={null}
        onOpenChange={vi.fn()}
        onDiscardAndSignOut={vi.fn()}
      />
    )
  );
  const dialog = document.body.querySelector('[role="dialog"]');
  return dialog?.querySelector("p")?.textContent ?? dialog?.textContent ?? "";
}

describe("the sign-out question with unsynced work", () => {
  it("keeps today's wording without files", async () => {
    expect(await question(1, 0)).toBe(
      "One planner change has not reached the server. Stay signed in to keep them, or discard them and sign out."
    );
    expect(await question(2, 1, 0)).toBe(
      "3 planner changes have not reached the server. Stay signed in to keep them, or discard them and sign out."
    );
  });

  it("counts files still on this device apart", async () => {
    expect(await question(4, 1, 2)).toContain(
      "3 planner changes and 2 files have not reached the server."
    );
    expect(await question(2, 0, 1)).toContain(
      "One planner change and one file have not reached the server."
    );
    expect(await question(1, 0, 1)).toContain("One file has not reached the server.");
    expect(await question(1, 1, 2)).toContain("2 files have not reached the server.");
    // Never more files than unsynced changes.
    expect(await question(1, 0, 4)).toContain("One file has not reached the server.");
  });
});
