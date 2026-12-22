import { spawnSync } from "node:child_process";
import { appendFile } from "node:fs/promises";
import process from "node:process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SHA_PATTERN = /^[a-f0-9]{40}$/;
const VERCEL_DEPLOYMENT_ID_PATTERN = /^dpl_[A-Za-z0-9]+$/;
const VERCEL_PROJECT_ID_PATTERN = /^prj_[A-Za-z0-9]+$/;
const PRODUCTION_URL_PATTERN = /^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const DEPLOYMENT_URL_PATTERN = /https:\/\/[a-z0-9.-]+\.vercel\.app/gi;
const API_TIMEOUT_MS = 60_000;
const INSPECT_TIMEOUT_MS = 3 * 60_000;
const TRANSITION_POLL_MS = 2_000;
const TRANSITION_TIMEOUT_MS = 15 * 60_000;
const GITHUB_API_VERSION = "2022-11-28";
const PRODUCTION_DEPLOYMENT_CONTROLLER = "uredan-production-v1";
const PRODUCTION_DEPLOYMENT_ENVIRONMENT = "uredan-production";
const PRODUCTION_DEPLOYMENT_TASK = "uredan-production";
const PRODUCTION_FUNCTION_REGIONS = Object.freeze(["iad1"]);
const GITHUB_PAGE_SIZE = 100;
const CI_MERGE_PROVENANCE_CONTEXT = "Uredan CI tested merge";
const CI_MERGE_PROVENANCE_PATTERN = /^base=([a-f0-9]{40});tree=([a-f0-9]{40})$/;

export class ReleaseError extends Error {
  constructor(message) {
    super(message);
    this.name = "ReleaseError";
  }
}

function required(environment, name) {
  const value = environment[name]?.trim();
  if (!value) throw new ReleaseError(`${name} is required for production releases.`);
  return value;
}

function validVercelDeploymentId(value, description = "Vercel deployment ID") {
  if (!VERCEL_DEPLOYMENT_ID_PATTERN.test(value)) {
    throw new ReleaseError(`${description} is invalid.`);
  }
  return value;
}

function normalizedUrl(value) {
  return value.startsWith("http://") || value.startsWith("https://") ? value : `https://${value}`;
}

export function parseDeploymentUrl(output) {
  const matches = output.match(DEPLOYMENT_URL_PATTERN);
  if (!matches?.length) {
    throw new ReleaseError("Vercel did not return a deployment URL.");
  }
  return matches.at(-1);
}

function parseJson(output, description) {
  try {
    return JSON.parse(output);
  } catch {
    throw new ReleaseError(`Vercel returned invalid JSON while ${description}.`);
  }
}

export function releaseChildEnvironment(environment, overrides) {
  const childEnvironment = { ...environment };
  for (const name of Object.keys(childEnvironment)) {
    if (
      name.includes("DATABASE_URL") ||
      /(?:API_KEY|PASSWORD|PRIVATE_KEY|SECRET|TOKEN)/.test(name)
    ) {
      delete childEnvironment[name];
    }
  }
  return {
    ...childEnvironment,
    ...overrides
  };
}

function githubHeaders(token) {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    "User-Agent": "uredan-production-release",
    "X-GitHub-Api-Version": GITHUB_API_VERSION
  };
}

function retryableGitHubResponse(response) {
  return (
    response.status === 408 ||
    response.status === 429 ||
    response.status >= 500 ||
    (response.status === 403 &&
      (response.headers?.get?.("retry-after") ||
        response.headers?.get?.("x-ratelimit-remaining") === "0"))
  );
}

function githubRetryDelay(response, attempt) {
  const retryAfterSeconds = Number(response?.headers?.get?.("retry-after"));
  if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0) {
    return Math.min(retryAfterSeconds * 1_000, 60_000);
  }
  return attempt * 5_000;
}

async function githubJson({ description, request, token, url, wait }) {
  let lastError;
  let retryDelayMs = 5_000;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await request(url, {
        headers: githubHeaders(token),
        signal: AbortSignal.timeout(API_TIMEOUT_MS)
      });
      if (response.status !== 200) {
        const retryable = retryableGitHubResponse(response);
        if (!retryable || attempt === 3) {
          throw new ReleaseError(`${description} failed with HTTP ${response.status}.`);
        }
        retryDelayMs = githubRetryDelay(response, attempt);
      } else {
        try {
          return await response.json();
        } catch {
          throw new ReleaseError(`${description} returned invalid JSON.`);
        }
      }
    } catch (error) {
      lastError = error;
      if (error instanceof ReleaseError || attempt === 3) break;
    }

    await wait(retryDelayMs);
  }

  if (lastError instanceof ReleaseError) throw lastError;
  throw new ReleaseError(`${description} could not reach the GitHub API.`);
}

async function githubMutationAttempt({
  body,
  description,
  expectedStatus = 201,
  request,
  token,
  url
}) {
  let response;
  try {
    response = await request(url, {
      body: JSON.stringify(body),
      headers: githubHeaders(token),
      method: "POST",
      signal: AbortSignal.timeout(API_TIMEOUT_MS)
    });
  } catch {
    return {
      ambiguous: true,
      error: new ReleaseError(`${description} did not return a response.`),
      retryDelayMs: 0
    };
  }

  if (response.status !== expectedStatus) {
    const ambiguous = retryableGitHubResponse(response);
    const error = new ReleaseError(`${description} failed with HTTP ${response.status}.`);
    if (ambiguous) {
      return {
        ambiguous: true,
        error,
        retryDelayMs: githubRetryDelay(response, 1)
      };
    }
    throw error;
  }

  try {
    return { ambiguous: false, value: await response.json() };
  } catch {
    return {
      ambiguous: true,
      error: new ReleaseError(`${description} returned invalid JSON.`),
      retryDelayMs: 0
    };
  }
}

function productionDeploymentPayload(payload) {
  if (typeof payload === "string") {
    try {
      return JSON.parse(payload);
    } catch {
      return null;
    }
  }
  return payload && typeof payload === "object" ? payload : null;
}

function validProductionDeploymentPayload(payload) {
  return (
    payload?.controller === PRODUCTION_DEPLOYMENT_CONTROLLER &&
    payload.schemaVersion === 1 &&
    PRODUCTION_URL_PATTERN.test(payload.appHost) &&
    VERCEL_PROJECT_ID_PATTERN.test(payload.appProjectId) &&
    VERCEL_DEPLOYMENT_ID_PATTERN.test(payload.previousAppDeploymentId) &&
    VERCEL_DEPLOYMENT_ID_PATTERN.test(payload.previousWebDeploymentId) &&
    SHA_PATTERN.test(payload.releaseSha) &&
    VERCEL_DEPLOYMENT_ID_PATTERN.test(payload.stagedAppDeploymentId) &&
    VERCEL_DEPLOYMENT_ID_PATTERN.test(payload.stagedWebDeploymentId) &&
    PRODUCTION_URL_PATTERN.test(payload.webHost) &&
    VERCEL_PROJECT_ID_PATTERN.test(payload.webProjectId) &&
    /^\d+$/.test(payload.workflowRunId) &&
    /^\d+$/.test(payload.workflowRunAttempt)
  );
}

function validProductionDeployment(deployment) {
  const payload = productionDeploymentPayload(deployment?.payload);
  return (
    Number.isSafeInteger(deployment?.id) &&
    SHA_PATTERN.test(deployment?.sha) &&
    deployment.environment === PRODUCTION_DEPLOYMENT_ENVIRONMENT &&
    deployment.task === PRODUCTION_DEPLOYMENT_TASK &&
    deployment.production_environment === true &&
    deployment.transient_environment === false &&
    validProductionDeploymentPayload(payload) &&
    payload.releaseSha === deployment.sha
  );
}

function validateGitHubReleaseContext(environment, request) {
  const token = required(environment, "GITHUB_TOKEN");
  const repository = required(environment, "GITHUB_REPOSITORY");
  const releaseSha = required(environment, "RELEASE_SHA");
  if (!SHA_PATTERN.test(releaseSha)) {
    throw new ReleaseError("RELEASE_SHA must be a full lowercase Git commit SHA.");
  }
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    throw new ReleaseError("GITHUB_REPOSITORY must be an owner/repository pair.");
  }
  if (typeof request !== "function") {
    throw new ReleaseError("GitHub release verification requires fetch.");
  }
  return { releaseSha, repository, token };
}

function githubWorkflowRunUrl(repository, workflowRunId) {
  return `https://github.com/${repository}/actions/runs/${workflowRunId}`;
}

function ciMergeProvenanceDescription({ baseSha, treeSha }) {
  return `base=${baseSha};tree=${treeSha}`;
}

function parseCiMergeProvenanceDescription(description) {
  const match = CI_MERGE_PROVENANCE_PATTERN.exec(description ?? "");
  return match ? { baseSha: match[1], treeSha: match[2] } : null;
}

