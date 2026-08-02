import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const CANONICAL_MCP_URL = "https://app.uredan.com/mcp";
const EXPECTED_SKILLS = ["capture-work", "plan-day", "review-work"];
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function readJson(root, relativePath) {
  return JSON.parse(readFileSync(path.join(root, relativePath), "utf8"));
}

function readText(root, relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

function validateSkill(root, skillName, knownTools) {
  const skillPath = `plugins/uredan/skills/${skillName}/SKILL.md`;
  const agentPath = `plugins/uredan/skills/${skillName}/agents/openai.yaml`;
  const skill = readText(root, skillPath);
  const agent = readText(root, agentPath);
  const frontmatter = skill.match(/^---\n([\s\S]*?)\n---/u)?.[1];

  invariant(frontmatter, `${skillPath} must start with closed YAML frontmatter`);
  invariant(
    new RegExp(`^name: ${skillName}$`, "mu").test(frontmatter),
    `${skillPath} name must match its directory`
  );
  invariant(/^description: \S.+$/mu.test(frontmatter), `${skillPath} needs a description`);
  invariant(!skill.includes("[TODO:"), `${skillPath} contains a TODO placeholder`);
  invariant(
    agent.includes(`default_prompt: "Use $${skillName}`),
    `${agentPath} default prompt must invoke $${skillName}`
  );
  invariant(
    agent.includes(`url: "${CANONICAL_MCP_URL}"`),
    `${agentPath} must use the canonical MCP URL`
  );
  invariant(
    agent.includes('transport: "streamable_http"'),
    `${agentPath} must declare Streamable HTTP`
  );

  for (const tool of skill.match(/\b(?:tasks|lists|preferences)_[a-z0-9_]+\b/gu) ?? []) {
    invariant(knownTools.has(tool), `${skillPath} references unknown MCP tool ${tool}`);
  }
}

export function validatePluginPackage(
  root = path.resolve(fileURLToPath(new URL("..", import.meta.url)))
) {
  const codexManifest = readJson(root, "plugins/uredan/.codex-plugin/plugin.json");
  const claudeManifest = readJson(root, "plugins/uredan/.claude-plugin/plugin.json");
  const mcp = readJson(root, "plugins/uredan/.mcp.json");
  const codexMarketplace = readJson(root, ".agents/plugins/marketplace.json");
  const claudeMarketplace = readJson(root, ".claude-plugin/marketplace.json");
  const evals = readJson(root, "plugins/uredan/evals/openai-submission.json");
  const legacyRegistry = readJson(root, "packages/application/src/capability-registry.json");
  const capabilityManifest = readJson(root, "packages/application/src/capability-manifest.json");

  invariant(codexManifest.name === "uredan", "Codex plugin name must be uredan");
  invariant(claudeManifest.name === codexManifest.name, "Plugin names must match");
  invariant(SEMVER.test(codexManifest.version), "Plugin version must use strict semver");
  invariant(claudeManifest.version === codexManifest.version, "Plugin versions must match");
  invariant(codexManifest.mcpServers === "./.mcp.json", "Codex must use shared MCP config");
  invariant(claudeManifest.mcpServers === "./.mcp.json", "Claude must use shared MCP config");

  const server = mcp.mcpServers?.uredan;
  invariant(server?.type === "http", "Uredan MCP server must use remote HTTP");
  invariant(server?.url === CANONICAL_MCP_URL, "Uredan MCP URL must be canonical");

  for (const field of ["websiteURL", "privacyPolicyURL", "termsOfServiceURL"]) {
    invariant(
      codexManifest.interface?.[field]?.startsWith("https://"),
      `Codex interface ${field} must be an HTTPS URL`
    );
  }
  invariant(
    Array.isArray(codexManifest.interface?.defaultPrompt) &&
      codexManifest.interface.defaultPrompt.length === 3 &&
      codexManifest.interface.defaultPrompt.every(
        (prompt) => typeof prompt === "string" && prompt.length > 0 && prompt.length <= 128
      ),
    "Codex needs exactly three valid starter prompts"
  );
  for (const field of ["composerIcon", "logo"]) {
    const relativeAsset = codexManifest.interface?.[field];
    invariant(
      typeof relativeAsset === "string" &&
        relativeAsset.startsWith("./assets/") &&
        existsSync(path.join(root, "plugins/uredan", relativeAsset)),
      `Codex ${field} must point to a packaged asset`
    );
  }

  const codexEntry = codexMarketplace.plugins?.find((entry) => entry.name === "uredan");
  invariant(codexEntry?.source?.path === "./plugins/uredan", "Codex marketplace path is invalid");
  invariant(codexEntry?.policy?.installation === "AVAILABLE", "Codex install policy is missing");
  invariant(codexEntry?.policy?.authentication === "ON_INSTALL", "Codex auth policy is missing");
  invariant(codexEntry?.category === "Productivity", "Codex category is missing");

  const claudeEntry = claudeMarketplace.plugins?.find((entry) => entry.name === "uredan");
  invariant(claudeEntry?.source === "./plugins/uredan", "Claude marketplace path is invalid");
  invariant(claudeEntry?.strict === true, "Claude marketplace must use strict validation");

  invariant(evals.positive?.length >= 5, "OpenAI submission needs at least five positive cases");
  invariant(evals.negative?.length >= 3, "OpenAI submission needs at least three negative cases");
  const evalIds = [...evals.positive, ...evals.negative].map((testCase) => testCase.id);
  invariant(new Set(evalIds).size === evalIds.length, "Plugin eval case IDs must be unique");

  const knownTools = new Set([
    ...legacyRegistry.capabilities.map((capability) => capability.mcp?.tool).filter(Boolean),
    ...capabilityManifest.capabilities.map((capability) => capability.mcp?.tool).filter(Boolean)
  ]);
  for (const skillName of EXPECTED_SKILLS) validateSkill(root, skillName, knownTools);

  return {
    plugin: codexManifest.name,
    version: codexManifest.version,
    skills: EXPECTED_SKILLS.length,
    positiveCases: evals.positive.length,
    negativeCases: evals.negative.length
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = validatePluginPackage();
  console.log(
    `Plugin validation passed: ${result.plugin}@${result.version}, ${result.skills} skills, ` +
      `${result.positiveCases} positive and ${result.negativeCases} negative cases.`
  );
}
