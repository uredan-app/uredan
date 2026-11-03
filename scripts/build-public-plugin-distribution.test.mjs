import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import {
  buildPublicPluginDistribution,
  isDirectExecution,
  parsePublicDistributionArguments,
  validatePublicPluginDistribution
} from "./build-public-plugin-distribution.mjs";

const repositoryRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const sourceCommit = "a".repeat(40);
const temporaryDirectories = [];

function temporaryDirectory() {
  const directory = mkdtempSync(path.join(tmpdir(), "uredan-public-plugin-"));
  temporaryDirectories.push(directory);
  return directory;
}

function expectReadmeBanner(outputDirectory, readmePath, target) {
  const readme = readFileSync(path.join(outputDirectory, readmePath), "utf8");
  const references = [...readme.matchAll(/(?:src|srcset)="([^"]+\.svg)"/gu)].map(
    (match) => match[1]
  );
  expect(references).toHaveLength(3);
  expect(readme).toContain('<source media="(prefers-color-scheme: dark)"');
  expect(readme).toContain('<source media="(prefers-color-scheme: light)"');
  expect(readme).toContain(`alt="Uredan for ${target === "claude" ? "Claude" : "Cursor"}"`);

  for (const reference of references) {
    const bannerName = path.basename(reference);
    expect(bannerName).toMatch(new RegExp(`^uredan-banner-${target}-(light|dark)\\.svg$`, "u"));
    const distributedBanner = path.resolve(outputDirectory, path.dirname(readmePath), reference);
    expect(readFileSync(distributedBanner)).toEqual(
      readFileSync(path.join(repositoryRoot, "packages/brand/assets/kit/banners", bannerName))
    );
  }
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("public plugin distribution", () => {
  it("accepts pnpm's explicit argument separator", () => {
    expect(
      parsePublicDistributionArguments([
        "--",
        "--target",
        "claude",
        "--source-commit",
        sourceCommit,
        "--output",
        "/tmp/uredan-public-plugin"
      ])
    ).toEqual({
      target: "claude",
      "source-commit": sourceCommit,
      output: "/tmp/uredan-public-plugin"
    });
  });

  it("recognizes direct execution through a symlinked path", () => {
    const scriptPath = fileURLToPath(
      new URL("./build-public-plugin-distribution.mjs", import.meta.url)
    );
    const symlinkPath = path.join(temporaryDirectory(), "builder.mjs");
    symlinkSync(scriptPath, symlinkPath);

    expect(
      isDirectExecution(
        new URL("./build-public-plugin-distribution.mjs", import.meta.url),
        symlinkPath
      )
    ).toBe(true);
    expect(isDirectExecution(import.meta.url, symlinkPath)).toBe(false);
  });

  it("builds the Claude source deterministically from a closed allowlist", () => {
    const first = path.join(temporaryDirectory(), "claude");
    const second = path.join(temporaryDirectory(), "claude");

    const firstResult = buildPublicPluginDistribution({
      repositoryRoot,
      outputDirectory: first,
      sourceCommit,
      target: "claude"
    });
    const secondResult = buildPublicPluginDistribution({
      repositoryRoot,
      outputDirectory: second,
      sourceCommit,
      target: "claude"
    });

    expect(firstResult).toEqual({
      target: "claude",
      version: "0.5.0",
      sourceCommit,
      publicRepository: "https://github.com/uredan-app/uredan-claude-plugin",
      files: 19
    });
    expect(secondResult).toEqual(firstResult);
    expect(readFileSync(path.join(first, "PROVENANCE.json"), "utf8")).toBe(
      readFileSync(path.join(second, "PROVENANCE.json"), "utf8")
    );

    const provenance = JSON.parse(readFileSync(path.join(first, "PROVENANCE.json"), "utf8"));
    for (const relativePath of Object.keys(provenance.files)) {
      expect(readFileSync(path.join(first, relativePath))).toEqual(
        readFileSync(path.join(second, relativePath))
      );
    }
    expect(provenance.files).not.toHaveProperty("plugins/uredan/evals/openai-submission.json");
    expect(provenance.files).not.toHaveProperty("plugins/uredan/.codex-plugin/plugin.json");
    expect(provenance.files).not.toHaveProperty("plugins/uredan/.app.json");
    expect(readFileSync(path.join(first, "LICENSE"), "utf8")).toContain("MIT License");
    expectReadmeBanner(first, "README.md", "claude");
    expectReadmeBanner(first, "plugins/uredan/README.md", "claude");
  });

  it("builds the minimal Cursor Agent Plugin deterministically", () => {
    const first = path.join(temporaryDirectory(), "cursor");
    const second = path.join(temporaryDirectory(), "cursor");

    const firstResult = buildPublicPluginDistribution({
      repositoryRoot,
      outputDirectory: first,
      sourceCommit,
      target: "cursor"
    });
    const secondResult = buildPublicPluginDistribution({
      repositoryRoot,
      outputDirectory: second,
      sourceCommit,
      target: "cursor"
    });

    expect(firstResult).toEqual({
      target: "cursor",
      version: "0.5.0",
      sourceCommit,
      publicRepository: "https://github.com/uredan-app/uredan-cursor-plugin",
      files: 12
    });
    expect(secondResult).toEqual(firstResult);
    expect(readFileSync(path.join(first, "PROVENANCE.json"), "utf8")).toBe(
      readFileSync(path.join(second, "PROVENANCE.json"), "utf8")
    );

    const provenance = JSON.parse(readFileSync(path.join(first, "PROVENANCE.json"), "utf8"));
    for (const relativePath of Object.keys(provenance.files)) {
      expect(readFileSync(path.join(first, relativePath))).toEqual(
        readFileSync(path.join(second, relativePath))
      );
    }
    expect(provenance.files).not.toHaveProperty(".claude-plugin/marketplace.json");
    expect(provenance.files).not.toHaveProperty(".codex-plugin/plugin.json");
    expect(provenance.files).not.toHaveProperty(".claude-mcp.json");
    expect(provenance.files).not.toHaveProperty(".app.json");
    expect(provenance.files).not.toHaveProperty("skills/capture-work/agents/openai.yaml");
    expect(readFileSync(path.join(first, "LICENSE"), "utf8")).toContain("MIT License");
    expectReadmeBanner(first, "README.md", "cursor");
  });

  it("rejects an invalid commit, unknown target, and existing output", () => {
    const root = temporaryDirectory();
    expect(() =>
      buildPublicPluginDistribution({
        repositoryRoot,
        outputDirectory: path.join(root, "bad-commit"),
        sourceCommit: "not-a-commit",
        target: "claude"
      })
    ).toThrow("Source commit must be 40 lowercase hexadecimal characters");
    expect(() =>
      buildPublicPluginDistribution({
        repositoryRoot,
        outputDirectory: path.join(root, "unknown"),
        sourceCommit,
        target: "unknown"
      })
    ).toThrow("Unsupported public plugin target");

    const existing = path.join(root, "existing");
    mkdirSync(existing);
    expect(() =>
      buildPublicPluginDistribution({
        repositoryRoot,
        outputDirectory: existing,
        sourceCommit,
        target: "claude"
      })
    ).toThrow("Output directory already exists");
  });

  it("rejects unexpected files, secret-shaped content, and hash drift", () => {
    const output = path.join(temporaryDirectory(), "claude");
    buildPublicPluginDistribution({
      repositoryRoot,
      outputDirectory: output,
      sourceCommit,
      target: "claude"
    });

    writeFileSync(path.join(output, "unexpected.txt"), "unexpected\n");
    expect(() => validatePublicPluginDistribution(output, "claude")).toThrow(
      "file allowlist drifted"
    );
    rmSync(path.join(output, "unexpected.txt"));

    const readmePath = path.join(output, "README.md");
    const original = readFileSync(readmePath, "utf8");
    const unsafe = `${original}\naccess_token=\"secret-value\"\n`;
    writeFileSync(readmePath, unsafe);
    expect(() => validatePublicPluginDistribution(output, "claude")).toThrow(
      "Public provenance hash is invalid for README.md"
    );
    const provenancePath = path.join(output, "PROVENANCE.json");
    const provenance = JSON.parse(readFileSync(provenancePath, "utf8"));
    provenance.files["README.md"] = createHash("sha256").update(unsafe).digest("hex");
    writeFileSync(provenancePath, `${JSON.stringify(provenance, null, 2)}\n`);
    expect(() => validatePublicPluginDistribution(output, "claude")).toThrow(
      "README.md contains a credential assignment"
    );
  });
});