async function commitStatuses({ commitSha, repository, request, token, wait }) {
  const statuses = [];
  for (let page = 1; page <= 10; page += 1) {
    const pageStatuses = await githubJson({
      description: `GitHub commit ${commitSha} status lookup`,
      request,
      token,
      url: `https://api.github.com/repos/${repository}/commits/${commitSha}/statuses?page=${page}&per_page=${GITHUB_PAGE_SIZE}`,
      wait
    });
    if (!Array.isArray(pageStatuses)) {
      throw new ReleaseError(`GitHub commit ${commitSha} status lookup returned invalid data.`);
    }
    statuses.push(...pageStatuses);
    if (pageStatuses.length < GITHUB_PAGE_SIZE) return statuses;
  }
  throw new ReleaseError(`GitHub commit ${commitSha} statuses exceeded the safe page bound.`);
}

function matchingCiMergeProvenanceStatus(statuses, { repository, workflowRunId }) {
  const targetUrl = githubWorkflowRunUrl(repository, workflowRunId);
  return (
    statuses.find(
      (status) =>
        status?.context === CI_MERGE_PROVENANCE_CONTEXT &&
        status.state === "success" &&
        status.target_url === targetUrl &&
        parseCiMergeProvenanceDescription(status.description)
    ) ?? null
  );
}

export async function recordPullRequestCiMergeProvenance(
  environment = process.env,
  request = globalThis.fetch,
  wait = (delayMs) => new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs))
) {
  const token = required(environment, "GITHUB_TOKEN");
  const repository = required(environment, "GITHUB_REPOSITORY");
  const mergeSha = environment.CI_PULL_REQUEST_MERGE_SHA ?? required(environment, "GITHUB_SHA");
  const headSha = required(environment, "CI_PULL_REQUEST_HEAD_SHA");
  const workflowRunId = required(environment, "GITHUB_RUN_ID");
  if (environment.GITHUB_EVENT_NAME !== "pull_request") {
    throw new ReleaseError("CI merge provenance may only be recorded for pull-request runs.");
  }
  if (!SHA_PATTERN.test(mergeSha) || !SHA_PATTERN.test(headSha)) {
    throw new ReleaseError("CI merge provenance requires full lowercase merge and head SHAs.");
  }
  if (!/^\d+$/.test(workflowRunId)) {
    throw new ReleaseError("GITHUB_RUN_ID must be numeric for CI merge provenance.");
  }
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    throw new ReleaseError("GITHUB_REPOSITORY must be an owner/repository pair.");
  }

  const mergeCommit = await githubJson({
    description: `GitHub tested merge commit ${mergeSha} lookup`,
    request,
    token,
    url: `https://api.github.com/repos/${repository}/git/commits/${mergeSha}`,
    wait
  });
  const parents = mergeCommit?.parents;
  const treeSha = mergeCommit?.tree?.sha;
  if (
    !Array.isArray(parents) ||
    parents.length !== 2 ||
    parents.some((parent) => !SHA_PATTERN.test(parent?.sha)) ||
    !SHA_PATTERN.test(treeSha)
  ) {
    throw new ReleaseError(`GitHub tested merge commit ${mergeSha} returned invalid metadata.`);
  }
  if (parents[1].sha !== headSha) {
    throw new ReleaseError(`GitHub tested merge commit ${mergeSha} does not contain ${headSha}.`);
  }

  const description = ciMergeProvenanceDescription({
    baseSha: parents[0].sha,
    treeSha
  });
  const statusLookup = () =>
    commitStatuses({ commitSha: headSha, repository, request, token, wait });
  const existing = matchingCiMergeProvenanceStatus(await statusLookup(), {
    repository,
    workflowRunId
  });
  if (existing?.description === description) {
    console.log(`CI run ${workflowRunId} already records tested merge tree ${treeSha}.`);
    return existing;
  }

  const targetUrl = githubWorkflowRunUrl(repository, workflowRunId);
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const result = await githubMutationAttempt({
      body: {
        context: CI_MERGE_PROVENANCE_CONTEXT,
        description,
        state: "success",
        target_url: targetUrl
      },
      description: `GitHub CI merge provenance for run ${workflowRunId}`,
      request,
      token,
      url: `https://api.github.com/repos/${repository}/statuses/${headSha}`
    });
    if (!result.ambiguous) {
      console.log(`CI run ${workflowRunId} tested merge tree ${treeSha} on ${parents[0].sha}.`);
      return result.value;
    }

    lastError = result.error;
    if (result.retryDelayMs > 0) await wait(result.retryDelayMs);
    const reconciled = matchingCiMergeProvenanceStatus(await statusLookup(), {
      repository,
      workflowRunId
    });
    if (reconciled?.description === description) return reconciled;
    if (attempt < 3) await wait(attempt * 5_000);
  }
  throw lastError;
}

async function latestDeploymentStatus({ deployment, repository, request, token, wait }) {
  const statuses = [];
  for (let page = 1; ; page += 1) {
    const pageStatuses = await githubJson({
      description: `GitHub deployment ${deployment.id} status lookup`,
      request,
      token,
      url: `https://api.github.com/repos/${repository}/deployments/${deployment.id}/statuses?page=${page}&per_page=${GITHUB_PAGE_SIZE}`,
      wait
    });
    if (!Array.isArray(pageStatuses)) {
      throw new ReleaseError(
        `GitHub deployment ${deployment.id} status lookup returned invalid data.`
      );
    }
    statuses.push(
      ...pageStatuses.filter(
        (status) => Number.isSafeInteger(status?.id) && typeof status.state === "string"
      )
    );
    if (pageStatuses.length < GITHUB_PAGE_SIZE) break;
    if (page >= 50) {
      throw new ReleaseError(
        `GitHub deployment ${deployment.id} statuses exceeded the safe page bound.`
      );
    }
  }

  const latest = statuses.sort((left, right) => right.id - left.id)[0] ?? null;
  if (latest && latest.environment !== PRODUCTION_DEPLOYMENT_ENVIRONMENT) {
    throw new ReleaseError(
      `GitHub deployment ${deployment.id} latest status has an unexpected environment.`
    );
  }
  return latest;
}

async function productionDeployments({
  repository,
  request,
  sha,
  token,
  wait,
  rejectInvalid = true
}) {
  const deployments = [];

  for (let page = 1; ; page += 1) {
    const query = new URLSearchParams({
      environment: PRODUCTION_DEPLOYMENT_ENVIRONMENT,
      page: String(page),
      per_page: String(GITHUB_PAGE_SIZE),
      task: PRODUCTION_DEPLOYMENT_TASK
    });
    if (sha) query.set("sha", sha);
    const pageDeployments = await githubJson({
      description: "GitHub production deployment lookup",
      request,
      token,
      url: `https://api.github.com/repos/${repository}/deployments?${query}`,
      wait
    });
    if (!Array.isArray(pageDeployments)) {
      throw new ReleaseError("GitHub production deployment lookup returned invalid data.");
    }

    for (const deployment of pageDeployments) {
      if (validProductionDeployment(deployment)) {
        deployments.push(deployment);
      } else if (rejectInvalid) {
        throw new ReleaseError(
          "GitHub production deployment ledger contains an invalid controller record."
        );
      }
    }
    if (pageDeployments.length < GITHUB_PAGE_SIZE) break;
    if (page >= 50) {
      throw new ReleaseError("GitHub production deployment ledger exceeded its safe page bound.");
    }
  }

  deployments.sort((left, right) => right.id - left.id);
  return deployments;
}

export async function productionProvenanceBaseline(
  environment = process.env,
  request = globalThis.fetch,
  wait = (delayMs) => new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs))
) {
  const { releaseSha, repository, token } = validateGitHubReleaseContext(environment, request);
  const overrideSha = environment.RELEASE_PROVENANCE_OVERRIDE_SHA?.trim();
  if (overrideSha) {
    if (environment.GITHUB_EVENT_NAME !== "workflow_dispatch") {
      throw new ReleaseError(
        "RELEASE_PROVENANCE_OVERRIDE_SHA is permitted only for a manual production release."
      );
    }
    if (!SHA_PATTERN.test(overrideSha)) {
      throw new ReleaseError(
        "RELEASE_PROVENANCE_OVERRIDE_SHA must be a full lowercase Git commit SHA."
      );
    }
    return overrideSha;
  }

  const deployments = await productionDeployments({ repository, request, token, wait });
  for (const deployment of deployments) {
    if (deployment.sha === releaseSha) continue;
    const latestStatus = await latestDeploymentStatus({
      deployment,
      repository,
      request,
      token,
      wait
    });
    if (latestStatus?.state === "success") return deployment.sha;
  }

  const bootstrapSha = required(environment, "RELEASE_PROVENANCE_BOOTSTRAP_SHA");
  if (!SHA_PATTERN.test(bootstrapSha)) {
    throw new ReleaseError(
      "RELEASE_PROVENANCE_BOOTSTRAP_SHA must be a full lowercase Git commit SHA."
    );
  }
  return bootstrapSha;
}

