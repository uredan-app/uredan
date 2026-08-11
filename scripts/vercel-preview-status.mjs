import { appendFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import process from "node:process";

export const DEFAULT_DISCOVERY_TIMEOUT_MS = 20_000;
export const DEFAULT_POLL_INTERVAL_MS = 2_000;
export const DEFAULT_STATUS_TIMEOUT_MS = 10 * 60_000;

const GITHUB_API_VERSION = "2022-11-28";
const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SHA_PATTERN = /^[a-f0-9]{40}$/i;
const STATUS_STATES = new Set(["error", "failure", "pending", "success"]);

export class PreviewStatusError extends Error {
  constructor(message) {
    super(message);
    this.name = "PreviewStatusError";
  }
}

function requiredValue(value, description) {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (!normalized) throw new PreviewStatusError(`${description} is required.`);
  return normalized;
}

export function normalizeExpectedContexts(contexts) {
  if (!Array.isArray(contexts) || contexts.length === 0) {
    throw new PreviewStatusError("At least one --context is required.");
  }

  const normalized = contexts.map((context) => requiredValue(context, "Status context"));
  if (new Set(normalized).size !== normalized.length) {
    throw new PreviewStatusError("Each expected status context must be unique.");
  }
  return normalized;
}

function validatedRepository(repository) {
  const normalized = requiredValue(repository, "--repository");
  if (!REPOSITORY_PATTERN.test(normalized)) {
    throw new PreviewStatusError("--repository must use the owner/name format.");
  }
  return normalized;
}

function validatedSha(sha) {
  const normalized = requiredValue(sha, "--sha");
  if (!SHA_PATTERN.test(normalized)) {
    throw new PreviewStatusError("--sha must be a complete Git commit SHA.");
  }
  return normalized.toLowerCase();
}

function positiveDuration(value, description, { allowZero = false } = {}) {
  if (
    !Number.isFinite(value) ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    (!allowZero && value === 0)
  ) {
    throw new PreviewStatusError(
      `${description} must be ${allowZero ? "non-negative" : "positive"}.`
    );
  }
  return value;
}

function statusOrder(status, fallbackIndex) {
  const timestamp = Date.parse(status?.updated_at ?? status?.created_at ?? "");
  const id = Number.isSafeInteger(status?.id) ? status.id : 0;
  return {
    id,
    index: -fallbackIndex,
    timestamp: Number.isFinite(timestamp) ? timestamp : 0
  };
}

function isNewerStatus(candidate, current, candidateIndex, currentIndex) {
  const candidateOrder = statusOrder(candidate, candidateIndex);
  const currentOrder = statusOrder(current, currentIndex);
  if (candidateOrder.timestamp !== currentOrder.timestamp) {
    return candidateOrder.timestamp > currentOrder.timestamp;
  }
  if (candidateOrder.id !== currentOrder.id) return candidateOrder.id > currentOrder.id;
  return candidateOrder.index > currentOrder.index;
}

export function latestExpectedStatuses(statuses, expectedContexts) {
  if (!Array.isArray(statuses)) {
    throw new PreviewStatusError("GitHub returned invalid commit-status data.");
  }
  const contexts = normalizeExpectedContexts(expectedContexts);
  const expected = new Set(contexts);
  const latest = new Map();
  const latestIndexes = new Map();

  statuses.forEach((status, index) => {
    if (!status || typeof status.context !== "string" || !expected.has(status.context)) return;
    const current = latest.get(status.context);
    if (!current || isNewerStatus(status, current, index, latestIndexes.get(status.context))) {
      latest.set(status.context, status);
      latestIndexes.set(status.context, index);
    }
  });

  return latest;
}

export function evaluateExpectedStatuses(statuses, expectedContexts) {
  const contexts = normalizeExpectedContexts(expectedContexts);
  const latest = latestExpectedStatuses(statuses, contexts);
  const missing = [];
  const pending = [];
  const successful = [];
  const terminalFailures = [];

  for (const context of contexts) {
    const status = latest.get(context);
    if (!status) {
      missing.push(context);
      continue;
    }
    if (!STATUS_STATES.has(status.state)) {
      throw new PreviewStatusError(
        `GitHub returned an unsupported state for the ${context} status context.`
      );
    }
    if (status.state === "success") successful.push(context);
    else if (status.state === "pending") pending.push(context);
    else terminalFailures.push({ context, state: status.state });
  }

  return {
    allPresent: missing.length === 0,
    allSuccessful: successful.length === contexts.length,
    missing,
    pending,
    successful,
    terminalFailures
  };
}

export async function fetchGitHubCommitStatuses({
  repository,
  request = globalThis.fetch,
  requestTimeoutMs = 15_000,
  sha,
  token
}) {
  const normalizedRepository = validatedRepository(repository);
  const normalizedSha = validatedSha(sha);
  const normalizedToken = requiredValue(token, "GITHUB_TOKEN");
  positiveDuration(requestTimeoutMs, "requestTimeoutMs");

  const [owner, name] = normalizedRepository.split("/");
  let response;
  try {
    response = await request(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
        name
      )}/commits/${normalizedSha}/status?per_page=100`,
      {
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${normalizedToken}`,
          "User-Agent": "uredan-vercel-preview-status",
          "X-GitHub-Api-Version": GITHUB_API_VERSION
        },
        signal: AbortSignal.timeout(requestTimeoutMs)
      }
    );
  } catch {
    throw new PreviewStatusError("GitHub commit-status lookup could not reach the API.");
  }

  if (!response?.ok) {
    throw new PreviewStatusError(
      `GitHub commit-status lookup failed with HTTP ${response?.status ?? "unknown"}.`
    );
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new PreviewStatusError("GitHub returned invalid commit-status JSON.");
  }
  const statuses = payload?.statuses;
  if (!Array.isArray(statuses)) {
    throw new PreviewStatusError("GitHub returned invalid commit-status data.");
  }
  return statuses;
}

