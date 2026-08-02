import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { validatePluginPackage } from "./check-plugins.mjs";

const repositoryRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

describe("plugin distribution package", () => {
  it("keeps Codex and Claude metadata, skills, MCP, and evals aligned", () => {
    expect(validatePluginPackage(repositoryRoot)).toEqual({
      plugin: "uredan",
      version: "0.1.0",
      skills: 3,
      positiveCases: 5,
      negativeCases: 3
    });
  });
});