export async function productionReleaseNeedsWork(
  environment = process.env,
  request = globalThis.fetch,
  wait = (delayMs) => new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs))
) {
  const { releaseSha, repository, token } = validateGitHubReleaseContext(environment, request);
  const deployments = await productionDeployments({ repository, request, token, wait });
  let needsWork = true;

  for (const deployment of deployments) {
    const latestStatus = await latestDeploymentStatus({
      deployment,
      repository,
      request,
      token,
      wait
    });
    if (
      latestStatus === null ||
      latestStatus.state === "in_progress" ||
      latestStatus.state === "pending" ||
      latestStatus.state === "queued"
    ) {
      break;
    }
    if (latestStatus.state === "success") {
      needsWork = deployment.sha !== releaseSha;
      break;
    }
  }

  if (environment.GITHUB_OUTPUT) {
    await appendFile(environment.GITHUB_OUTPUT, `needs_work=${needsWork}\n`);
  }
  return needsWork;
}

function matchingDeploymentPayload(deployment, expectedPayload) {
  const payload = productionDeploymentPayload(deployment?.payload);
  return (
    validProductionDeployment(deployment) &&
    payload.appHost === expectedPayload.appHost &&
    payload.appProjectId === expectedPayload.appProjectId &&
    payload.previousAppDeploymentId === expectedPayload.previousAppDeploymentId &&
    payload.previousWebDeploymentId === expectedPayload.previousWebDeploymentId &&
    payload.releaseSha === expectedPayload.releaseSha &&
    payload.stagedAppDeploymentId === expectedPayload.stagedAppDeploymentId &&
    payload.stagedWebDeploymentId === expectedPayload.stagedWebDeploymentId &&
    payload.webHost === expectedPayload.webHost &&
    payload.webProjectId === expectedPayload.webProjectId &&
    payload.workflowRunId === expectedPayload.workflowRunId &&
    payload.workflowRunAttempt === expectedPayload.workflowRunAttempt
  );
}

async function reconcileMutation({ description, lookup, wait }) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const result = await lookup();
    if (result) return result;
    if (attempt < 3) await wait(attempt * 5_000);
  }
  console.warn(`${description} could not be reconciled from GitHub's current state.`);
  return null;
}

async function createProductionDeployment({ body, repository, request, token, wait }) {
  const url = `https://api.github.com/repos/${repository}/deployments`;

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const result = await githubMutationAttempt({
      body,
      description: "GitHub production deployment creation",
      request,
      token,
      url
    });
    if (!result.ambiguous) {
      if (!matchingDeploymentPayload(result.value, body.payload) || result.value.sha !== body.ref) {
        throw new ReleaseError(
          "GitHub production deployment creation returned an unexpected record."
        );
      }
      return result.value;
    }
    if (result.retryDelayMs > 0) await wait(result.retryDelayMs);

    const reconciled = await reconcileMutation({
      description: "GitHub production deployment creation",
      lookup: async () =>
        (
          await productionDeployments({
            repository,
            request,
            sha: body.ref,
            token,
            wait
          })
        ).find((deployment) => matchingDeploymentPayload(deployment, body.payload)),
      wait
    });
    if (reconciled) return reconciled;
    if (attempt === 2) throw result.error;
  }
}

async function createProductionDeploymentStatus({
  body,
  deployment,
  repository,
  request,
  token,
  wait
}) {
  const url = `https://api.github.com/repos/${repository}/deployments/${deployment.id}/statuses`;
  const currentStatus = await latestDeploymentStatus({
    deployment,
    repository,
    request,
    token,
    wait
  });
  if (currentStatus?.state === body.state) return currentStatus;
  if (currentStatus?.state === "success") {
    throw new ReleaseError(
      `GitHub deployment ${deployment.id} is already successful and cannot be downgraded.`
    );
  }

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const result = await githubMutationAttempt({
      body,
      description: `GitHub deployment ${deployment.id} ${body.state} status`,
      request,
      token,
      url
    });
    if (!result.ambiguous) {
      if (
        !Number.isSafeInteger(result.value?.id) ||
        result.value.state !== body.state ||
        result.value.environment !== PRODUCTION_DEPLOYMENT_ENVIRONMENT
      ) {
        throw new ReleaseError(
          `GitHub deployment ${deployment.id} success status returned an unexpected record.`
        );
      }
    }
    if (result.ambiguous && result.retryDelayMs > 0) await wait(result.retryDelayMs);

    const reconciled = await reconcileMutation({
      description: `GitHub deployment ${deployment.id} ${body.state} status`,
      lookup: async () => {
        const status = await latestDeploymentStatus({
          deployment,
          repository,
          request,
          token,
          wait
        });
        return status?.state === body.state ? status : null;
      },
      wait
    });
    if (reconciled) return reconciled;
    if (!result.ambiguous || attempt === 2) {
      throw result.ambiguous
        ? result.error
        : new ReleaseError(
            `GitHub deployment ${deployment.id} ${body.state} status was not persisted.`
          );
    }
  }
}

function productionRecoveryPayload(
  { previousApp, previousWeb, stagedApp, stagedWeb },
  environment
) {
  const releaseSha = required(environment, "RELEASE_SHA");
  const workflowRunId = required(environment, "GITHUB_RUN_ID");
  const workflowRunAttempt = required(environment, "GITHUB_RUN_ATTEMPT");
  const identifiers = [previousApp?.id, previousWeb?.id, stagedApp?.id, stagedWeb?.id];
  if (
    !SHA_PATTERN.test(releaseSha) ||
    !/^\d+$/.test(workflowRunId) ||
    !/^\d+$/.test(workflowRunAttempt) ||
    identifiers.some((identifier) => !VERCEL_DEPLOYMENT_ID_PATTERN.test(identifier))
  ) {
    throw new ReleaseError("GitHub run and Vercel deployment IDs must be valid.");
  }

  return {
    appHost: normalizedUrl(required(environment, "UREDAN_APP_PRODUCTION_HOST")),
    appProjectId: required(environment, "VERCEL_APP_PROJECT_ID"),
    controller: PRODUCTION_DEPLOYMENT_CONTROLLER,
    previousAppDeploymentId: previousApp.id,
    previousWebDeploymentId: previousWeb.id,
    releaseSha,
    schemaVersion: 1,
    stagedAppDeploymentId: stagedApp.id,
    stagedWebDeploymentId: stagedWeb.id,
    webHost: normalizedUrl(required(environment, "UREDAN_WEB_PRODUCTION_HOST")),
    webProjectId: required(environment, "VERCEL_WEB_PROJECT_ID"),
    workflowRunAttempt,
    workflowRunId
  };
}

function productionStatusBody({ description, environment, repository, state }) {
  const workflowRunId = required(environment, "GITHUB_RUN_ID");
  return {
    auto_inactive: false,
    description,
    environment: PRODUCTION_DEPLOYMENT_ENVIRONMENT,
    environment_url: normalizedUrl(required(environment, "UREDAN_APP_PRODUCTION_HOST")),
    log_url: `https://github.com/${repository}/actions/runs/${workflowRunId}`,
    state
  };
}

export async function ensurePendingProductionDeployment(
  targets,
  environment = process.env,
  request = globalThis.fetch,
  wait = (delayMs) => new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs))
) {
  const { releaseSha, repository, token } = validateGitHubReleaseContext(environment, request);
  const payload = productionRecoveryPayload(targets, environment);
  const existingDeployments = await productionDeployments({
    repository,
    request,
    sha: releaseSha,
    token,
    wait
  });
  let deployment;
  for (const candidate of existingDeployments.filter((value) =>
    matchingDeploymentPayload(value, payload)
  )) {
    const latestStatus = await latestDeploymentStatus({
      deployment: candidate,
      repository,
      request,
      token,
      wait
    });
    if (latestStatus === null || latestStatus.state === "in_progress") {
      deployment = candidate;
      break;
    }
  }

  deployment ??= await createProductionDeployment({
    body: {
      auto_merge: false,
      description: `Uredan production release ${releaseSha.slice(0, 12)}`,
      environment: PRODUCTION_DEPLOYMENT_ENVIRONMENT,
      payload,
      production_environment: true,
      ref: releaseSha,
      required_contexts: [],
      task: PRODUCTION_DEPLOYMENT_TASK,
      transient_environment: false
    },
    repository,
    request,
    token,
    wait
  });

  await createProductionDeploymentStatus({
    body: productionStatusBody({
      description: "Staged builds verified; canonical promotion is pending.",
      environment,
      repository,
      state: "in_progress"
    }),
    deployment,
    repository,
    request,
    token,
    wait
  });
  return deployment;
}

