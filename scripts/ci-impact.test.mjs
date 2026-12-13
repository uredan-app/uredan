import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import {
  buildIntegrationImportGraph,
  classifyCiImpact,
  IMPORT_GRAPH_DEADLINE_MS,
  integrationImportGraphOrNull
} from "./ci-impact.mjs";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));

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

  it("keeps server-only application API changes out of generic browser smoke", () => {
    expect(classifyCiImpact(["apps/app/src/app/api/tasks/route.ts"])).toEqual({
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

  it("keeps server helpers and unit-only changes out of generic browser smoke", () => {
    expect(classifyCiImpact(["apps/app/src/lib/planner-server.ts"])).toMatchObject({
      app: true,
      browser: false,
      database: true
    });
    expect(classifyCiImpact(["apps/app/src/app/api/tasks/route.test.ts"])).toMatchObject({
      app: false,
      browser: false,
      code: true,
      database: true,
      release: false
    });
  });

  it("retains browser smoke for client libraries and end-to-end tests", () => {
    expect(classifyCiImpact(["apps/app/src/lib/task-system-client.ts"]).browser).toBe(true);
    expect(classifyCiImpact(["apps/app/e2e/planner/plan-and-timeline.spec.ts"]).browser).toBe(true);
  });

  it("runs isolated Linear browser fixtures without treating test-only surroundings as a release", () => {
    for (const path of [
      "apps/app/e2e-linear/native-drag.spec.ts",
      "apps/app/test-fixtures/linear-drag/shell.tsx"
    ]) {
      expect(classifyCiImpact([path])).toMatchObject({ browser: true, release: false, app: false });
    }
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

  it.each([
    [
      "an application suite outside the sync and server paths",
      "apps/app/src/lib/checklist-capabilities.integration.test.ts"
    ],
    [
      "a characterization suite",
      "apps/app/src/lib/checklist-rules.characterization.integration.test.ts"
    ],
    ["a suite under a package's tests", "packages/example/tests/storage.integration.test.ts"],
    ["a JavaScript suite", "packages/db/tests/migrations.integration.test.mjs"],
    [
      "a PostgreSQL fixture the application suites import",
      "apps/app/test-fixtures/linear-postgres.ts"
    ]
  ])("runs the PostgreSQL job for %s", (_description, path) => {
    expect(classifyCiImpact([path]).database).toBe(true);
  });

  it("runs the PostgreSQL job for a snapshot an integration suite compares against", () => {
    expect(
      classifyCiImpact(["apps/app/src/lib/__snapshots__/example.integration.test.ts.snap"]).database
    ).toBe(true);
  });

  it("keeps the browser-only drag fixtures out of the PostgreSQL job", () => {
    expect(classifyCiImpact(["apps/app/test-fixtures/linear-drag/shell.tsx"]).database).toBe(false);
  });

  it("runs the PostgreSQL job for every integration suite in the repository and its fixtures", () => {
    const files = execFileSync("git", ["ls-files"], { cwd: repositoryRoot, encoding: "utf8" })
      .split("\n")
      .filter(Boolean);
    const tracked = new Set(files);
    const suites = files.filter((path) => /\.integration\.test\.[cm]?[jt]sx?$/.test(path));
    expect(suites.length).toBeGreaterThan(0);

    const fixtures = new Set();
    for (const suite of suites) {
      const source = execFileSync("git", ["show", `:${suite}`], {
        cwd: repositoryRoot,
        encoding: "utf8"
      });
      for (const [, specifier] of source.matchAll(/from\s+"([^"]+)"/g)) {
        if (specifier === "@uredan/db/testing") fixtures.add("packages/db/src/testing.ts");
        if (!specifier.startsWith(".") || !specifier.includes("test-fixtures/")) continue;
        const base = posix.normalize(posix.join(posix.dirname(suite), specifier));
        const resolved = ["", ".ts", ".tsx", ".mts", ".mjs", "/index.ts"]
          .map((extension) => `${base}${extension}`)
          .find((path) => tracked.has(path));
        expect(resolved, `${suite} imports ${specifier}`).toBeDefined();
        fixtures.add(resolved);
      }
    }
    expect(fixtures.size).toBeGreaterThan(1);

    const escaped = [...suites, ...fixtures].filter((path) => !classifyCiImpact([path]).database);
    expect(escaped).toEqual([]);
  });

  it("keeps test and Storybook-only changes out of production releases", () => {
    expect(
      classifyCiImpact([
        "apps/app/e2e/planner/plan-and-timeline.spec.ts",
        "apps/storybook/src/planner.stories.tsx",
        "packages/ui/src/components/button.test.tsx"
      ])
    ).toMatchObject({
      app: false,
      browser: true,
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

describe("the integration import graph", () => {
  const directories = [];
  afterEach(() => {
    for (const directory of directories.splice(0))
      rmSync(directory, { recursive: true, force: true });
  });

  /** A repository in a temporary directory holding `files`, keyed by their tracked paths. */
  function repository(files) {
    const root = mkdtempSync(join(tmpdir(), "ci-impact-"));
    directories.push(root);
    for (const [path, source] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), source);
    }
    return { root, files: Object.keys(files) };
  }

  it("starts the PostgreSQL job when only a module an integration suite imports changes", () => {
    const graph = buildIntegrationImportGraph(repositoryRoot);

    // The suites import it through `@/lib/…` and relative paths, outside the path patterns.
    expect(classifyCiImpact(["apps/app/src/lib/checklist-rules.ts"]).database).toBe(false);
    expect(
      classifyCiImpact(["apps/app/src/lib/checklist-rules.ts"], { databaseGraph: graph }).database
    ).toBe(true);
    for (const path of [
      "apps/app/src/app/mcp/route.ts",
      "apps/app/src/lib/runtime.ts",
      "apps/app/src/lib/clock.ts",
      "apps/app/src/lib/planner-position.ts",
      "apps/app/src/lib/linear-work-provider.ts"
    ]) {
      expect(classifyCiImpact([path], { databaseGraph: graph }).database, path).toBe(true);
    }
    // Interface code no suite reaches keeps the PostgreSQL job off.
    for (const path of [
      "apps/app/src/components/task-card.tsx",
      "packages/ui/src/components/button.tsx",
      "apps/web/src/app/page.tsx"
    ]) {
      expect(classifyCiImpact([path], { databaseGraph: graph }).database, path).toBe(false);
    }
    expect(graph.milliseconds).toBeLessThan(IMPORT_GRAPH_DEADLINE_MS);
  });

  it("follows every import form and resolver the suites use", () => {
    const { root, files } = repository({
      "tsconfig.json": "{}",
      "apps/app/tsconfig.json": `{
        // Comments and trailing commas, as tsconfig allows.
        "$schema": "https://json.schemastore.org/tsconfig",
        "compilerOptions": { "paths": { "@/*": ["./src/*"], }, },
      }`,
      "apps/app/src/lib/orders.integration.test.ts": [
        'import { a } from "./relative";',
        'import {\n  b,\n  c\n} from "@/lib/aliased";',
        'import type { D } from "./types";',
        'import "./side-effect";',
        'export { e } from "./reexported";',
        'const f = await import("./dynamic");',
        'const g = require("./required.js");',
        'import { h } from "../folder";',
        'import { db } from "@uredan/db";',
        'import { ui } from "@uredan/ui/components/button";',
        'import { lost } from "@uredan/brand/missing";',
        'import { z } from "zod";'
      ].join("\n"),
      "apps/app/src/lib/relative.ts": 'import { again } from "./transitive";',
      "apps/app/src/lib/transitive.ts": 'import { a } from "./relative";',
      "apps/app/src/lib/aliased.tsx": "export const b = 1;",
      "apps/app/src/lib/types.ts": "export type D = string;",
      "apps/app/src/lib/side-effect.mjs": "",
      "apps/app/src/lib/reexported.ts": "",
      "apps/app/src/lib/dynamic.ts": "",
      "apps/app/src/lib/required.ts": "",
      "apps/app/src/folder/index.ts": "",
      "apps/app/src/lib/unreached.ts": "",
      "packages/db/package.json": '{ "name": "@uredan/db", "exports": { ".": "./src/index.ts" } }',
      "packages/db/src/index.ts": 'export * from "./schema";',
      "packages/db/src/schema.ts": "",
      "packages/ui/package.json":
        '{ "name": "@uredan/ui", "exports": { "./components/*": { "default": "./src/components/*.tsx" } } }',
      "packages/ui/src/components/button.tsx": "",
      "packages/ui/src/components/card.tsx": "",
      "packages/brand/package.json":
        '{ "name": "@uredan/brand", "exports": { ".": "./src/index.ts" } }',
      "packages/brand/src/index.ts": ""
    });

    const graph = buildIntegrationImportGraph(root, { files });

    expect([...graph.files].sort()).toEqual(
      [
        "apps/app/src/folder/index.ts",
        "apps/app/src/lib/aliased.tsx",
        "apps/app/src/lib/dynamic.ts",
        "apps/app/src/lib/orders.integration.test.ts",
        "apps/app/src/lib/reexported.ts",
        "apps/app/src/lib/relative.ts",
        "apps/app/src/lib/required.ts",
        "apps/app/src/lib/side-effect.mjs",
        "apps/app/src/lib/transitive.ts",
        "apps/app/src/lib/types.ts",
        "packages/db/src/index.ts",
        "packages/db/src/schema.ts",
        "packages/ui/src/components/button.tsx"
      ].sort()
    );
    // A workspace import it cannot resolve counts the whole package.
    expect(graph.prefixes).toEqual(["packages/brand/"]);
    expect(
      classifyCiImpact(["packages/brand/src/tokens.ts"], { databaseGraph: graph }).database
    ).toBe(true);
    expect(
      classifyCiImpact(["apps/app/src/lib/unreached.ts"], { databaseGraph: graph }).database
    ).toBe(false);
    expect(
      classifyCiImpact(["packages/ui/src/components/card.tsx"], { databaseGraph: graph }).database
    ).toBe(false);
  });

  it("runs the PostgreSQL job for every code change when the graph cannot be built", () => {
    const { root, files } = repository({
      "apps/app/src/lib/orders.integration.test.ts": 'import { a } from "./a";',
      "apps/app/src/lib/a.ts": "",
      "apps/app/tsconfig.json": "{ not json"
    });

    expect(integrationImportGraphOrNull(root, { files })).toBeNull();
    expect(
      integrationImportGraphOrNull(repositoryRoot, { deadlineMs: -1 }),
      "past its deadline"
    ).toBeNull();
    expect(
      classifyCiImpact(["apps/app/src/components/task-card.tsx"], { databaseGraph: null }).database
    ).toBe(true);
    expect(classifyCiImpact(["docs/testing.md"], { databaseGraph: null }).database).toBe(false);
  });
});
