import { describe, expect, it } from "vitest";

import { classifyCiImpact } from "./ci-impact.mjs";

describe("CI impact classification", () => {
  it("keeps documentation-only changes on the fast quality path", () => {
    expect(classifyCiImpact(["docs/testing.md", "README.md"])).toEqual({
      browser: false,
      code: false,
      database: false,
      storybook: false
    });
  });

  it("runs browser checks for application UI without forcing database coverage", () => {
    expect(classifyCiImpact(["apps/app/src/components/task-card.tsx"])).toEqual({
      browser: true,
      code: true,
      database: false,
      storybook: false
    });
  });

  it("runs Storybook and browser checks for shared UI", () => {
    expect(classifyCiImpact(["packages/ui/src/components/button.tsx"])).toEqual({
      browser: true,
      code: true,
      database: false,
      storybook: true
    });
  });

  it("runs database and browser checks for application API changes", () => {
    expect(classifyCiImpact(["apps/app/src/app/api/tasks/route.ts"])).toEqual({
      browser: true,
      code: true,
      database: true,
      storybook: false
    });
  });

  it("runs database coverage for provider-neutral capability changes", () => {
    expect(classifyCiImpact(["packages/application/src/service.ts"])).toEqual({
      browser: false,
      code: true,
      database: true,
      storybook: false
    });
  });

  it.each([
    ["an empty or unavailable diff", []],
    ["workflow changes", [".github/workflows/ci.yml"]],
    ["root task graph changes", ["turbo.json"]]
  ])("fails open for %s", (_description, paths) => {
    expect(classifyCiImpact(paths)).toEqual({
      browser: true,
      code: true,
      database: true,
      storybook: true
    });
  });
});