export async function recordSuccessfulProductionDeployment(
  deployment,
  environment = process.env,
  request = globalThis.fetch,
  wait = (delayMs) => new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs))
) {
  const { releaseSha, repository, token } = validateGitHubReleaseContext(environment, request);
  if (!Number.isSafeInteger(deployment?.id) || deployment.sha !== releaseSha) {
    throw new ReleaseError("The successful GitHub deployment record is invalid.");
  }
  await createProductionDeploymentStatus({
    body: productionStatusBody({
      description: "Canonical app and website verified.",
      environment,
      repository,
      state: "success"
    }),
    deployment,
    repository,
    request,
    token,
    wait
  });
  const persisted = (
    await productionDeployments({
      repository,
      request,
      sha: releaseSha,
      token,
      wait
    })
  ).find((candidate) => candidate.id === deployment.id);
  const persistedStatus = persisted
    ? await latestDeploymentStatus({
        deployment: persisted,
        repository,
        request,
        token,
        wait
      })
    : null;
  if (persistedStatus?.state !== "success") {
    throw new ReleaseError("GitHub production deployment success was not persisted.");
  }
  return { ...persisted, latestStatus: persistedStatus };
}

async function recordTerminalProductionDeployment(
  deployment,
  { description, state },
  environment,
  request,
  wait
) {
  const { repository, token } = validateGitHubReleaseContext(environment, request);
  return createProductionDeploymentStatus({
    body: productionStatusBody({
      description,
      environment,
      repository,
      state
    }),
    deployment,
    repository,
    request,
    token,
    wait
  });
}

async function successfulProductionDeploymentForTargets(
  { appDeploymentId, webDeploymentId },
  environment,
  request,
  wait
) {
  const { releaseSha, repository, token } = validateGitHubReleaseContext(environment, request);
  const deployments = await productionDeployments({
    repository,
    request,
    sha: releaseSha,
    token,
    wait
  });
  for (const deployment of deployments) {
    const payload = productionDeploymentPayload(deployment.payload);
    if (
      payload.stagedAppDeploymentId !== appDeploymentId ||
      payload.stagedWebDeploymentId !== webDeploymentId
    ) {
      continue;
    }
    const latestStatus = await latestDeploymentStatus({
      deployment,
      repository,
      request,
      token,
      wait
    });
    if (latestStatus?.state === "success") {
      return { ...deployment, latestStatus };
    }
  }
  return null;
}

export function assertDeploymentMetadata(
  metadata,
  { expectedProjectId, expectedRegions = PRODUCTION_FUNCTION_REGIONS, expectedSha, label }
) {
  const projectId = metadata.project?.id ?? metadata.projectId;
  if (metadata.readyState !== "READY") {
    throw new ReleaseError(`${label} deployment is ${metadata.readyState ?? "not ready"}.`);
  }
  if (metadata.target !== "production") {
    throw new ReleaseError(`${label} deployment was not built for Production.`);
  }
  if (projectId !== expectedProjectId) {
    throw new ReleaseError(`${label} deployment belongs to an unexpected Vercel project.`);
  }
  if (metadata.meta?.githubCommitSha !== expectedSha) {
    throw new ReleaseError(`${label} deployment does not match release ${expectedSha}.`);
  }
  const actualRegions = Array.isArray(metadata.regions) ? [...metadata.regions].sort() : [];
  const reviewedRegions = [...expectedRegions].sort();
  if (
    actualRegions.length !== reviewedRegions.length ||
    actualRegions.some((region, index) => region !== reviewedRegions[index])
  ) {
    throw new ReleaseError(
      `${label} deployment does not use the reviewed Vercel Function regions.`
    );
  }
}

export function matchingMergedPullRequest(pullRequests, { releaseSha, repository }) {
  if (!Array.isArray(pullRequests)) return null;

  const matches = pullRequests.filter(
    (pullRequest) =>
      typeof pullRequest?.merged_at === "string" &&
      pullRequest.merged_at.length > 0 &&
      pullRequest.merge_commit_sha === releaseSha &&
      pullRequest.base?.ref === "main" &&
      pullRequest.base?.repo?.full_name === repository &&
      SHA_PATTERN.test(pullRequest.base?.sha)
  );
  return matches.length === 1 ? matches[0] : null;
}

async function associatedPullRequests({ releaseSha, repository, request, token, wait }) {
  let pullRequests;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    let response;
    try {
      response = await request(
        `https://api.github.com/repos/${repository}/commits/${releaseSha}/pulls?per_page=100`,
        {
          headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${token}`,
            "User-Agent": "uredan-production-release",
            "X-GitHub-Api-Version": GITHUB_API_VERSION
          },
          signal: AbortSignal.timeout(API_TIMEOUT_MS)
        }
      );
    } catch {
      if (attempt === 3) {
        throw new ReleaseError("GitHub pull-request verification could not reach the API.");
      }
      await wait(attempt * 5_000);
      continue;
    }

    if (!response.ok) {
      const retryable =
        response.status === 408 || response.status === 429 || response.status >= 500;
      if (!retryable || attempt === 3) {
        throw new ReleaseError(
          `GitHub pull-request verification failed with HTTP ${response.status}.`
        );
      }
      await wait(attempt * 5_000);
      continue;
    }

    try {
      pullRequests = await response.json();
      break;
    } catch {
      if (attempt === 3) {
        throw new ReleaseError("GitHub returned invalid pull-request verification JSON.");
      }
      await wait(attempt * 5_000);
    }
  }

  return pullRequests;
}

async function mergedPullRequestAt({ releaseSha, repository, request, token, wait }) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const pullRequest = matchingMergedPullRequest(
      await associatedPullRequests({
        releaseSha,
        repository,
        request,
        token,
        wait
      }),
      { releaseSha, repository }
    );
    if (pullRequest) return pullRequest;
    if (attempt < 3) await wait(attempt * 5_000);
  }
  return null;
}

async function commitTreeSha({ commitSha, repository, request, token, wait }) {
  const commit = await githubJson({
    description: `GitHub commit ${commitSha} tree lookup`,
    request,
    token,
    url: `https://api.github.com/repos/${repository}/git/commits/${commitSha}`,
    wait
  });
  const treeSha = commit?.tree?.sha;
  if (!SHA_PATTERN.test(treeSha)) {
    throw new ReleaseError(`GitHub commit ${commitSha} returned an invalid tree SHA.`);
  }
  return treeSha;
}

async function mergeCommitParents({ commitSha, repository, request, token, wait }) {
  const commit = await githubJson({
    description: `GitHub merge commit ${commitSha} parent lookup`,
    request,
    token,
    url: `https://api.github.com/repos/${repository}/git/commits/${commitSha}`,
    wait
  });
  const parents = commit?.parents;
  if (
    !Array.isArray(parents) ||
    parents.length !== 2 ||
    parents.some((parent) => !SHA_PATTERN.test(parent?.sha))
  ) {
    throw new ReleaseError(`GitHub merge commit ${commitSha} returned invalid parent metadata.`);
  }
  return {
    baseSha: parents[0].sha,
    headSha: parents[1].sha
  };
}

async function successfulPullRequestCiRuns({
  headSha,
  pullRequestNumber,
  repository,
  request,
  token,
  wait
}) {
  const matchingRuns = [];
  for (let page = 1; page <= 5; page += 1) {
    const query = new URLSearchParams({
      event: "pull_request",
      head_sha: headSha,
      page: String(page),
      per_page: String(GITHUB_PAGE_SIZE),
      status: "success"
    });
    const response = await githubJson({
      description: `GitHub CI lookup for pull request #${pullRequestNumber}`,
      request,
      token,
      url: `https://api.github.com/repos/${repository}/actions/workflows/ci.yml/runs?${query}`,
      wait
    });
    if (!Array.isArray(response?.workflow_runs)) {
      throw new ReleaseError("GitHub CI lookup returned invalid data.");
    }

    // GitHub may omit pull_requests from valid workflow-run payloads. The
    // exact tested merge base and tree are bound to the run by the status that
    // the successful aggregate job records on this head SHA.
    matchingRuns.push(
      ...response.workflow_runs.filter(
        (workflowRun) =>
          Number.isSafeInteger(workflowRun?.id) &&
          workflowRun.status === "completed" &&
          workflowRun.conclusion === "success" &&
          workflowRun.event === "pull_request" &&
          workflowRun.head_sha === headSha &&
          workflowRun.repository?.full_name === repository
      )
    );
    if (response.workflow_runs.length < GITHUB_PAGE_SIZE) break;
  }
  return matchingRuns;
}

export async function verifySuccessfulPullRequestCi(
  pullRequest,
  environment = process.env,
  request = globalThis.fetch,
  wait = (delayMs) => new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs))
) {
  const { releaseSha, repository, token } = validateGitHubReleaseContext(environment, request);
  const headSha = pullRequest?.head?.sha;
  const pullRequestNumber = pullRequest?.number;
  if (!SHA_PATTERN.test(headSha) || !Number.isSafeInteger(pullRequestNumber)) {
    throw new ReleaseError("The merged pull request has invalid head metadata.");
  }

  const [releaseTreeSha, releaseParents, workflowRuns, statuses] = await Promise.all([
    commitTreeSha({ commitSha: releaseSha, repository, request, token, wait }),
    mergeCommitParents({ commitSha: releaseSha, repository, request, token, wait }),
    successfulPullRequestCiRuns({
      headSha,
      pullRequestNumber,
      repository,
      request,
      token,
      wait
    }),
    commitStatuses({ commitSha: headSha, repository, request, token, wait })
  ]);
  if (workflowRuns.length === 0) {
    throw new ReleaseError(
      `pull request #${pullRequestNumber} head ${headSha} has no successful exact-head CI run.`
    );
  }
  if (releaseParents.headSha !== headSha) {
    throw new ReleaseError(
      `release ${releaseSha} does not contain pull request #${pullRequestNumber} head ${headSha}.`
    );
  }

  for (const workflowRun of workflowRuns) {
    const status = matchingCiMergeProvenanceStatus(statuses, {
      repository,
      workflowRunId: workflowRun.id
    });
    const provenance = parseCiMergeProvenanceDescription(status?.description);
    if (provenance?.baseSha === releaseParents.baseSha && provenance.treeSha === releaseTreeSha) {
      console.log(
        `Pull request #${pullRequestNumber} run ${workflowRun.id} tested release tree ${releaseTreeSha} on ${releaseParents.baseSha}.`
      );
      return workflowRun;
    }
  }

  throw new ReleaseError(
    `release ${releaseSha} does not match a successful CI-tested merge of pull request #${pullRequestNumber} head ${headSha}.`
  );
}

