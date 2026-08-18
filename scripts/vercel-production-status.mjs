import { appendFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import process from "node:process";

import {
  evaluateExpectedStatuses,
  fetchGitHubCommitStatuses,
  PreviewStatusError
} from "./vercel-preview-status.mjs";

export const PRODUCTION_VERCEL_CONTEXTS = Object.freeze([
  "Vercel – uredan-app",
  "Vercel – uredan-web"
]);

function argument(argv, name) {
  const index = argv.indexOf(name);
  return index === -1 ? null : (argv[index + 1] ?? null);
}

function requiredArgument(argv, name) {
  const value = argument(argv, name)?.trim();
  if (!value || value.startsWith("--")) {
    throw new PreviewStatusError(`${name} is required.`);
  }
  return value;
}

export async function exactProductionBuildsReady({
  repository,
  request = globalThis.fetch,
  sha,
  token
}) {
  const statuses = await fetchGitHubCommitStatuses({ repository, request, sha, token });
  const evaluation = evaluateExpectedStatuses(statuses, PRODUCTION_VERCEL_CONTEXTS);

  if (evaluation.terminalFailures.length > 0) {
    const failures = evaluation.terminalFailures
      .map(({ context, state }) => `${context} (${state})`)
      .join(", ");
    throw new PreviewStatusError(`Vercel Production status failed: ${failures}.`);
  }

  return {
    evaluation,
    ready: evaluation.allSuccessful
  };
}

async function run() {
  const argv = process.argv.slice(2);
  const githubOutput = requiredArgument(argv, "--github-output");
  const result = await exactProductionBuildsReady({
    repository: requiredArgument(argv, "--repository"),
    sha: requiredArgument(argv, "--sha"),
    token: process.env.GITHUB_TOKEN
  });

  await appendFile(githubOutput, `builds_ready=${result.ready}\n`);
  if (result.ready) {
    console.log("Both exact-SHA Vercel Production builds are ready.");
  } else {
    const pending = [...result.evaluation.missing, ...result.evaluation.pending];
    console.log(`Waiting for Vercel Production statuses: ${pending.join(", ")}.`);
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  run().catch((error) => {
    console.error(error instanceof Error ? error.message : "Unknown production-status error.");
    process.exitCode = 1;
  });
}
