import { describe, expect, it } from "vitest";

import { classifyCiImpact } from "./ci-impact.mjs";

describe("CI impact classification", () => {
  it("keeps documentation-only changes on the fast quality path", () => {
    expect(classifyCiImpact(["docs/testing.md", "README.md"])).toEqual({
      all: false,
      app: false,
      browser: false,
      code: false,
      database: false,
      release: false,
      storybook: false,
      web: false
    });
  });

  it("runs browser checks for application UI without forcing database coverage", () => {
    expect(classifyCiImpact(["apps/app/src/components/task-card.tsx"])).toEqual({
      all: false,
      app: true,
      browser: true,
      code: true,
      database: false,
      release: true,
      storybook: false,
      web: false
    });
  });

  it("runs Storybook and browser checks for shared UI", () => {
    expect(classifyCiImpact(["packages/ui/src/components/button.tsx"])).toEqual({
      all: false,
      app: true,
      browser: true,
      code: true,
      database: false,
      release: true,
      storybook: true,
      web: true
    });
  });

  it("runs database and browser checks for application API changes", () => {
    expect(classifyCiImpact(["apps/app/src/app/api/tasks/route.ts"])).toEqual({
      all: false,
      app: true,
      browser: true,
      code: true,
      database: true,
      release: true,
      storybook: false,
      web: false
    });
  });

  it("runs database coverage for provider-neutral capability changes", () => {
    expect(classifyCiImpact(["packages/application/src/service.ts"])).toEqual({
      all: false,
      app: true,
      browser: false,
      code: true,
      database: true,
      release: true,
      storybook: false,
      web: false
    });
  });

  it("keeps test and Storybook-only changes out of production releases", () => {
    expect(
      classifyCiImpact([
        "apps/app/e2e/planner.spec.ts",
        "apps/storybook/src/planner.stories.tsx",
        "packages/ui/src/components/button.test.tsx"
      ])
    ).toMatchObject({
      app: false,
      code: true,
      release: false,
      storybook: true,
      web: false
    });
  });

  it("targets only the product whose runtime build is affected", () => {
    expect(classifyCiImpact(["apps/web/src/app/page.tsx"])).toMatchObject({
      app: false,
      web: true
    });
    expect(classifyCiImpact(["apps/app/src/app/page.tsx"])).toMatchObject({
      app: true,
      web: false
    });
  });

  it("requires a production release for runtime and release-controller changes", () => {
    expect(classifyCiImpact(["apps/web/src/app/page.tsx"]).release).toBe(true);
    expect(classifyCiImpact(["scripts/release-production.mjs"]).release).toBe(true);
    expect(classifyCiImpact(["packages/db/drizzle/0001_example.sql"]).release).toBe(true);
  });

  it.each([
    ["an empty or unavailable diff", []],
    ["workflow changes", [".github/workflows/ci.yml"]],
    ["root task graph changes", ["turbo.json"]]
  ])("fails open for %s", (_description, paths) => {
    expect(classifyCiImpact(paths)).toEqual({
      all: true,
      app: true,
      browser: true,
      code: true,
      database: true,
      release: true,
      storybook: true,
      web: true
    });
  });
});