export async function verifyMergedPullRequest(
  environment = process.env,
  request = globalThis.fetch,
  wait = (delayMs) => new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs))
) {
  const { releaseSha, repository, token } = validateGitHubReleaseContext(environment, request);
  const trustedBaseSha = await productionProvenanceBaseline(environment, request, wait);

  if (!SHA_PATTERN.test(trustedBaseSha)) {
    throw new ReleaseError("The production provenance baseline is not a valid commit SHA.");
  }

  let cursor = releaseSha;
  let releasePullRequest = null;
  const seen = new Set();

  for (let depth = 0; cursor !== trustedBaseSha; depth += 1) {
    if (depth >= 250 || seen.has(cursor)) {
      throw new ReleaseError("GitHub pull-request provenance did not reach its trusted baseline.");
    }
    seen.add(cursor);

    const pullRequest = await mergedPullRequestAt({
      releaseSha: cursor,
      repository,
      request,
      token,
      wait
    });
    if (!pullRequest) {
      throw new ReleaseError(
        `release history at ${cursor} must have one unambiguous merged pull request into main.`
      );
    }
    const parents = await mergeCommitParents({
      commitSha: cursor,
      repository,
      request,
      token,
      wait
    });
    if (pullRequest.head?.sha !== parents.headSha) {
      throw new ReleaseError(
        `release history at ${cursor} does not match pull request #${pullRequest.number} head metadata.`
      );
    }
    releasePullRequest ??= pullRequest;
    cursor = parents.baseSha;
  }

  if (!releasePullRequest) {
    throw new ReleaseError("the trusted provenance baseline is not a new production release.");
  }
  if (environment.GITHUB_OUTPUT) {
    await appendFile(environment.GITHUB_OUTPUT, `base_sha=${trustedBaseSha}\n`);
  }

  console.log(
    `Release ${releaseSha} has an unbroken ${seen.size}-pull-request history to the trusted baseline.`
  );
  return releasePullRequest;
}

export async function verifyReleaseCandidate(
  environment = process.env,
  request = globalThis.fetch,
  wait = (delayMs) => new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs))
) {
  const pullRequest = await verifyMergedPullRequest(environment, request, wait);
  const workflowRun = await verifySuccessfulPullRequestCi(pullRequest, environment, request, wait);
  return { pullRequest, workflowRun };
}

function execute(
  command,
  args,
  { capture = false, environment = process.env, label, timeoutMs = API_TIMEOUT_MS } = {}
) {
  const result = spawnSync(command, args, {
    cwd: repositoryRoot,
    encoding: "utf8",
    env: environment,
    killSignal: "SIGTERM",
    maxBuffer: 12 * 1024 * 1024,
    stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
    timeout: timeoutMs
  });

  if (result.error?.code === "ETIMEDOUT") {
    throw new ReleaseError(`${label ?? command} timed out after ${timeoutMs}ms.`);
  }
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new ReleaseError(`${label ?? command} failed with exit code ${result.status ?? 1}.`);
  }
  return capture ? (result.stdout ?? "") : "";
}

async function retry(label, operation, attempts = 3) {
  let lastError;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt === attempts) break;
      const delayMs = attempt * 5_000;
      console.warn(`${label} attempt ${attempt} failed; retrying in ${delayMs}ms.`);
      await new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs));
    }
  }

  throw lastError;
}

export class VercelProject {
  constructor({
    baseEnvironment = process.env,
    canonicalHost,
    label,
    organizationId,
    projectId,
    rootDirectory,
    scope,
    token
  }) {
    this.canonicalHost = canonicalHost;
    this.label = label;
    this.projectId = projectId;
    this.rootDirectory = rootDirectory;
    this.scope = scope;
    this.environment = releaseChildEnvironment(baseEnvironment, {
      VERCEL_ORG_ID: organizationId,
      VERCEL_PROJECT_ID: projectId,
      VERCEL_SCOPE: scope,
      VERCEL_TOKEN: token
    });
  }

  run(args, options = {}) {
    return execute("vercel", args, {
      ...options,
      environment: this.environment,
      label: `${this.label} Vercel command`
    });
  }

  async inspect(reference) {
    const output = this.run(
      [
        "inspect",
        normalizedUrl(reference),
        "--wait",
        "--timeout=2m",
        "--format=json",
        "--scope",
        this.scope
      ],
      { capture: true, timeoutMs: INSPECT_TIMEOUT_MS }
    );
    return parseJson(output, `inspecting ${this.label}`);
  }

  async metadata(deploymentId) {
    const output = this.run(
      [
        "api",
        `/v13/deployments/${deploymentId}?withGitRepoInfo=true`,
        "--raw",
        "--scope",
        this.scope
      ],
      { capture: true, timeoutMs: API_TIMEOUT_MS }
    );
    return parseJson(output, `reading ${this.label} metadata`);
  }

  async projectState() {
    const output = this.run(
      ["api", `/v9/projects/${this.projectId}?rollbackInfo=true`, "--raw", "--scope", this.scope],
      { capture: true, timeoutMs: API_TIMEOUT_MS }
    );
    const state = parseJson(output, `reading ${this.label} promotion state`);
    const rollingReleaseConfiguration = this.assertRollingReleaseDisabled(
      await this.rollingReleaseConfiguration()
    );
    return {
      ...state,
      rollingRelease: state?.rollingRelease ?? rollingReleaseConfiguration.rollingRelease
    };
  }

  async rollingReleaseConfiguration() {
    const output = this.run(
      [
        "api",
        `/v1/projects/${this.projectId}/rolling-release/config`,
        "--raw",
        "--scope",
        this.scope
      ],
      { capture: true, timeoutMs: API_TIMEOUT_MS }
    );
    return parseJson(output, `reading ${this.label} rolling release configuration`);
  }

  assertRollingReleaseDisabled(configuration) {
    if (
      !Object.hasOwn(configuration ?? {}, "rollingRelease") ||
      configuration.rollingRelease !== null
    ) {
      throw new ReleaseError(
        `${this.label} Vercel project configuration no longer matches the reviewed release contract (mismatched: rolling release).`
      );
    }
    return configuration;
  }

  assertProjectConfiguration(state, { allowActiveTransition = false } = {}) {
    const mismatches = [];
    if (state?.id !== this.projectId) mismatches.push("project ID");
    if (state?.rootDirectory !== this.rootDirectory) mismatches.push("root directory");
    if (state?.autoAssignCustomDomains !== false) mismatches.push("automatic domain assignment");
    if (state?.enableAffectedProjectsDeployments !== false) {
      mismatches.push("affected-project deployment skipping");
    }
    if (!Object.hasOwn(state ?? {}, "rollingRelease") || state.rollingRelease !== null) {
      mismatches.push("rolling release");
    }

    const productionDeploymentId = state?.targets?.production?.id;
    if (!VERCEL_DEPLOYMENT_ID_PATTERN.test(productionDeploymentId)) {
      mismatches.push("production target");
    }

    if (mismatches.length > 0) {
      throw new ReleaseError(
        `${this.label} Vercel project configuration no longer matches the reviewed release contract (mismatched: ${mismatches.join(", ")}).`
      );
    }

    const status = state.lastAliasRequest?.jobStatus;
    const active = status === "pending" || status === "in-progress";
    if (active && !allowActiveTransition) {
      throw new ReleaseError(`${this.label} already has an active Vercel alias transition.`);
    }
    return state;
  }

