import { appendFile, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

// Deliberately pinned to the synthetic preview project. Production is never a target.
export const PREVIEW_PROJECT = "frosty-sunset-76415945";
export const PREVIEW_PARENT = "br-mute-sea-auaj8t0t";
export const REPOSITORY = "uredan-app/uredan";
const NEON_ORIGIN = "https://console.neon.tech/api/v2";
const GITHUB_ORIGIN = "https://api.github.com";

export class CleanupError extends Error {}

function requireArray(value, description) {
  if (!Array.isArray(value)) throw new CleanupError(`Invalid ${description} inventory.`);
  return value;
}

function validateBranches(branches) {
  requireArray(branches, "Neon branch");
  const ids = new Set();
  for (const branch of branches) {
    if (
      !/^br-[a-z0-9-]+$/.test(branch?.id ?? "") ||
      typeof branch.name !== "string" ||
      typeof branch.default !== "boolean" ||
      typeof branch.protected !== "boolean" ||
      (branch.parent_id != null && typeof branch.parent_id !== "string") ||
      ids.has(branch.id)
    ) {
      throw new CleanupError("Invalid Neon branch inventory.");
    }
    ids.add(branch.id);
  }
  if (!branches.some((branch) => branch.id === PREVIEW_PARENT && branch.default)) {
    throw new CleanupError("The expected preview parent is not the default branch.");
  }
}

function validatePullRequests(pullRequests) {
  requireArray(pullRequests, "GitHub pull request");
  for (const pr of pullRequests) {
    if (
      !Number.isSafeInteger(pr?.number) ||
      !["open", "closed"].includes(pr.state) ||
      typeof pr.head?.ref !== "string" ||
      typeof pr.base?.ref !== "string" ||
      (pr.state === "closed" && !Number.isFinite(Date.parse(pr.closed_at)))
    ) {
      throw new CleanupError("Invalid GitHub pull request inventory.");
    }
  }
}

export function planCleanup({ branches, pullRequests, gitBranches }) {
  validateBranches(branches);
  validatePullRequests(pullRequests);
  requireArray(gitBranches, "Git branch");
  if (gitBranches.some((branch) => typeof branch?.name !== "string")) {
    throw new CleanupError("Invalid Git branch inventory.");
  }
  const refs = new Set(gitBranches.map((branch) => branch.name));
  return branches.map((branch) => {
    const ref = branch.name.slice("preview/".length);
    const matches = pullRequests.filter(
      (pr) => pr.head.ref === ref && pr.head.repo?.full_name === REPOSITORY
    );
    const usedByOpenPr = pullRequests.some(
      (pr) =>
        pr.state === "open" &&
        ((pr.head.ref === ref && pr.head.repo?.full_name === REPOSITORY) ||
          (pr.base.ref === ref && pr.base.repo?.full_name === REPOSITORY))
    );
    let reason = "closed-pr-and-deleted-ref";
    if (
      branch.default ||
      branch.protected ||
      branch.parent_id !== PREVIEW_PARENT ||
      !branch.name.startsWith("preview/") ||
      !ref ||
      ref === "main" ||
      branches.some((child) => child.parent_id === branch.id)
    ) {
      reason = "protected-or-unmanaged";
    } else if (usedByOpenPr) reason = "open-pr";
    else if (refs.has(ref)) reason = "git-ref-exists";
    else if (!matches.some((pr) => pr.state === "closed")) reason = "no-closed-pr-proof";
    return {
      id: branch.id,
      name: branch.name,
      ref,
      remove: reason === "closed-pr-and-deleted-ref",
      reason
    };
  });
}

export function createApi({ githubToken, neonToken, request = fetch }) {
  if (!githubToken?.trim() || !neonToken?.trim()) {
    throw new CleanupError("GITHUB_TOKEN and NEON_PREVIEW_CLEANUP_API_KEY are required.");
  }
  return async (service, route, { method = "GET", allowMissing = false } = {}) => {
    const origin = service === "neon" ? NEON_ORIGIN : GITHUB_ORIGIN;
    let response;
    try {
      response = await request(`${origin}${route}`, {
        method,
        redirect: "error",
        headers: {
          Authorization: `Bearer ${service === "neon" ? neonToken : githubToken}`,
          Accept: "application/json",
          "User-Agent": "uredan-preview-cleanup"
        },
        signal: AbortSignal.timeout(30_000)
      });
    } catch {
      throw new CleanupError(`${service} ${method} request failed.`);
    }
    if (allowMissing && response.status === 404) return null;
    if (!response.ok)
      throw new CleanupError(`${service} ${method} failed (HTTP ${response.status}).`);
    if (response.status === 204) return null;
    try {
      return await response.json();
    } catch {
      throw new CleanupError(`${service} returned invalid JSON.`);
    }
  };
}

export async function listNeonBranches(api) {
  const branches = [];
  const cursors = new Set();
  let cursor;
  do {
    const query = new URLSearchParams({ limit: "100" });
    if (cursor) query.set("cursor", cursor);
    const page = await api("neon", `/projects/${PREVIEW_PROJECT}/branches?${query}`);
    branches.push(...requireArray(page?.branches, "Neon branch"));
    cursor = page.pagination?.next;
    if (cursor != null && (typeof cursor !== "string" || !cursor || cursors.has(cursor))) {
      throw new CleanupError("Invalid Neon pagination cursor.");
    }
    if (cursor) cursors.add(cursor);
  } while (cursor);
  validateBranches(branches);
  return branches;
}

export async function listGitHub(api, resource, query = "") {
  const rows = [];
  for (let page = 1; page <= 1000; page += 1) {
    const batch = requireArray(
      await api("github", `/repos/${REPOSITORY}/${resource}?per_page=100&page=${page}${query}`),
      "GitHub"
    );
    rows.push(...batch);
    if (batch.length < 100) return rows;
  }
  throw new CleanupError("GitHub pagination exceeded the safety limit.");
}

export async function cleanupPreviews({ api, apply = false, log = console.log }) {
  const [branches, pullRequests, gitBranches] = await Promise.all([
    listNeonBranches(api),
    listGitHub(api, "pulls", "&state=all"),
    listGitHub(api, "branches")
  ]);
  const plan = planCleanup({ branches, pullRequests, gitBranches });
  const candidates = plan.filter((branch) => branch.remove);
  const deletedIds = new Set();
  const result = {
    mode: apply ? "apply" : "dry-run",
    total: branches.length,
    candidates: candidates.length,
    deleted: 0,
    skipped: 0
  };
  log(JSON.stringify({ ...result, retained: plan.filter((branch) => !branch.remove) }));
  for (const candidate of candidates) {
    if (!apply) {
      log(JSON.stringify({ action: "would-delete", ...candidate }));
      continue;
    }
    // Re-read all safety evidence just before each irreversible deletion. A reopened
    // PR, reused Git ref, protected branch, or new child cancels this candidate.
    const [freshBranches, openPrs, matchingPrs, gitRef] = await Promise.all([
      listNeonBranches(api),
      listGitHub(api, "pulls", "&state=open"),
      listGitHub(
        api,
        "pulls",
        `&state=all&head=${encodeURIComponent(`uredan-app:${candidate.ref}`)}`
      ),
      api("github", `/repos/${REPOSITORY}/git/ref/heads/${encodeURIComponent(candidate.ref)}`, {
        allowMissing: true
      })
    ]);
    const fresh = planCleanup({
      branches: freshBranches,
      pullRequests: [...openPrs, ...matchingPrs],
      gitBranches: gitRef === null ? [] : [{ name: candidate.ref }]
    }).find((branch) => branch.id === candidate.id && branch.name === candidate.name);
    if (!fresh?.remove) {
      result.skipped += 1;
      continue;
    }
    await api("neon", `/projects/${PREVIEW_PROJECT}/branches/${candidate.id}`, {
      method: "DELETE",
      allowMissing: true
    });
    result.deleted += 1;
    deletedIds.add(candidate.id);
    log(JSON.stringify({ action: "deleted", id: candidate.id, name: candidate.name }));
  }
  const remaining = apply ? await listNeonBranches(api) : branches;
  if (apply && remaining.some((branch) => deletedIds.has(branch.id))) {
    throw new CleanupError("Neon still reports a branch selected for deletion; rerun cleanup.");
  }
  result.remaining = remaining.length;
  log(JSON.stringify(result));
  return result;
}

export async function run(argv, environment = process.env) {
  if (argv.some((arg) => arg !== "--apply"))
    throw new CleanupError("Only --apply is supported; omission is a dry run.");
  if (environment.GITHUB_REPOSITORY && environment.GITHUB_REPOSITORY !== REPOSITORY) {
    throw new CleanupError("Cleanup must run in the Uredan repository.");
  }
  // Fork PRs do not own this project's preview resources.
  if (environment.GITHUB_EVENT_NAME === "pull_request_target") {
    const event = JSON.parse(await readFile(environment.GITHUB_EVENT_PATH, "utf8"));
    if (event.action !== "closed" || event.pull_request?.head?.repo?.full_name !== REPOSITORY)
      return;
  }
  const result = await cleanupPreviews({
    api: createApi({
      githubToken: environment.GITHUB_TOKEN,
      neonToken: environment.NEON_PREVIEW_CLEANUP_API_KEY
    }),
    apply: argv.includes("--apply")
  });
  if (environment.GITHUB_STEP_SUMMARY) {
    await appendFile(
      environment.GITHUB_STEP_SUMMARY,
      `Neon preview cleanup (${result.mode}): ${result.candidates} candidates, ${result.deleted} deleted, ${result.skipped} skipped after revalidation, ${result.remaining} branches remaining.\n`
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof CleanupError ? error.message : "Preview cleanup failed.");
    process.exitCode = 1;
  });
}
