const GITHUB_API_VERSION = "2022-11-28";
const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SHA_PATTERN = /^[a-f0-9]{40}$/i;
const STATUS_STATES = new Set(["error", "failure", "pending", "success"]);

export class CommitStatusError extends Error {
  constructor(message) {
    super(message);
    this.name = "CommitStatusError";
  }
}

function requiredValue(value, description) {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (!normalized) throw new CommitStatusError(`${description} is required.`);
  return normalized;
}

export function normalizeExpectedContexts(contexts) {
  if (!Array.isArray(contexts) || contexts.length === 0) {
    throw new CommitStatusError("At least one --context is required.");
  }

  const normalized = contexts.map((context) => requiredValue(context, "Status context"));
  if (new Set(normalized).size !== normalized.length) {
    throw new CommitStatusError("Each expected status context must be unique.");
  }
  return normalized;
}

function validatedRepository(repository) {
  const normalized = requiredValue(repository, "--repository");
  if (!REPOSITORY_PATTERN.test(normalized)) {
    throw new CommitStatusError("--repository must use the owner/name format.");
  }
  return normalized;
}

function validatedSha(sha) {
  const normalized = requiredValue(sha, "--sha");
  if (!SHA_PATTERN.test(normalized)) {
    throw new CommitStatusError("--sha must be a complete Git commit SHA.");
  }
  return normalized.toLowerCase();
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
    throw new CommitStatusError("GitHub returned invalid commit-status data.");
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
      throw new CommitStatusError(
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
  if (!Number.isSafeInteger(requestTimeoutMs) || requestTimeoutMs <= 0) {
    throw new CommitStatusError("requestTimeoutMs must be positive.");
  }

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
          "User-Agent": "uredan-vercel-production-status",
          "X-GitHub-Api-Version": GITHUB_API_VERSION
        },
        signal: AbortSignal.timeout(requestTimeoutMs)
      }
    );
  } catch {
    throw new CommitStatusError("GitHub commit-status lookup could not reach the API.");
  }

  if (!response?.ok) {
    throw new CommitStatusError(
      `GitHub commit-status lookup failed with HTTP ${response?.status ?? "unknown"}.`
    );
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new CommitStatusError("GitHub returned invalid commit-status JSON.");
  }
  const statuses = payload?.statuses;
  if (!Array.isArray(statuses)) {
    throw new CommitStatusError("GitHub returned invalid commit-status data.");
  }
  return statuses;
}