  async stableProjectState() {
    const deadline = Date.now() + TRANSITION_TIMEOUT_MS;

    while (Date.now() <= deadline) {
      const state = this.assertProjectConfiguration(
        await retry(`${this.label} stable project state`, () => this.projectState()),
        { allowActiveTransition: true }
      );
      const status = state.lastAliasRequest?.jobStatus;
      if (status !== "pending" && status !== "in-progress") return state;
      await new Promise((resolveDelay) => setTimeout(resolveDelay, TRANSITION_POLL_MS));
    }

    throw new ReleaseError(`${this.label} Vercel alias transition did not become idle in time.`);
  }

  async current() {
    const state = await this.stableProjectState();
    const deployment = await retry(`${this.label} current deployment`, () =>
      this.inspect(this.canonicalHost)
    );
    validVercelDeploymentId(deployment.id, `${this.label} current deployment ID`);
    const metadata = await retry(`${this.label} current metadata`, () =>
      this.metadata(deployment.id)
    );
    const projectId = metadata.project?.id ?? metadata.projectId;
    if (
      projectId !== this.projectId ||
      metadata.readyState !== "READY" ||
      metadata.target !== "production" ||
      state.targets.production.id !== deployment.id
    ) {
      throw new ReleaseError(
        `${this.label} current deployment is not a restorable Production build.`
      );
    }
    const gitSha = metadata.meta?.githubCommitSha;
    return {
      ...deployment,
      gitSha: SHA_PATTERN.test(gitSha) ? gitSha : null
    };
  }

  async assertRestorableDeployment(deploymentId, expectedSha) {
    validVercelDeploymentId(deploymentId, `${this.label} recovery deployment ID`);
    const metadata = await retry(`${this.label} recovery metadata`, () =>
      this.metadata(deploymentId)
    );
    const projectId = metadata.project?.id ?? metadata.projectId;
    if (
      projectId !== this.projectId ||
      metadata.readyState !== "READY" ||
      metadata.target !== "production" ||
      (expectedSha && metadata.meta?.githubCommitSha !== expectedSha)
    ) {
      throw new ReleaseError(
        `${this.label} recovery deployment is not a verified restorable Production build.`
      );
    }
  }

  async stagedDeployment(releaseSha) {
    const query = new URLSearchParams({
      limit: "20",
      "meta-githubCommitSha": releaseSha,
      projectId: this.projectId,
      target: "production"
    });
    const output = this.run(["api", `/v6/deployments?${query}`, "--raw", "--scope", this.scope], {
      capture: true,
      timeoutMs: API_TIMEOUT_MS
    });
    const payload = parseJson(output, `finding the staged ${this.label} deployment`);
    if (!Array.isArray(payload?.deployments)) {
      throw new ReleaseError(`${this.label} staged deployment lookup returned invalid data.`);
    }
    const deployment = payload.deployments.find(
      (candidate) =>
        candidate?.meta?.githubCommitSha === releaseSha &&
        candidate.projectId === this.projectId &&
        candidate.source === "git" &&
        candidate.target === "production"
    );
    if (!deployment) {
      throw new ReleaseError(
        `${this.label} has no exact-SHA staged Git Production deployment for ${releaseSha}.`
      );
    }
    validVercelDeploymentId(deployment.uid, `${this.label} staged deployment ID`);
    if (deployment.readyState !== "READY") {
      throw new ReleaseError(
        `${this.label} staged deployment is ${deployment.readyState ?? "not ready"}.`
      );
    }
    const metadata = await retry(`${this.label} metadata`, () => this.metadata(deployment.uid));

    assertDeploymentMetadata(metadata, {
      expectedProjectId: this.projectId,
      expectedSha: releaseSha,
      label: this.label
    });

    return {
      id: deployment.uid,
      url: normalizedUrl(deployment.url)
    };
  }

  async requestStatus(path, deployment) {
    // `vercel curl` forwards unrecognized arguments to system curl. A complete
    // deployment URL lets Vercel resolve the owning team for its bypass token
    // without leaking a global `--scope` flag to curl.
    const deploymentUrl = new URL(path, `${normalizedUrl(deployment)}/`).href;
    const output = this.run(
      [
        "curl",
        deploymentUrl,
        "--",
        "--silent",
        "--show-error",
        "--output",
        "/dev/null",
        "--write-out",
        "%{http_code}",
        "--connect-timeout",
        "15",
        "--max-time",
        "45",
        "--retry",
        "2"
      ],
      { capture: true, timeoutMs: API_TIMEOUT_MS }
    );
    const status = Number(output.trim().match(/(\d{3})$/)?.[1]);
    if (!Number.isInteger(status)) {
      throw new ReleaseError(`${this.label} smoke test returned no HTTP status.`);
    }
    return status;
  }

  async expectStatus(path, deployment, expectedStatus) {
    const status = await retry(`${this.label} ${path} smoke test`, () =>
      this.requestStatus(path, deployment)
    );
    if (status !== expectedStatus) {
      throw new ReleaseError(
        `${this.label} ${path} returned HTTP ${status}; expected ${expectedStatus}.`
      );
    }
  }

  // Every smoke check reads a health or boundary surface. None of them signs
  // in, writes a task, or creates any other production customer data.
  async smoke(deployment) {
    if (this.label === "Uredan app") {
      await this.expectStatus("/api/health", deployment, 200);
      await this.expectStatus("/api/health/live", deployment, 200);
      await this.expectStatus("/api/tasks?startDate=2000-01-01&days=1", deployment, 401);
      // Discovery and initialization require the exact public origin. Keep this inside
      // coordinated promotion so a failure restores both aliases before recording success.
      if (normalizedUrl(deployment) === normalizedUrl(this.canonicalHost)) {
        const { verifyMcpRelease } = await import("./audit-mcp-public-readiness.mjs");
        const status = await retry("Public MCP readiness", () =>
          verifyMcpRelease({ appOrigin: normalizedUrl(this.canonicalHost) })
        );
        console.log(`Public MCP release check passed (${status}).`);
      }
      return;
    }
    await this.expectStatus("/", deployment, 200);
  }

  async smokeRestored(deployment) {
    if (this.label === "Uredan app") {
      await this.expectStatus("/sign-in", deployment, 200);
      await this.expectStatus("/api/health/live", deployment, 200);
      await this.expectStatus("/api/tasks?startDate=2000-01-01&days=1", deployment, 401);
      return;
    }
    await this.expectStatus("/", deployment, 200);
  }

  async waitForTransition(deploymentId, type, requestedAfter) {
    validVercelDeploymentId(deploymentId, `${this.label} transition deployment ID`);
    const deadline = Date.now() + TRANSITION_TIMEOUT_MS;
    let observedRequestedTransition = false;

    while (Date.now() <= deadline) {
      const state = this.assertProjectConfiguration(
        await retry(`${this.label} ${type} state`, () => this.projectState()),
        { allowActiveTransition: true }
      );
      const currentDeploymentId = state.targets?.production?.id;
      const request = state.lastAliasRequest;
      const matches = request?.toDeploymentId === deploymentId && request.type === type;

      if (matches) {
        observedRequestedTransition = true;
        if (request.jobStatus === "failed") {
          throw new ReleaseError(`${this.label} ${type} ${request.jobStatus}.`);
        }
        if (
          request.jobStatus !== "pending" &&
          request.jobStatus !== "in-progress" &&
          request.jobStatus !== "succeeded" &&
          request.jobStatus !== "skipped"
        ) {
          throw new ReleaseError(
            `${this.label} ${type} returned unknown state ${request.jobStatus ?? "missing"}.`
          );
        }
        if (request.jobStatus === "succeeded" || request.jobStatus === "skipped") {
          if (currentDeploymentId !== deploymentId) {
            throw new ReleaseError(
              `${this.label} ${type} ${request.jobStatus} without assigning the expected deployment.`
            );
          }
          await this.assertCanonical(deploymentId);
          return;
        }
      } else {
        const requestIsNew =
          Number.isFinite(request?.requestedAt) && request.requestedAt >= requestedAfter;
        const requestIsActive =
          request?.jobStatus === "pending" || request?.jobStatus === "in-progress";
        if (observedRequestedTransition || requestIsNew || requestIsActive) {
          throw new ReleaseError(
            `${this.label} ${type} was replaced or interfered with by another alias transition.`
          );
        }
      }

      await new Promise((resolveDelay) => setTimeout(resolveDelay, TRANSITION_POLL_MS));
    }

    throw new ReleaseError(`${this.label} ${type} did not reach a terminal state in time.`);
  }

