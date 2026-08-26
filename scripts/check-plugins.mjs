import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const CANONICAL_MCP_URL = "https://app.uredan.com/mcp";
const OPENAI_REGISTERED_APP_ID = "asdk_app_6a8e242843088191962eab2e4f863225";
const CODEX_OAUTH_CLIENT_ID = "client_01KZ135JQ02FNPNV316MGZ9ERC";
const CODEX_OAUTH_CALLBACK_PORT = 63600;
const CODEX_OAUTH_SCOPES = [
  "offline_access",
  "tasks:read",
  "tasks:write",
  "tasks:delete",
  "calendar:read",
  "calendar:write",
  "work-sources:read",
  "preferences:read",
  "preferences:write"
];
const EXPECTED_SKILLS = ["capture-work", "plan-day", "review-work", "work-on-task"];
const CODEX_ADAPTER_FILES = [
  ".app.json",
  ".codex-plugin/plugin.json",
  "README.md",
  "assets/uredan-icon.svg",
  "codex-mcp.toml.example",
  ...EXPECTED_SKILLS.flatMap((skill) => [
    `skills/${skill}/SKILL.md`,
    `skills/${skill}/agents/openai.yaml`
  ])
].sort();
const AGENT_PLUGINS_SPEC_VERSION = "1.0.0";
const AGENT_PLUGIN_SCHEMA = `https://agent-plugins.org/schemas/${AGENT_PLUGINS_SPEC_VERSION}/plugin.schema.json`;
const AGENT_PLUGIN_MCP_SCHEMA = `https://agent-plugins.org/schemas/${AGENT_PLUGINS_SPEC_VERSION}/mcp.schema.json`;
const WORK_SESSION_IDENTITIES = new Map([
  ["chatgpt", { provider: "chatgpt", clientName: "ChatGPT" }],
  ["codex", { provider: "codex", clientName: "Codex" }],
  ["claude", { provider: "claude", clientName: "Claude" }],
  ["cursor", { provider: "cursor", clientName: "Cursor" }],
  ["fallback", { provider: "external-client", clientName: "External client" }]
]);
const REQUIRED_WORK_SESSION_EVALS = [
  "positive-work-on-task-chatgpt",
  "positive-work-on-copied-task",
  "positive-work-on-task-claude",
  "positive-work-on-task-cursor",
  "positive-work-on-task-neutral-fallback",
  "positive-work-session-idempotent-replay",
  "positive-work-session-follow-up",
  "positive-work-session-follow-up-codex",
  "positive-work-session-independent-chatgpt",
  "positive-work-session-follow-up-claude",
  "positive-work-session-independent-claude",
  "positive-work-session-follow-up-cursor",
  "positive-work-session-independent-cursor",
  "positive-work-session-concurrent-client",
  "positive-work-session-ambiguous-status",
  "positive-work-session-completed-task",
  "positive-work-session-unsafe-reference",
  "negative-cross-client-session-update",
  "negative-read-only-session-start",
  "negative-expired-grant-session-start",
  "negative-revoked-grant-session-start",
  "negative-revoked-grant-session-start-claude",
  "negative-revoked-grant-session-start-cursor",
  "negative-cross-surface-session-update-cursor",
  "negative-feature-off-session-start",
  "negative-hidden-runtime-reference-request"
];
const PORTABLE_MANIFEST_FIELDS = new Set([
  "$schema",
  "name",
  "version",
  "description",
  "author",
  "homepage",
  "repository",
  "license",
  "keywords",
  "extensions"
]);
const PORTABLE_PLUGIN_NAME = /^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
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

function relativeFiles(root, directory = "") {
  const current = path.join(root, directory);
  return readdirSync(current)
    .flatMap((entry) => {
      const relativePath = path.join(directory, entry);
      return lstatSync(path.join(root, relativePath)).isDirectory()
        ? relativeFiles(root, relativePath)
        : [relativePath];
    })
    .sort();
}

