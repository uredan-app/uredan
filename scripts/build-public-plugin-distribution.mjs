import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  readdirSync,
  writeFileSync
} from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { validatePluginPackage } from "./check-plugins.mjs";

const CANONICAL_SOURCE_REPOSITORY = "https://github.com/uredan-app/uredan";
const CANONICAL_MCP_URL = "https://app.uredan.com/mcp";
const PRIVATE_REPOSITORY_REFERENCE =
  /https:\/\/github\.com\/uredan-app\/uredan(?:\.git)?(?=[\s"'`)\]}]|$)/u;
const SOURCE_COMMIT = /^[0-9a-f]{40}$/u;
const EXPECTED_SKILLS = ["capture-work", "plan-day", "review-work", "work-on-task"];
const PUBLIC_REPOSITORIES = {
  claude: "https://github.com/uredan-app/uredan-claude-plugin",
  cursor: "https://github.com/uredan-app/uredan-cursor-plugin"
};

const CLAUDE_FILES = [
  {
    source: "scripts/templates/public-plugins/LICENSE",
    destination: "LICENSE"
  },
  {
    source: ".claude-plugin/marketplace.json",
    destination: ".claude-plugin/marketplace.json",
    transform: "claude-marketplace"
  },
  {
    source: "scripts/templates/public-plugins/claude/README.md",
    destination: "README.md",
    transform: "template"
  },
  {
    source: "scripts/templates/public-plugins/claude/plugin-README.md",
    destination: "plugins/uredan/README.md",
    transform: "template"
  },
  {
    source: "plugins/uredan/plugin.json",
    destination: "plugins/uredan/plugin.json",
    transform: "portable-manifest"
  },
  { source: "plugins/uredan/mcp.json", destination: "plugins/uredan/mcp.json" },
  {
    source: "plugins/uredan/.claude-mcp.json",
    destination: "plugins/uredan/.claude-mcp.json"
  },
  {
    source: "plugins/uredan/assets/uredan-icon.svg",
    destination: "plugins/uredan/assets/uredan-icon.svg"
  },
  ...["light", "dark"].map((appearance) => ({
    source: `packages/brand/assets/kit/banners/uredan-banner-claude-${appearance}.svg`,
    destination: `plugins/uredan/assets/uredan-banner-claude-${appearance}.svg`
  })),
  ...EXPECTED_SKILLS.flatMap((skill) => [
    {
      source: `plugins/uredan/skills/${skill}/SKILL.md`,
      destination: `plugins/uredan/skills/${skill}/SKILL.md`
    },
    {
      source: `plugins/uredan/skills/${skill}/agents/openai.yaml`,
      destination: `plugins/uredan/skills/${skill}/agents/openai.yaml`
    }
  ])
];

const CURSOR_FILES = [
  {
    source: "scripts/templates/public-plugins/LICENSE",
    destination: "LICENSE"
  },
  {
    source: "scripts/templates/public-plugins/cursor/README.md",
    destination: "README.md",
    transform: "template"
  },
  {
    source: "plugins/uredan/plugin.json",
    destination: "plugin.json",
    transform: "portable-manifest"
  },
  { source: "plugins/uredan/mcp.json", destination: "mcp.json" },
  {
    source: "plugins/uredan/assets/uredan-icon.svg",
    destination: "assets/uredan-icon.svg"
  },
  ...["light", "dark"].map((appearance) => ({
    source: `packages/brand/assets/kit/banners/uredan-banner-cursor-${appearance}.svg`,
    destination: `assets/uredan-banner-cursor-${appearance}.svg`
  })),
  ...EXPECTED_SKILLS.map((skill) => ({
    source: `plugins/uredan/skills/${skill}/SKILL.md`,
    destination: `skills/${skill}/SKILL.md`
  }))
];

const TARGETS = {
  claude: {
    files: CLAUDE_FILES,
    nativeMcpPath: "plugins/uredan/.claude-mcp.json",
    portableManifestPath: "plugins/uredan/plugin.json",
    portableMcpPath: "plugins/uredan/mcp.json",
    publicRepository: PUBLIC_REPOSITORIES.claude
  },
  cursor: {
    files: CURSOR_FILES,
    portableManifestPath: "plugin.json",
    portableMcpPath: "mcp.json",
    publicRepository: PUBLIC_REPOSITORIES.cursor
  }
};

const SECRET_PATTERNS = [
  ["private key", /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/u],
  ["authorization header", /authorization\s*:\s*(?:bearer|basic)\s+\S+/iu],
  [
    "credential assignment",
    /(?:access[_-]?token|refresh[_-]?token|client[_-]?secret|api[_-]?key)\s*[=:]\s*["'][^"'\n]{8,}["']/iu
  ],
  ["credential URL", /https:\/\/[^\s/:@]+:[^\s/@]+@/iu],
  [
    "identity-shaped UUID",
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/iu
  ]
];

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function json(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function sha256(contents) {
  return createHash("sha256").update(contents).digest("hex");
}

function allFiles(root, relativeDirectory = "") {
  const directory = path.join(root, relativeDirectory);
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  )) {
    const relativePath = path.posix.join(relativeDirectory, entry.name);
    const absolutePath = path.join(root, relativePath);
    invariant(
      !entry.isSymbolicLink(),
      `Public distribution contains a symbolic link: ${relativePath}`
    );
    if (entry.isDirectory()) files.push(...allFiles(root, relativePath));
    else if (entry.isFile()) files.push(relativePath);
    else throw new Error(`Public distribution contains an unsupported entry: ${relativePath}`);
    invariant(
      !lstatSync(absolutePath).isSymbolicLink(),
      `Symbolic link is not allowed: ${relativePath}`
    );
  }
  return files;
}

function assertSafeText(relativePath, contents) {
  invariant(!contents.includes("\0"), `${relativePath} contains a binary NUL byte`);
  for (const [label, pattern] of SECRET_PATTERNS) {
    invariant(!pattern.test(contents), `${relativePath} contains a ${label}`);
  }
}

function replaceRepository(value, publicRepository) {
  invariant(
    value.repository === CANONICAL_SOURCE_REPOSITORY,
    "Canonical plugin repository metadata has changed unexpectedly"
  );
  return { ...value, repository: publicRepository };
}

function transformFile(contents, transform, context) {
  if (!transform) return contents;
  if (transform === "template") {
    return contents.replaceAll("{{VERSION}}", context.version);
  }
  if (transform === "portable-manifest") {
    return json(replaceRepository(JSON.parse(contents), context.publicRepository));
  }
  if (transform === "claude-marketplace") {
    const marketplace = JSON.parse(contents);
    const entry = marketplace.plugins?.find((plugin) => plugin.name === "uredan");
    invariant(entry, "Claude marketplace is missing the Uredan entry");
    const rewritten = replaceRepository(entry, context.publicRepository);
    marketplace.plugins = marketplace.plugins.map((plugin) =>
      plugin.name === "uredan" ? rewritten : plugin
    );
    return json(marketplace);
  }
  throw new Error(`Unknown public distribution transform: ${transform}`);
}

function expectedPaths(target) {
  return [...TARGETS[target].files.map((file) => file.destination), "PROVENANCE.json"].sort();
}

function validateExactMcpConfig(config, type) {
  invariant(
    JSON.stringify(config.mcpServers) ===
      JSON.stringify({ uredan: { type, url: CANONICAL_MCP_URL } }),
    `Public MCP config must contain only the canonical ${type} Uredan server`
  );
}

export function validatePublicPluginDistribution(outputDirectory, target) {
  const targetConfig = TARGETS[target];
  invariant(targetConfig, `Unsupported public plugin target: ${target}`);
  const outputRoot = path.resolve(outputDirectory);
  invariant(existsSync(outputRoot), `Public distribution does not exist: ${outputRoot}`);

  const paths = allFiles(outputRoot).sort();
  invariant(
    JSON.stringify(paths) === JSON.stringify(expectedPaths(target)),
    `Public ${target} distribution file allowlist drifted:\n${paths.join("\n")}`
  );

  const provenance = JSON.parse(readFileSync(path.join(outputRoot, "PROVENANCE.json"), "utf8"));
  invariant(provenance.schemaVersion === 1, "Public provenance schema version is invalid");
  invariant(provenance.target === target, "Public provenance target is invalid");
  invariant(SOURCE_COMMIT.test(provenance.source.commit), "Public provenance commit is invalid");
  invariant(
    provenance.source.repository === CANONICAL_SOURCE_REPOSITORY,
    "Public provenance source repository is invalid"
  );
  invariant(
    provenance.publicRepository === targetConfig.publicRepository,
    "Public provenance repository is invalid"
  );

  const distributedFiles = paths.filter((relativePath) => relativePath !== "PROVENANCE.json");
  invariant(
    JSON.stringify(Object.keys(provenance.files)) === JSON.stringify(distributedFiles),
    "Public provenance file list is invalid"
  );
  for (const relativePath of distributedFiles) {
    const contents = readFileSync(path.join(outputRoot, relativePath));
    invariant(
      provenance.files[relativePath] === sha256(contents),
      `Public provenance hash is invalid for ${relativePath}`
    );
    const text = contents.toString("utf8");
    assertSafeText(relativePath, text);
    invariant(
      !PRIVATE_REPOSITORY_REFERENCE.test(text),
      `${relativePath} exposes the private canonical repository outside provenance`
    );
  }

  const portableManifest = JSON.parse(
    readFileSync(path.join(outputRoot, targetConfig.portableManifestPath), "utf8")
  );
  invariant(portableManifest.version === provenance.version, "Public package version drifted");
  invariant(
    portableManifest.repository === targetConfig.publicRepository,
    "Public package repository metadata is invalid"
  );
  validateExactMcpConfig(
    JSON.parse(readFileSync(path.join(outputRoot, targetConfig.portableMcpPath), "utf8")),
    "streamable-http"
  );
  if (targetConfig.nativeMcpPath) {
    validateExactMcpConfig(
      JSON.parse(readFileSync(path.join(outputRoot, targetConfig.nativeMcpPath), "utf8")),
      "http"
    );
  }

  if (target === "claude") {
    const marketplace = JSON.parse(
      readFileSync(path.join(outputRoot, ".claude-plugin/marketplace.json"), "utf8")
    );
    const entry = marketplace.plugins?.find((plugin) => plugin.name === "uredan");
    invariant(entry?.source === "./plugins/uredan", "Public Claude source path is invalid");
    invariant(entry?.strict === false, "Public Claude catalog must remain authoritative");
    invariant(entry?.version === provenance.version, "Public Claude version drifted");
    invariant(
      entry?.repository === targetConfig.publicRepository,
      "Public Claude repository metadata is invalid"
    );
    invariant(entry?.skills === "./skills/", "Public Claude skills path is invalid");
    invariant(entry?.mcpServers === "./.claude-mcp.json", "Public Claude MCP path is invalid");
  }

  return {
    target,
    version: provenance.version,
    sourceCommit: provenance.source.commit,
    publicRepository: targetConfig.publicRepository,
    files: paths.length
  };
}

export function buildPublicPluginDistribution({
  repositoryRoot,
  outputDirectory,
  sourceCommit,
  target
}) {
  const targetConfig = TARGETS[target];
  invariant(targetConfig, `Unsupported public plugin target: ${target}`);
  invariant(
    SOURCE_COMMIT.test(sourceCommit),
    "Source commit must be 40 lowercase hexadecimal characters"
  );

  const root = path.resolve(repositoryRoot);
  const outputRoot = path.resolve(outputDirectory);
  invariant(!existsSync(outputRoot), `Output directory already exists: ${outputRoot}`);

  const packageResult = validatePluginPackage(root);
  mkdirSync(outputRoot, { recursive: true });
  const context = {
    publicRepository: targetConfig.publicRepository,
    version: packageResult.version
  };

  for (const file of targetConfig.files) {
    const sourcePath = path.join(root, file.source);
    invariant(existsSync(sourcePath), `Public source file is missing: ${file.source}`);
    invariant(
      !lstatSync(sourcePath).isSymbolicLink(),
      `Public source file is a symlink: ${file.source}`
    );
    const destinationPath = path.join(outputRoot, file.destination);
    mkdirSync(path.dirname(destinationPath), { recursive: true });
    const contents = readFileSync(sourcePath, "utf8");
    const transformed = transformFile(contents, file.transform, context);
    assertSafeText(file.destination, transformed);
    writeFileSync(destinationPath, transformed, "utf8");
  }

  const files = Object.fromEntries(
    allFiles(outputRoot)
      .sort()
      .map((relativePath) => [
        relativePath,
        sha256(readFileSync(path.join(outputRoot, relativePath)))
      ])
  );
  writeFileSync(
    path.join(outputRoot, "PROVENANCE.json"),
    json({
      schemaVersion: 1,
      target,
      version: packageResult.version,
      source: {
        repository: CANONICAL_SOURCE_REPOSITORY,
        commit: sourceCommit
      },
      publicRepository: targetConfig.publicRepository,
      generatedWith: "scripts/build-public-plugin-distribution.mjs",
      files
    }),
    "utf8"
  );

  return validatePublicPluginDistribution(outputRoot, target);
}

export function parsePublicDistributionArguments(argv) {
  const argumentsWithoutSeparator = argv[0] === "--" ? argv.slice(1) : argv;
  const values = {};
  for (let index = 0; index < argumentsWithoutSeparator.length; index += 2) {
    const flag = argumentsWithoutSeparator[index];
    const value = argumentsWithoutSeparator[index + 1];
    invariant(flag?.startsWith("--") && value, `Invalid argument near ${flag ?? "end"}`);
    values[flag.slice(2)] = value;
  }
  return values;
}

export function isDirectExecution(moduleUrl, executablePath) {
  if (!executablePath) return false;
  return realpathSync(executablePath) === realpathSync(fileURLToPath(moduleUrl));
}

function verifyCanonicalCheckout(repositoryRoot, sourceCommit, target) {
  const targetConfig = TARGETS[target];
  invariant(targetConfig, `Unsupported public plugin target: ${target}`);
  const head = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: repositoryRoot,
    encoding: "utf8"
  }).trim();
  invariant(
    head === sourceCommit,
    `Source commit ${sourceCommit} does not match checkout HEAD ${head}`
  );

  const sourcePaths = [
    "scripts/build-public-plugin-distribution.mjs",
    ...new Set(targetConfig.files.map((file) => file.source))
  ];
  const dirty = execFileSync("git", ["status", "--porcelain", "--", ...sourcePaths], {
    cwd: repositoryRoot,
    encoding: "utf8"
  }).trim();
  invariant(!dirty, "Canonical public-distribution sources contain uncommitted changes");
}

if (isDirectExecution(import.meta.url, process.argv[1])) {
  const repositoryRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
  const args = parsePublicDistributionArguments(process.argv.slice(2));
  invariant(args.target, "--target is required");
  invariant(args.output, "--output is required");
  invariant(args["source-commit"], "--source-commit is required");
  verifyCanonicalCheckout(repositoryRoot, args["source-commit"], args.target);
  const result = buildPublicPluginDistribution({
    repositoryRoot,
    outputDirectory: args.output,
    sourceCommit: args["source-commit"],
    target: args.target
  });
  console.log(
    `Built ${result.target} public plugin ${result.version} from ${result.sourceCommit} ` +
      `with ${result.files} files at ${path.resolve(args.output)}.`
  );
}