  async isStableAt(deploymentId) {
    validVercelDeploymentId(deploymentId, `${this.label} canonical deployment ID`);
    const state = await this.stableProjectState();
    if (state.targets?.production?.id !== deploymentId) return false;
    await this.assertCanonical(deploymentId);
    return true;
  }

  async promote(deployment) {
    if (await this.isStableAt(deployment.id)) return;

    const requestedAfter = Date.now();
    let requestError;
    try {
      this.run(["promote", deployment.id, "--yes", "--timeout=0s", "--scope", this.scope]);
    } catch (error) {
      requestError = error;
    }

    try {
      await this.waitForTransition(deployment.id, "promote", requestedAfter);
    } catch (stateError) {
      if (requestError) {
        throw new AggregateError(
          [requestError, stateError],
          `${this.label} promotion request and reconciliation failed.`
        );
      }
      throw stateError;
    }
  }

  async rollback(deployment) {
    if (await this.isStableAt(deployment.id)) return;

    const requestedAfter = Date.now();
    let requestError;
    try {
      this.run(["rollback", deployment.id, "--yes", "--timeout=0s", "--scope", this.scope]);
    } catch (error) {
      requestError = error;
    }

    try {
      await this.waitForTransition(deployment.id, "rollback", requestedAfter);
    } catch (stateError) {
      if (requestError) {
        throw new AggregateError(
          [requestError, stateError],
          `${this.label} rollback request and reconciliation failed.`
        );
      }
      throw stateError;
    }
  }

  async assertCanonical(deploymentId) {
    validVercelDeploymentId(deploymentId, `${this.label} canonical deployment ID`);
    const current = await retry(`${this.label} canonical verification`, () => this.current());
    if (current.id !== deploymentId) {
      throw new ReleaseError(`${this.label} canonical domain points to another deployment.`);
    }
  }
}

async function restorePreviousRelease({
  app,
  appPromotionAttempted,
  previousApp,
  previousWeb,
  web,
  webPromotionAttempted
}) {
  const results = await Promise.allSettled([
    appPromotionAttempted ? app.rollback(previousApp) : app.assertCanonical(previousApp.id),
    webPromotionAttempted ? web.rollback(previousWeb) : web.assertCanonical(previousWeb.id)
  ]);
  const failures = results
    .filter((result) => result.status === "rejected")
    .map((result) => result.reason);

  if (failures.length > 0) {
    throw new AggregateError(failures, "Automatic production restoration failed.");
  }

  await assertPreviousReleaseHealthy({ app, previousApp, previousWeb, web });
}

async function assertPreviousReleaseHealthy({ app, previousApp, previousWeb, web }) {
  await Promise.all([app.assertCanonical(previousApp.id), web.assertCanonical(previousWeb.id)]);
  await Promise.all([app.smokeRestored(app.canonicalHost), web.smokeRestored(web.canonicalHost)]);
}

export async function promoteCoordinated({
  app,
  assertFresh = async () => {},
  previousApp,
  previousWeb,
  stagedApp,
  stagedWeb,
  web
}) {
  let appPromotionAttempted = false;
  let webPromotionAttempted = false;

  try {
    await assertFresh();
    await Promise.all([app.assertCanonical(previousApp.id), web.assertCanonical(previousWeb.id)]);
    appPromotionAttempted = true;
    await app.promote(stagedApp);
    await app.assertCanonical(stagedApp.id);
    await assertFresh();
    webPromotionAttempted = true;
    await web.promote(stagedWeb);
    await web.assertCanonical(stagedWeb.id);
    await assertFresh();
    await Promise.all([app.smoke(app.canonicalHost), web.smoke(web.canonicalHost)]);
    await assertFresh();
  } catch (releaseError) {
    console.error("Promotion failed; restoring both previously promoted deployments.");
    try {
      await restorePreviousRelease({
        app,
        appPromotionAttempted,
        previousApp,
        previousWeb,
        web,
        webPromotionAttempted
      });
    } catch (restoreError) {
      throw new AggregateError(
        [releaseError, restoreError],
        "Production promotion and automatic restoration both failed."
      );
    }
    throw releaseError;
  }
}

function gitOutput(args) {
  return execute("git", args, {
    capture: true,
    label: `git ${args[0]}`
  }).trim();
}

function assertExactCheckout(releaseSha) {
  const head = gitOutput(["rev-parse", "HEAD"]);
  if (head !== releaseSha) {
    throw new ReleaseError(`checked-out commit ${head} does not match ${releaseSha}.`);
  }
  if (gitOutput(["status", "--porcelain"]) !== "") {
    throw new ReleaseError("production releases require a clean exact-SHA checkout.");
  }
}

function latestMainSha() {
  const output = gitOutput(["ls-remote", "origin", "refs/heads/main"]);
  const sha = output.split(/\s+/)[0];
  if (!SHA_PATTERN.test(sha)) {
    throw new ReleaseError("could not resolve the latest origin/main commit.");
  }
  return sha;
}

export function assertPromotionDeadline(environment = process.env, now = Date.now()) {
  const value = required(environment, "RELEASE_PROMOTION_DEADLINE_MS");
  const deadline = Number(value);
  if (!Number.isSafeInteger(deadline) || deadline <= now) {
    throw new ReleaseError(
      "the release no longer has enough reserved time for promotion and automatic restoration."
    );
  }
}

function releaseConfiguration(environment = process.env) {
  const organizationId = required(environment, "VERCEL_ORG_ID");
  const scope = required(environment, "VERCEL_SCOPE");
  const token = required(environment, "VERCEL_TOKEN");
  const appProjectId = required(environment, "VERCEL_APP_PROJECT_ID");
  const webProjectId = required(environment, "VERCEL_WEB_PROJECT_ID");
  const appHost = required(environment, "UREDAN_APP_PRODUCTION_HOST");
  const webHost = required(environment, "UREDAN_WEB_PRODUCTION_HOST");
  if (
    !/^team_[A-Za-z0-9]+$/.test(organizationId) ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(scope) ||
    !VERCEL_PROJECT_ID_PATTERN.test(appProjectId) ||
    !VERCEL_PROJECT_ID_PATTERN.test(webProjectId) ||
    !PRODUCTION_URL_PATTERN.test(normalizedUrl(appHost)) ||
    !PRODUCTION_URL_PATTERN.test(normalizedUrl(webHost))
  ) {
    throw new ReleaseError("Vercel production project configuration is invalid.");
  }

  return {
    app: new VercelProject({
      baseEnvironment: environment,
      canonicalHost: appHost,
      label: "Uredan app",
      organizationId,
      projectId: appProjectId,
      rootDirectory: "apps/app",
      scope,
      token
    }),
    releaseSha: required(environment, "RELEASE_SHA"),
    web: new VercelProject({
      baseEnvironment: environment,
      canonicalHost: webHost,
      label: "Uredan website",
      organizationId,
      projectId: webProjectId,
      rootDirectory: "apps/web",
      scope,
      token
    })
  };
}

export async function preflightProductionRelease(
  environment = process.env,
  request = globalThis.fetch,
  wait = (delayMs) => new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs)),
  { assertCheckout = assertExactCheckout, configuration = releaseConfiguration(environment) } = {}
) {
  const { app, releaseSha, web } = configuration;
  if (!SHA_PATTERN.test(releaseSha)) {
    throw new ReleaseError("RELEASE_SHA must be a full lowercase Git commit SHA.");
  }

  assertCheckout(releaseSha);
  const [currentApp, currentWeb] = await Promise.all([app.current(), web.current()]);
  let alreadyReleased = false;
  if (currentApp.gitSha === releaseSha && currentWeb.gitSha === releaseSha) {
    await Promise.all([
      app.assertCanonical(currentApp.id),
      web.assertCanonical(currentWeb.id),
      app.smoke(app.canonicalHost),
      web.smoke(web.canonicalHost)
    ]);
    alreadyReleased = Boolean(
      await successfulProductionDeploymentForTargets(
        {
          appDeploymentId: currentApp.id,
          webDeploymentId: currentWeb.id
        },
        environment,
        request,
        wait
      )
    );
  }
  if (environment.GITHUB_OUTPUT) {
    await appendFile(environment.GITHUB_OUTPUT, `already_released=${alreadyReleased}\n`);
  }
  console.log("Production release credentials and current rollback targets are valid.");
  return alreadyReleased;
}

function recoveryPayloadMatchesConfiguration(payload, app, web) {
  return (
    payload.appHost === normalizedUrl(app.canonicalHost) &&
    payload.appProjectId === app.projectId &&
    payload.webHost === normalizedUrl(web.canonicalHost) &&
    payload.webProjectId === web.projectId
  );
}

function deploymentPairMatches(appDeployment, webDeployment, appId, webId) {
  return appDeployment.id === appId && webDeployment.id === webId;
}

