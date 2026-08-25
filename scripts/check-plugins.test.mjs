import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { validatePluginPackage } from "./check-plugins.mjs";

const repositoryRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

describe("plugin distribution package", () => {
  it("keeps the portable package and native marketplace adapters aligned", () => {
    expect(validatePluginPackage(repositoryRoot)).toEqual({
      plugin: "uredan",
      version: "0.4.1",
      portableSpec: "1.0.0",
      skills: 4,
      identityProfiles: 5,
      positiveCases: 20,
      negativeCases: 10
    });
  });
});