function remainingDelay(now, deadline, pollIntervalMs) {
  return Math.max(0, Math.min(pollIntervalMs, deadline - now));
}

export async function pollVercelPreviewStatuses({
  contexts,
  discoveryTimeoutMs = DEFAULT_DISCOVERY_TIMEOUT_MS,
  now = Date.now,
  onAvailability = async () => {},
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  repository,
  request = globalThis.fetch,
  requestTimeoutMs = 15_000,
  sha,
  sleep = (delayMs) => new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs)),
  statusTimeoutMs = DEFAULT_STATUS_TIMEOUT_MS,
  token
}) {
  const expectedContexts = normalizeExpectedContexts(contexts);
  const normalizedRepository = validatedRepository(repository);
  const normalizedSha = validatedSha(sha);
  const normalizedToken = requiredValue(token, "GITHUB_TOKEN");
  positiveDuration(discoveryTimeoutMs, "discoveryTimeoutMs", { allowZero: true });
  positiveDuration(pollIntervalMs, "pollIntervalMs");
  positiveDuration(requestTimeoutMs, "requestTimeoutMs");
  positiveDuration(statusTimeoutMs, "statusTimeoutMs");
  if (discoveryTimeoutMs > statusTimeoutMs) {
    throw new PreviewStatusError("discoveryTimeoutMs cannot exceed statusTimeoutMs.");
  }

  const startedAt = now();
  if (!Number.isFinite(startedAt)) throw new PreviewStatusError("now() returned an invalid value.");
  const discoveryDeadline = startedAt + discoveryTimeoutMs;
  const statusDeadline = startedAt + statusTimeoutMs;
  let available = false;

  while (true) {
    let statuses = null;
    try {
      statuses = await fetchGitHubCommitStatuses({
        repository: normalizedRepository,
        request,
        requestTimeoutMs,
        sha: normalizedSha,
        token: normalizedToken
      });
    } catch (error) {
      if (!(error instanceof PreviewStatusError)) throw error;
    }

    if (statuses) {
      const evaluation = evaluateExpectedStatuses(statuses, expectedContexts);
      if (!available && evaluation.allPresent) {
        available = true;
        await onAvailability(true);
      }
      if (evaluation.terminalFailures.length > 0) {
        const failures = evaluation.terminalFailures
          .map(({ context, state }) => `${context} (${state})`)
          .join(", ");
        throw new PreviewStatusError(`Vercel preview status failed: ${failures}.`);
      }
      if (available && evaluation.allSuccessful) {
        return { available: true, statuses: evaluation };
      }
    }

    const currentTime = now();
    if (!Number.isFinite(currentTime)) {
      throw new PreviewStatusError("now() returned an invalid value.");
    }
    if (!available && currentTime >= discoveryDeadline) {
      await onAvailability(false);
      return { available: false, statuses: null };
    }
    if (available && currentTime >= statusDeadline) {
      throw new PreviewStatusError("Vercel preview statuses did not succeed before timeout.");
    }

    const deadline = available ? statusDeadline : discoveryDeadline;
    const delayMs = remainingDelay(currentTime, deadline, pollIntervalMs);
    if (delayMs === 0) continue;
    await sleep(delayMs);
  }
}

export function parsePreviewStatusArguments(argv) {
  const values = {
    contexts: [],
    githubOutput: null,
    repository: null,
    sha: null
  };

  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index];
    if (!["--context", "--github-output", "--repository", "--sha"].includes(name)) {
      throw new PreviewStatusError(`Unknown argument: ${name}.`);
    }
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      throw new PreviewStatusError(`${name} requires a value.`);
    }
    index += 1;

    if (name === "--context") values.contexts.push(value);
    else if (name === "--github-output") values.githubOutput = value;
    else if (name === "--repository") values.repository = value;
    else values.sha = value;
  }

  return {
    contexts: normalizeExpectedContexts(values.contexts),
    githubOutput: requiredValue(values.githubOutput, "--github-output"),
    repository: validatedRepository(values.repository),
    sha: validatedSha(values.sha)
  };
}

export function availabilityOutputWriter(githubOutput) {
  const outputPath = requiredValue(githubOutput, "--github-output");
  let written = null;
  return async (available) => {
    if (typeof available !== "boolean") {
      throw new PreviewStatusError("Availability output must be a boolean.");
    }
    if (written !== null) {
      if (written === available) return;
      throw new PreviewStatusError("Availability output cannot change after it is written.");
    }
    await appendFile(outputPath, `available=${available}\n`);
    written = available;
  };
}

async function run() {
  const { contexts, githubOutput, repository, sha } = parsePreviewStatusArguments(
    process.argv.slice(2)
  );
  const result = await pollVercelPreviewStatuses({
    contexts,
    onAvailability: availabilityOutputWriter(githubOutput),
    repository,
    sha,
    token: process.env.GITHUB_TOKEN
  });

  if (result.available) {
    console.log("All expected Vercel preview statuses succeeded.");
  } else {
    console.log("Vercel preview statuses are unavailable; use the GitHub build fallback.");
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  run().catch((error) => {
    console.error(error instanceof Error ? error.message : "Unknown preview-status error.");
    process.exitCode = 1;
  });
}