export async function reconcileInterruptedProductionRelease(
  environment = process.env,
  request = globalThis.fetch,
  wait = (delayMs) => new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs)),
  { configuration = releaseConfiguration(environment), currentMainSha = latestMainSha } = {}
) {
  const { app, releaseSha, web } = configuration;
  const { repository, token } = validateGitHubReleaseContext(environment, request);
  if (!SHA_PATTERN.test(releaseSha)) {
    throw new ReleaseError("RELEASE_SHA must be a full lowercase Git commit SHA.");
  }

  const deployments = await productionDeployments({ repository, request, token, wait });
  const pendingDeployments = [];
  for (const deployment of deployments) {
    const latestStatus = await latestDeploymentStatus({
      deployment,
      repository,
      request,
      token,
      wait
    });
    if (latestStatus?.state === "success") break;
    if (
      latestStatus === null ||
      latestStatus.state === "in_progress" ||
      latestStatus.state === "pending" ||
      latestStatus.state === "queued"
    ) {
      pendingDeployments.push({ ...deployment, latestStatus });
    }
  }

  for (const deployment of pendingDeployments) {
    const payload = productionDeploymentPayload(deployment.payload);
    if (!recoveryPayloadMatchesConfiguration(payload, app, web)) {
      throw new ReleaseError(
        `GitHub deployment ${deployment.id} recovery data does not match the configured production projects.`
      );
    }

    await Promise.all([
      app.assertRestorableDeployment(payload.previousAppDeploymentId),
      web.assertRestorableDeployment(payload.previousWebDeploymentId),
      app.assertRestorableDeployment(payload.stagedAppDeploymentId, deployment.sha),
      web.assertRestorableDeployment(payload.stagedWebDeploymentId, deployment.sha)
    ]);
    const [currentApp, currentWeb] = await Promise.all([app.current(), web.current()]);
    const bothStaged = deploymentPairMatches(
      currentApp,
      currentWeb,
      payload.stagedAppDeploymentId,
      payload.stagedWebDeploymentId
    );
    const bothPrevious = deploymentPairMatches(
      currentApp,
      currentWeb,
      payload.previousAppDeploymentId,
      payload.previousWebDeploymentId
    );
    const currentProductionSha = currentMainSha();

    if (
      bothStaged &&
      currentApp.gitSha === deployment.sha &&
      currentWeb.gitSha === deployment.sha &&
      currentProductionSha === deployment.sha
    ) {
      await Promise.all([app.smoke(app.canonicalHost), web.smoke(web.canonicalHost)]);
      if (currentMainSha() !== deployment.sha) {
        throw new ReleaseError(
          `release ${deployment.sha} was superseded during recovery verification.`
        );
      }
      await recordSuccessfulProductionDeployment(
        deployment,
        { ...environment, RELEASE_SHA: deployment.sha },
        request,
        wait
      );
      console.log(`Recovered and completed production release ${deployment.sha}.`);
      return;
    }

    if (bothPrevious) {
      await Promise.all([
        app.smokeRestored(app.canonicalHost),
        web.smokeRestored(web.canonicalHost)
      ]);
      await recordTerminalProductionDeployment(
        deployment,
        {
          description: "Interrupted release made no lasting alias changes.",
          state: "error"
        },
        environment,
        request,
        wait
      );
      continue;
    }

    const appIsExpected =
      currentApp.id === payload.previousAppDeploymentId ||
      currentApp.id === payload.stagedAppDeploymentId;
    const webIsExpected =
      currentWeb.id === payload.previousWebDeploymentId ||
      currentWeb.id === payload.stagedWebDeploymentId;
    if (!appIsExpected || !webIsExpected) {
      throw new ReleaseError(
        `GitHub deployment ${deployment.id} cannot safely reconcile unexpected canonical aliases.`
      );
    }

    await restorePreviousRelease({
      app,
      appPromotionAttempted: currentApp.id !== payload.previousAppDeploymentId,
      previousApp: { id: payload.previousAppDeploymentId },
      previousWeb: { id: payload.previousWebDeploymentId },
      web,
      webPromotionAttempted: currentWeb.id !== payload.previousWebDeploymentId
    });
    await recordTerminalProductionDeployment(
      deployment,
      {
        description: "Interrupted or superseded release was automatically restored.",
        state: "error"
      },
      environment,
      request,
      wait
    );
    console.log(`Restored production after interrupted release ${deployment.sha}.`);
  }
}

export async function stageProjects({ app, releaseSha, web }) {
  const stage = async (project) => {
    const deployment = await project.stagedDeployment(releaseSha);
    await project.smoke(deployment.url);
    return deployment;
  };
  const [stagedApp, stagedWeb] = await Promise.all([stage(app), stage(web)]);
  return { stagedApp, stagedWeb };
}

export async function releaseProduction(
  environment = process.env,
  request = globalThis.fetch,
  wait = (delayMs) => new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs))
) {
  const { app, releaseSha, web } = releaseConfiguration(environment);
  if (!SHA_PATTERN.test(releaseSha)) {
    throw new ReleaseError("RELEASE_SHA must be a full lowercase Git commit SHA.");
  }

  assertExactCheckout(releaseSha);
  const [previousApp, previousWeb] = await Promise.all([app.current(), web.current()]);

  const assertCurrentMain = () => {
    const latestSha = latestMainSha();
    if (latestSha !== releaseSha) {
      throw new ReleaseError(`release ${releaseSha} was superseded by ${latestSha}.`);
    }
  };
  const assertFresh = async () => {
    assertPromotionDeadline(environment);
    assertCurrentMain();
  };

  if (previousApp.gitSha === releaseSha && previousWeb.gitSha === releaseSha) {
    assertCurrentMain();
    await Promise.all([
      app.assertCanonical(previousApp.id),
      web.assertCanonical(previousWeb.id),
      app.smoke(app.canonicalHost),
      web.smoke(web.canonicalHost)
    ]);
    assertCurrentMain();
    let deployment = await successfulProductionDeploymentForTargets(
      {
        appDeploymentId: previousApp.id,
        webDeploymentId: previousWeb.id
      },
      environment,
      request,
      wait
    );
    deployment ??= await ensurePendingProductionDeployment(
      {
        previousApp,
        previousWeb,
        stagedApp: previousApp,
        stagedWeb: previousWeb
      },
      environment,
      request,
      wait
    );
    await recordSuccessfulProductionDeployment(deployment, environment, request, wait);
    console.log(`Production release ${releaseSha} is already canonical and healthy.`);
    return;
  }

  console.log(`Verifying both staged Vercel Git Production builds for ${releaseSha} in parallel.`);
  const { stagedApp, stagedWeb } = await stageProjects({ app, releaseSha, web });

  const currentMain = latestMainSha();
  if (currentMain !== releaseSha) {
    console.log(
      `Release ${releaseSha} was superseded by ${currentMain}; staged builds remain unpromoted.`
    );
    return;
  }

  const pendingDeployment = await ensurePendingProductionDeployment(
    { previousApp, previousWeb, stagedApp, stagedWeb },
    environment,
    request,
    wait
  );

  try {
    await promoteCoordinated({
      app,
      assertFresh,
      previousApp: {
        id: previousApp.id,
        url: normalizedUrl(previousApp.url)
      },
      previousWeb: {
        id: previousWeb.id,
        url: normalizedUrl(previousWeb.url)
      },
      stagedApp,
      stagedWeb,
      web
    });
  } catch (error) {
    try {
      await assertPreviousReleaseHealthy({
        app,
        previousApp,
        previousWeb,
        web
      });
      await recordTerminalProductionDeployment(
        pendingDeployment,
        {
          description: "Promotion failed and both previous aliases were restored.",
          state: "error"
        },
        environment,
        request,
        wait
      );
    } catch (statusError) {
      throw new AggregateError(
        [error, statusError],
        "Production release failed and its recovery ledger remains pending."
      );
    }
    throw error;
  }

  await recordSuccessfulProductionDeployment(pendingDeployment, environment, request, wait);
  console.log(`Production release ${releaseSha} is promoted and healthy.`);
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.includes("--record-pr-ci-merge")) {
      await recordPullRequestCiMergeProvenance();
    } else if (process.argv.includes("--verify-pr-ci")) {
      await verifyReleaseCandidate();
    } else if (process.argv.includes("--verify-pr")) {
      await verifyMergedPullRequest();
    } else if (process.argv.includes("--needs-work")) {
      await productionReleaseNeedsWork();
    } else if (process.argv.includes("--preflight")) {
      await preflightProductionRelease();
    } else if (process.argv.includes("--reconcile")) {
      await reconcileInterruptedProductionRelease();
    } else {
      await releaseProduction();
    }
  } catch (error) {
    if (error instanceof AggregateError) {
      console.error(error.message);
      for (const nested of error.errors) {
        console.error(nested instanceof Error ? nested.message : "Unknown nested release error.");
      }
    } else {
      console.error(error instanceof Error ? error.message : "Unknown release error.");
    }
    process.exitCode = 1;
  }
}
