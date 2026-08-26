import { copyFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const repositoryRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const sourceRoot = path.join(repositoryRoot, "plugins/uredan");
const outputRoot = path.join(repositoryRoot, "plugins/uredan-codex");
const files = [
  [".app.json", ".app.json"],
  [".codex-plugin/plugin.json", ".codex-plugin/plugin.json"],
  ["README.md", "README.md"],
  ["codex-mcp.toml.example", "codex-mcp.toml.example"],
  ["assets/uredan-icon.svg", "assets/uredan-icon.svg"],
  ...["capture-work", "plan-day", "review-work", "work-on-task"].flatMap((skill) => [
    [`skills/${skill}/SKILL.md`, `skills/${skill}/SKILL.md`],
    [`skills/${skill}/agents/openai.yaml`, `skills/${skill}/agents/openai.yaml`]
  ])
];

for (const [source, destination] of files) {
  const output = path.join(outputRoot, destination);
  mkdirSync(path.dirname(output), { recursive: true });
  copyFileSync(path.join(sourceRoot, source), output);
}

console.log(`Built Codex plugin adapter with ${files.length} files.`);
