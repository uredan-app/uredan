import { describe, expect, it } from "vitest";

import { appTestSelection, shouldRunFullAppTests } from "./run-app-tests.mjs";

const BASE_SHA = "1".repeat(40);
const HEAD_SHA = "2".repeat(40);

describe("app unit test selection", () => {
  it("runs related tests for an ordinary application change", () => {
    expect(
      appTestSelection({
        baseSha: BASE_SHA,
        changedPaths: ["apps/app/src/components/task-card.tsx"],
        headSha: HEAD_SHA
      })
    ).toEqual({
      mode: "changed",
      vitestArguments: ["run", "src", "--changed", BASE_SHA, "--passWithNoTests"]
    });
  });

  it.each([
    "package.json",
    "pnpm-lock.yaml",
    "turbo.json",
    "tsconfig.json",
    "apps/app/package.json",
    "apps/app/vitest.config.mts",
    "packages/ui/package.json",
    "packages/application/tsconfig.json",
    "scripts/run-app-tests.mjs"
  ])("fails open to the full suite for %s", (path) => {
    expect(shouldRunFullAppTests([path])).toBe(true);
  });

  it("fails open when comparison metadata is unavailable", () => {
    expect(
      appTestSelection({
        baseSha: null,
        changedPaths: ["apps/app/src/lib/task-date-options.ts"],
        headSha: null
      })
    ).toEqual({ mode: "full", vitestArguments: ["run", "src"] });
  });

  it("honors an explicit full-suite request", () => {
    expect(
      appTestSelection({
        baseSha: BASE_SHA,
        changedPaths: ["apps/app/src/lib/task-date-options.ts"],
        forceFull: true,
        headSha: HEAD_SHA
      }).mode
    ).toBe("full");
  });
});
