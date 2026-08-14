import { describe, expect, it } from "vitest";

import { formatSelection } from "./format-changed.mjs";

describe("changed-file formatting selection", () => {
  it("checks only changed and supported files through Prettier", () => {
    expect(formatSelection(["docs/testing.md", "apps/app/src/lib/clock.ts"])).toEqual({
      mode: "changed",
      prettierArguments: [
        "--check",
        "--ignore-unknown",
        "--",
        "apps/app/src/lib/clock.ts",
        "docs/testing.md"
      ]
    });
  });

  it.each([
    "package.json",
    "pnpm-lock.yaml",
    "prettier.config.mjs",
    ".editorconfig",
    ".prettierignore",
    ".prettierrc.toml"
  ])("checks the complete repository when %s changes", (path) => {
    expect(formatSelection([path])).toEqual({
      mode: "full",
      prettierArguments: ["--check", "."]
    });
  });

  it("fails open for an empty or explicitly full selection", () => {
    expect(formatSelection([]).mode).toBe("full");
    expect(formatSelection(["README.md"], true).mode).toBe("full");
  });
});