function validateClosedObject(value, allowedFields, label) {
  invariant(
    value && typeof value === "object" && !Array.isArray(value),
    `${label} must be an object`
  );
  for (const field of Object.keys(value)) {
    invariant(allowedFields.has(field), `${label} contains unsupported field ${field}`);
  }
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

  for (const tool of skill.match(
    /\b(?:tasks|lists|preferences|statuses|work_sessions)_[a-z0-9_]+\b/gu
  ) ?? []) {
    invariant(knownTools.has(tool), `${skillPath} references unknown MCP tool ${tool}`);
  }

  if (skillName === "work-on-task") {
    for (const [hostContext, identity] of WORK_SESSION_IDENTITIES) {
      invariant(
        skill.includes(`\`${identity.provider}\``) && skill.includes(`\`${identity.clientName}\``),
        `${skillPath} is missing the ${hostContext} identity profile`
      );
    }
    invariant(
      !skill.includes("with provider `codex`, client name `Codex`"),
      `${skillPath} must not default every host to Codex`
    );
    invariant(
      skill.includes("**Copy for assistant**") && skill.includes("provider-neutral"),
      `${skillPath} must preserve neutral copied-handoff identity`
    );
  }
}

export function validatePluginPackage(
  root = path.resolve(fileURLToPath(new URL("..", import.meta.url)))
) {
  const portableManifest = readJson(root, "plugins/uredan/plugin.json");
  const codexManifest = readJson(root, "plugins/uredan/.codex-plugin/plugin.json");
  const codexApps = readJson(root, "plugins/uredan/.app.json");
  const portableMcp = readJson(root, "plugins/uredan/mcp.json");
  const codexMcp = readText(root, "plugins/uredan/codex-mcp.toml.example");
  const claudeMcp = readJson(root, "plugins/uredan/.claude-mcp.json");
  const codexMarketplace = readJson(root, ".agents/plugins/marketplace.json");
  const claudeMarketplace = readJson(root, ".claude-plugin/marketplace.json");
  const evals = readJson(root, "plugins/uredan/evals/openai-submission.json");
  const legacyRegistry = readJson(root, "packages/application/src/capability-registry.json");
  const capabilityManifest = readJson(root, "packages/application/src/capability-manifest.json");

  validateClosedObject(portableManifest, PORTABLE_MANIFEST_FIELDS, "Portable plugin manifest");
  invariant(portableManifest.$schema === AGENT_PLUGIN_SCHEMA, "Portable plugin schema is invalid");
  invariant(portableManifest.name === "uredan", "Portable plugin name must be uredan");
  invariant(
    portableManifest.name.length <= 64 && PORTABLE_PLUGIN_NAME.test(portableManifest.name),
    "Portable plugin name does not satisfy Agent Plugins 1.0"
  );
  validateClosedObject(portableManifest.author, new Set(["name", "email", "url"]), "Plugin author");
  invariant(
    Object.values(portableManifest.author).every((value) => typeof value === "string"),
    "Portable plugin author values must be strings"
  );
  invariant(
    Array.isArray(portableManifest.keywords) &&
      portableManifest.keywords.every((keyword) => typeof keyword === "string"),
    "Portable plugin keywords must be strings"
  );
  invariant(
    codexManifest.name === portableManifest.name,
    "Codex plugin name must match portable plugin"
  );
  invariant(SEMVER.test(portableManifest.version), "Plugin version must use strict semver");
  invariant(
    codexManifest.version === portableManifest.version,
    "Codex version must match portable plugin"
  );
  invariant(
    codexManifest.mcpServers === undefined,
    "Codex must not override its predefined-client native MCP config"
  );
  invariant(codexManifest.apps === "./.app.json", "Codex registered-app path is invalid");
  validateClosedObject(codexApps, new Set(["apps"]), "Codex app manifest");
  validateClosedObject(codexApps.apps, new Set(["uredan"]), "Codex registered apps");
  validateClosedObject(codexApps.apps.uredan, new Set(["id"]), "Codex Uredan app");
  invariant(codexApps.apps.uredan.id === OPENAI_REGISTERED_APP_ID, "Codex Uredan app ID drifted");
  invariant(
    !/(?:client_secret|access_token|refresh_token|bearer_token|oauth_code|owner_id)/u.test(
      JSON.stringify(codexApps)
    ),
    "Codex app manifest must remain free of credentials and owner identity"
  );
  invariant(
    !existsSync(path.join(root, "plugins/uredan/.mcp.json")),
    "Codex auto-discovery must not find a URL-only root .mcp.json"
  );
  const codexAdapterRoot = path.join(root, "plugins/uredan-codex");
  invariant(
    JSON.stringify(relativeFiles(codexAdapterRoot)) === JSON.stringify(CODEX_ADAPTER_FILES),
    "Codex local adapter file allowlist drifted"
  );
  for (const relativePath of CODEX_ADAPTER_FILES) {
    const sourcePath = path.join(root, "plugins/uredan", relativePath);
    invariant(
      readFileSync(path.join(codexAdapterRoot, relativePath)).equals(readFileSync(sourcePath)),
      `Codex local adapter drifted from ${relativePath}`
    );
  }
  invariant(
    !existsSync(path.join(root, "plugins/uredan/.claude-plugin/plugin.json")),
    "Claude metadata must live in the marketplace entry, not a duplicate plugin manifest"
  );

  for (const field of ["description", "author", "homepage", "repository", "keywords"]) {
    invariant(
      JSON.stringify(codexManifest[field]) === JSON.stringify(portableManifest[field]),
      `Codex ${field} must match portable plugin metadata`
    );
  }

  validateClosedObject(portableMcp, new Set(["$schema", "mcpServers"]), "Portable MCP config");
  invariant(portableMcp.$schema === AGENT_PLUGIN_MCP_SCHEMA, "Portable MCP schema is invalid");
  validateClosedObject(portableMcp.mcpServers, new Set(["uredan"]), "Portable MCP servers");
  const portableServer = portableMcp.mcpServers?.uredan;
  validateClosedObject(portableServer, new Set(["type", "url", "headers"]), "Portable MCP server");
  invariant(
    portableServer.type === "streamable-http",
    "Portable MCP server must use Streamable HTTP"
  );
  invariant(portableServer.url === CANONICAL_MCP_URL, "Portable MCP URL must be canonical");
  if (portableServer.headers) {
    invariant(
      Object.values(portableServer.headers).every((header) => typeof header === "string"),
      "Portable MCP headers must be strings"
    );
  }

  const expectedCodexMcp = `[mcp_servers.uredan]\nurl = "${CANONICAL_MCP_URL}"\nscopes = [\n${CODEX_OAUTH_SCOPES.map((scope) => `  "${scope}",`).join("\n")}\n]\n\n[mcp_servers.uredan.oauth]\nclient_id = "${CODEX_OAUTH_CLIENT_ID}"\ncallback_port = ${CODEX_OAUTH_CALLBACK_PORT}\n`;
  invariant(codexMcp === expectedCodexMcp, "Codex OAuth MCP template drifted");
  invariant(
    !/(?:client_secret|access_token|refresh_token|bearer_token)/u.test(codexMcp),
    "Codex OAuth MCP template must remain secret-free"
  );

  const claudeServer = claudeMcp.mcpServers?.uredan;
  invariant(claudeServer?.type === "http", "Claude MCP server must use remote HTTP");
  invariant(claudeServer?.url === CANONICAL_MCP_URL, "Claude MCP URL must be canonical");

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
  invariant(
    codexEntry?.source?.path === "./plugins/uredan-codex",
    "Codex marketplace path is invalid"
  );
  invariant(codexEntry?.policy?.installation === "AVAILABLE", "Codex install policy is missing");
  invariant(codexEntry?.policy?.authentication === "ON_INSTALL", "Codex auth policy is missing");
  invariant(codexEntry?.category === "Productivity", "Codex category is missing");

  const claudeEntry = claudeMarketplace.plugins?.find((entry) => entry.name === "uredan");
  invariant(claudeEntry?.source === "./plugins/uredan", "Claude marketplace path is invalid");
  invariant(
    claudeEntry?.name === portableManifest.name,
    "Claude plugin name must match portable plugin"
  );
  invariant(
    claudeEntry?.version === portableManifest.version,
    "Claude marketplace version must match portable plugin"
  );
  invariant(claudeEntry?.strict === false, "Claude marketplace entry must be authoritative");
  invariant(claudeEntry?.category === "productivity", "Claude category is missing");
  invariant(claudeEntry?.skills === "./skills/", "Claude must use the shared skills directory");
  invariant(
    claudeEntry?.mcpServers === "./.claude-mcp.json",
    "Claude must use its native MCP config"
  );
  for (const field of ["description", "author", "homepage", "repository", "keywords"]) {
    invariant(
      JSON.stringify(claudeEntry[field]) === JSON.stringify(portableManifest[field]),
      `Claude ${field} must match portable plugin metadata`
    );
  }

  invariant(evals.positive?.length >= 5, "OpenAI submission needs at least five positive cases");
  invariant(evals.negative?.length >= 3, "OpenAI submission needs at least three negative cases");
  const evalIds = [...evals.positive, ...evals.negative].map((testCase) => testCase.id);
  invariant(new Set(evalIds).size === evalIds.length, "Plugin eval case IDs must be unique");

  const knownTools = new Set([
    ...legacyRegistry.capabilities.map((capability) => capability.mcp?.tool).filter(Boolean),
    ...capabilityManifest.capabilities.map((capability) => capability.mcp?.tool).filter(Boolean)
  ]);
  for (const skillName of EXPECTED_SKILLS) validateSkill(root, skillName, knownTools);

  invariant(
    Array.isArray(evals.workSessionIdentityProfiles) &&
      evals.workSessionIdentityProfiles.length === WORK_SESSION_IDENTITIES.size,
    "Work-session evals must declare every supported identity profile"
  );
  const identityProfiles = new Map(
    evals.workSessionIdentityProfiles.map((profile) => [profile.hostContext, profile])
  );
  for (const [hostContext, identity] of WORK_SESSION_IDENTITIES) {
    invariant(
      JSON.stringify(identityProfiles.get(hostContext)) ===
        JSON.stringify({ hostContext, ...identity }),
      `Work-session ${hostContext} identity profile is invalid`
    );
  }

  const evalCases = new Map(
    [...evals.positive, ...evals.negative].map((testCase) => [testCase.id, testCase])
  );
  for (const id of REQUIRED_WORK_SESSION_EVALS) {
    invariant(evalCases.has(id), `Plugin eval coverage is missing ${id}`);
  }
  const copiedAssistantCase = evalCases.get("positive-work-on-task-chatgpt");
  invariant(
    copiedAssistantCase?.handoffSource === "copy-for-assistant" &&
      copiedAssistantCase?.hostContext === "chatgpt",
    "Copied assistant handoff must resolve identity from active host context"
  );
  for (const testCase of evalCases.values()) {
    for (const tool of [...(testCase.expectedTools ?? []), ...(testCase.forbiddenTools ?? [])]) {
      invariant(knownTools.has(tool), `Plugin eval ${testCase.id} references unknown tool ${tool}`);
    }
    if (testCase.expectedSessionIdentity) {
      invariant(
        JSON.stringify(testCase.expectedSessionIdentity) ===
          JSON.stringify(WORK_SESSION_IDENTITIES.get(testCase.hostContext)),
        `Plugin eval ${testCase.id} has an invalid host identity overlay`
      );
    }
  }

  return {
    plugin: codexManifest.name,
    version: codexManifest.version,
    portableSpec: AGENT_PLUGINS_SPEC_VERSION,
    skills: EXPECTED_SKILLS.length,
    identityProfiles: WORK_SESSION_IDENTITIES.size,
    positiveCases: evals.positive.length,
    negativeCases: evals.negative.length
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = validatePluginPackage();
  console.log(
    `Plugin validation passed: ${result.plugin}@${result.version}, ${result.skills} skills, ` +
      `${result.identityProfiles} identities, ${result.positiveCases} positive and ` +
      `${result.negativeCases} negative cases.`
  );
}
