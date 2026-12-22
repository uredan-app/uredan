import { describe, expect, it, vi } from "vitest";

import * as mcpReadiness from "./audit-mcp-public-readiness.mjs";
import {
  assertPromotionDeadline,
  ensurePendingProductionDeployment,
  assertDeploymentMetadata,
  matchingMergedPullRequest,
  parseDeploymentUrl,
  preflightProductionRelease,
  productionProvenanceBaseline,
  productionReleaseNeedsWork,
  promoteCoordinated,
  recordPullRequestCiMergeProvenance,
  reconcileInterruptedProductionRelease,
  releaseChildEnvironment,
  ReleaseError,
  stageProjects,
  verifyMergedPullRequest,
  verifyReleaseCandidate,
  VercelProject
} from "./release-production.mjs";

const releaseSha = "a".repeat(40);
const previousSha = "b".repeat(40);
const bootstrapSha = "c".repeat(40);
const repository = "uredan-app/uredan";

function jsonResponse(value, status = 200, headers = {}) {
  return {
    headers: {
      get: (name) => headers[name.toLowerCase()] ?? null
    },
    json: async () => value,
    ok: status >= 200 && status < 300,
    status
  };
}

function ledgerPayload(overrides = {}) {
  return {
    appHost: "https://app.uredan.com",
    appProjectId: "prj_app",
    controller: "uredan-production-v1",
    previousAppDeploymentId: "dpl_previousapp",
    previousWebDeploymentId: "dpl_previousweb",
    releaseSha,
    schemaVersion: 1,
    stagedAppDeploymentId: "dpl_stagedapp",
    stagedWebDeploymentId: "dpl_stagedweb",
    webHost: "https://uredan.com",
    webProjectId: "prj_web",
    workflowRunAttempt: "1",
    workflowRunId: "123",
    ...overrides
  };
}

function ledgerDeployment({ id = 10, payload = ledgerPayload(), sha = releaseSha } = {}) {
  return {
    environment: "uredan-production",
    id,
    payload: { ...payload, releaseSha: sha },
    production_environment: true,
    sha,
    task: "uredan-production",
    transient_environment: false
  };
}

function ledgerStatus({ environment = "uredan-production", id = 100, state = "success" } = {}) {
  return { environment, id, state };
}

function releaseEnvironment(overrides = {}) {
  return {
    GITHUB_REPOSITORY: repository,
    GITHUB_RUN_ATTEMPT: "1",
    GITHUB_RUN_ID: "123",
    GITHUB_TOKEN: "test-token",
    UREDAN_APP_PRODUCTION_HOST: "app.uredan.com",
    UREDAN_WEB_PRODUCTION_HOST: "uredan.com",
    RELEASE_PROVENANCE_BOOTSTRAP_SHA: bootstrapSha,
    RELEASE_SHA: releaseSha,
    VERCEL_APP_PROJECT_ID: "prj_app",
    VERCEL_WEB_PROJECT_ID: "prj_web",
    ...overrides
  };
}

function project({ failDeploymentId } = {}) {
  const promote = vi.fn(async (deployment) => {
    if (deployment.id === failDeploymentId) {
      throw new ReleaseError("promotion failed");
    }
  });

  return {
    assertCanonical: vi.fn(async () => {}),
    canonicalHost: "canonical.example",
    promote,
    rollback: vi.fn(async () => {}),
    smoke: vi.fn(async () => {}),
    smokeRestored: vi.fn(async () => {})
  };
}

function recoveryProject({ current, label }) {
  let canonical = { ...current };
  const instance = {
    assertCanonical: vi.fn(async (deploymentId) => {
      if (canonical.id !== deploymentId) throw new ReleaseError("canonical drift");
    }),
    assertRestorableDeployment: vi.fn(async () => {}),
    canonicalHost: label === "Uredan app" ? "app.uredan.com" : "uredan.com",
    current: vi.fn(async () => ({ ...canonical })),
    label,
    projectId: label === "Uredan app" ? "prj_app" : "prj_web",
    rollback: vi.fn(async (deployment) => {
      canonical = { gitSha: previousSha, id: deployment.id };
    }),
    smoke: vi.fn(async () => {}),
    smokeRestored: vi.fn(async () => {})
  };
  return instance;
}

function mutableLedgerRequest(deployments, initialStates = {}) {
  const states = new Map(
    deployments.map((deployment) => [
      deployment.id,
      initialStates[deployment.id]
        ? ledgerStatus({ id: deployment.id * 100, state: initialStates[deployment.id] })
        : null
    ])
  );
  let nextStatusId = 10_000;
  const request = vi.fn(async (url, options = {}) => {
    const method = options.method ?? "GET";
    if (url.includes("/deployments?")) return jsonResponse(deployments);
    const match = url.match(/\/deployments\/(\d+)\/statuses/);
    if (!match) throw new Error(`Unexpected URL ${url}`);
    const deploymentId = Number(match[1]);
    if (method === "POST") {
      const body = JSON.parse(options.body);
      const status = ledgerStatus({ id: nextStatusId, state: body.state });
      nextStatusId += 1;
      states.set(deploymentId, status);
      return jsonResponse(status, 201);
    }
    const status = states.get(deploymentId);
    return jsonResponse(status ? [status] : []);
  });
  request.stateFor = (deploymentId) => states.get(deploymentId);
  return request;
}

describe("production release safeguards", () => {
  it("requires reserved time before any production promotion", () => {
    expect(() =>
      assertPromotionDeadline({ RELEASE_PROMOTION_DEADLINE_MS: "2000" }, 1_000)
    ).not.toThrow();
    expect(() => assertPromotionDeadline({ RELEASE_PROMOTION_DEADLINE_MS: "1000" }, 1_000)).toThrow(
      "reserved time"
    );
  });

  it("extracts only a Vercel deployment URL from CLI output", () => {
    expect(
      parseDeploymentUrl("Build logs stay on stderr\nhttps://uredan-app-abc.vercel.app\n")
    ).toBe("https://uredan-app-abc.vercel.app");
    expect(() => parseDeploymentUrl("no deployment")).toThrow(ReleaseError);
  });

  it("requires a ready Production build from the exact project and SHA", () => {
    expect(() =>
      assertDeploymentMetadata(
        {
          meta: { githubCommitSha: "a".repeat(40) },
          project: { id: "prj_app" },
          readyState: "READY",
          regions: ["iad1"],
          target: "production"
        },
        {
          expectedProjectId: "prj_app",
          expectedSha: "a".repeat(40),
          label: "Uredan app"
        }
      )
    ).not.toThrow();

    expect(() =>
      assertDeploymentMetadata(
        {
          meta: { githubCommitSha: "b".repeat(40) },
          project: { id: "prj_app" },
          readyState: "READY",
          regions: ["iad1"],
          target: "production"
        },
        {
          expectedProjectId: "prj_app",
          expectedSha: "a".repeat(40),
          label: "Uredan app"
        }
      )
    ).toThrow("does not match release");

    expect(() =>
      assertDeploymentMetadata(
        {
          meta: { githubCommitSha: "a".repeat(40) },
          project: { id: "prj_app" },
          readyState: "READY",
          regions: ["iad1", "fra1"],
          target: "production"
        },
        {
          expectedProjectId: "prj_app",
          expectedSha: "a".repeat(40),
          label: "Uredan app"
        }
      )
    ).toThrow("does not use the reviewed Vercel Function regions");
  });

  it("uses the newest prior successful deployment ledger as provenance", async () => {
    const current = ledgerDeployment({ id: 30 });
    const prior = ledgerDeployment({ id: 20, sha: previousSha });
    const request = vi.fn(async (url) => {
      if (url.includes("/deployments?")) return jsonResponse([prior, current]);
      if (url.includes(`/deployments/${prior.id}/statuses`)) {
        return jsonResponse([ledgerStatus({ id: 201 })]);
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    await expect(
      productionProvenanceBaseline(releaseEnvironment(), request, async () => {})
    ).resolves.toBe(previousSha);
    const lookupUrl = request.mock.calls[0][0];
    expect(lookupUrl).toContain("environment=uredan-production");
    expect(lookupUrl).toContain("task=uredan-production");
  });

  it("allows a full-SHA provenance override only for a manual release", async () => {
    const overrideSha = "d".repeat(40);
    const request = vi.fn();

    await expect(
      productionProvenanceBaseline(
        releaseEnvironment({
          GITHUB_EVENT_NAME: "workflow_dispatch",
          RELEASE_PROVENANCE_OVERRIDE_SHA: overrideSha
        }),
        request,
        async () => {}
      )
    ).resolves.toBe(overrideSha);
    expect(request).not.toHaveBeenCalled();

    await expect(
      productionProvenanceBaseline(
        releaseEnvironment({
          GITHUB_EVENT_NAME: "status",
          RELEASE_PROVENANCE_OVERRIDE_SHA: overrideSha
        }),
        request,
        async () => {}
      )
    ).rejects.toThrow("permitted only for a manual production release");

    await expect(
      productionProvenanceBaseline(
        releaseEnvironment({
          GITHUB_EVENT_NAME: "workflow_dispatch",
          RELEASE_PROVENANCE_OVERRIDE_SHA: "main"
        }),
        request,
        async () => {}
      )
    ).rejects.toThrow("full lowercase Git commit SHA");
  });

  it("uses the immutable bootstrap only when no prior successful ledger exists", async () => {
    const emptyRequest = vi.fn(async () => jsonResponse([]));
    await expect(
      productionProvenanceBaseline(releaseEnvironment(), emptyRequest, async () => {})
    ).resolves.toBe(bootstrapSha);
    await expect(
      productionProvenanceBaseline(
        releaseEnvironment({ RELEASE_PROVENANCE_BOOTSTRAP_SHA: "main" }),
        emptyRequest,
        async () => {}
      )
    ).rejects.toThrow("full lowercase Git commit SHA");
  });

  it("paginates and sorts deployments and statuses before selecting provenance", async () => {
    const currentDeployments = Array.from({ length: 100 }, (_, index) =>
      ledgerDeployment({ id: 1_000 + index })
    );
    const prior = ledgerDeployment({ id: 10, sha: previousSha });
    const request = vi.fn(async (url) => {
      const parsed = new URL(url);
      const page = Number(parsed.searchParams.get("page"));
      if (parsed.pathname.endsWith("/deployments")) {
        return jsonResponse(page === 1 ? currentDeployments : [prior]);
      }
      if (parsed.pathname.endsWith(`/deployments/${prior.id}/statuses`)) {
        if (page === 1) {
          return jsonResponse(
            Array.from({ length: 100 }, (_, index) =>
              ledgerStatus({ id: index + 1, state: "failure" })
            )
          );
        }
        return jsonResponse([ledgerStatus({ id: 101, state: "success" })]);
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    await expect(
      productionProvenanceBaseline(releaseEnvironment(), request, async () => {})
    ).resolves.toBe(previousSha);
  });

  it("reconciles lost deployment and status responses without duplicate POSTs", async () => {
    const deployment = ledgerDeployment();
    let deploymentCreated = false;
    let currentStatus = null;
    const request = vi.fn(async (url, options = {}) => {
      const method = options.method ?? "GET";
      if (url.match(/\/deployments\?/)) {
        return jsonResponse(deploymentCreated ? [deployment] : []);
      }
      if (url.endsWith("/deployments") && method === "POST") {
        deploymentCreated = true;
        throw new Error("lost 201");
      }
      if (url.includes(`/deployments/${deployment.id}/statuses`) && method === "POST") {
        const body = JSON.parse(options.body);
        currentStatus = ledgerStatus({ id: 301, state: body.state });
        throw new Error("lost status 201");
      }
      if (url.includes(`/deployments/${deployment.id}/statuses`)) {
        return jsonResponse(currentStatus ? [currentStatus] : []);
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    await expect(
      ensurePendingProductionDeployment(
        {
          previousApp: { id: "dpl_previousapp" },
          previousWeb: { id: "dpl_previousweb" },
          stagedApp: { id: "dpl_stagedapp" },
          stagedWeb: { id: "dpl_stagedweb" }
        },
        releaseEnvironment(),
        request,
        async () => {}
      )
    ).resolves.toEqual(deployment);

    const deploymentPosts = request.mock.calls.filter(
      ([url, options]) => url.endsWith("/deployments") && options.method === "POST"
    );
    const statusPosts = request.mock.calls.filter(
      ([url, options]) => url.includes("/statuses") && options.method === "POST"
    );
    expect(deploymentPosts).toHaveLength(1);
    expect(statusPosts).toHaveLength(1);
    expect(JSON.parse(deploymentPosts[0][1].body)).toMatchObject({
      auto_merge: false,
      environment: "uredan-production",
      production_environment: true,
      ref: releaseSha,
      required_contexts: [],
      task: "uredan-production",
      transient_environment: false
    });
  });

  it("honors Retry-After and reconciles before retrying an ambiguous create", async () => {
    const deployment = ledgerDeployment();
    let createAttempts = 0;
    let currentStatus = null;
    const wait = vi.fn(async () => {});
    const request = vi.fn(async (url, options = {}) => {
      const method = options.method ?? "GET";
      if (url.match(/\/deployments\?/)) return jsonResponse([]);
      if (url.endsWith("/deployments") && method === "POST") {
        createAttempts += 1;
        return createAttempts === 1
          ? jsonResponse({}, 429, { "retry-after": "7" })
          : jsonResponse(deployment, 201);
      }
      if (url.includes(`/deployments/${deployment.id}/statuses`) && method === "POST") {
        const body = JSON.parse(options.body);
        currentStatus = ledgerStatus({ id: 302, state: body.state });
        return jsonResponse(currentStatus, 201);
      }
      if (url.includes(`/deployments/${deployment.id}/statuses`)) {
        return jsonResponse(currentStatus ? [currentStatus] : []);
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    await ensurePendingProductionDeployment(
      {
        previousApp: { id: "dpl_previousapp" },
        previousWeb: { id: "dpl_previousweb" },
        stagedApp: { id: "dpl_stagedapp" },
        stagedWeb: { id: "dpl_stagedweb" }
      },
      releaseEnvironment(),
      request,
      wait
    );

    expect(createAttempts).toBe(2);
    expect(wait).toHaveBeenCalledWith(7_000);
  });

  it("lets the watchdog skip a current successful replay and resume pending work", async () => {
    const deployment = ledgerDeployment();
    const successfulRequest = vi.fn(async (url) =>
      url.includes("/deployments?") ? jsonResponse([deployment]) : jsonResponse([ledgerStatus()])
    );
    await expect(
      productionReleaseNeedsWork(releaseEnvironment(), successfulRequest, async () => {})
    ).resolves.toBe(false);

    const pendingRequest = vi.fn(async (url) =>
      url.includes("/deployments?")
        ? jsonResponse([deployment])
        : jsonResponse([ledgerStatus({ state: "in_progress" })])
    );
    await expect(
      productionReleaseNeedsWork(releaseEnvironment(), pendingRequest, async () => {})
    ).resolves.toBe(true);
  });

  it("marks only a canonical, healthy, ledger-backed same-SHA replay as released", async () => {
    const deployment = ledgerDeployment();
    const request = mutableLedgerRequest([deployment], {
      [deployment.id]: "success"
    });
    const app = recoveryProject({
      current: { gitSha: releaseSha, id: "dpl_stagedapp" },
      label: "Uredan app"
    });
    const web = recoveryProject({
      current: { gitSha: releaseSha, id: "dpl_stagedweb" },
      label: "Uredan website"
    });

    await expect(
      preflightProductionRelease(
        releaseEnvironment({ VERCEL_TOKEN: "vercel-token" }),
        request,
        async () => {},
        {
          assertCheckout: vi.fn(),
          configuration: { app, releaseSha, web }
        }
      )
    ).resolves.toBe(true);
    expect(app.smoke).toHaveBeenCalledWith(app.canonicalHost);
    expect(web.smoke).toHaveBeenCalledWith(web.canonicalHost);
  });

  it("accepts only the merged pull request that produced main's release SHA", async () => {
    const headSha = "d".repeat(40);
    const mergedPullRequest = {
      base: {
        ref: "main",
        repo: { full_name: repository },
        sha: bootstrapSha
      },
      head: { sha: headSha },
      merge_commit_sha: releaseSha,
      merged_at: "2026-07-28T12:00:00Z",
      number: 61
    };

    expect(
      matchingMergedPullRequest(
        [
          {
            ...mergedPullRequest,
            base: { ...mergedPullRequest.base, ref: "release" }
          },
          mergedPullRequest
        ],
        { releaseSha, repository }
      )
    ).toBe(mergedPullRequest);

    const request = vi.fn(async (url) => {
      if (url.includes("/deployments?")) return jsonResponse([]);
      if (url.includes(`/commits/${releaseSha}/pulls`)) {
        return jsonResponse([mergedPullRequest]);
      }
      if (url.includes(`/git/commits/${releaseSha}`)) {
        return jsonResponse({ parents: [{ sha: bootstrapSha }, { sha: headSha }] });
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    await expect(
      verifyMergedPullRequest(releaseEnvironment(), request, async () => {})
    ).resolves.toBe(mergedPullRequest);

    const [url, options] = request.mock.calls.find(([calledUrl]) =>
      calledUrl.includes(`/commits/${releaseSha}/pulls`)
    );
    expect(url).toContain(`/commits/${releaseSha}/pulls`);
    expect(options.headers.Authorization).toBe("Bearer test-token");
  });

  it("follows immutable merge parents when GitHub reports a stale pull-request base", async () => {
    const releaseHeadSha = "d".repeat(40);
    const previousHeadSha = "e".repeat(40);
    const staleBaseSha = "f".repeat(40);
    const releasePullRequest = {
      base: {
        ref: "main",
        repo: { full_name: repository },
        sha: previousSha
      },
      head: { sha: releaseHeadSha },
      merge_commit_sha: releaseSha,
      merged_at: "2026-08-25T19:01:31Z",
      number: 536
    };
    const previousPullRequest = {
      base: {
        ref: "main",
        repo: { full_name: repository },
        sha: staleBaseSha
      },
      head: { sha: previousHeadSha },
      merge_commit_sha: previousSha,
      merged_at: "2026-08-25T18:56:03Z",
      number: 535
    };
    const request = vi.fn(async (url) => {
      if (url.includes("/deployments?")) return jsonResponse([]);
      if (url.includes(`/commits/${releaseSha}/pulls`)) {
        return jsonResponse([releasePullRequest]);
      }
      if (url.includes(`/commits/${previousSha}/pulls`)) {
        return jsonResponse([previousPullRequest]);
      }
      if (url.includes(`/git/commits/${releaseSha}`)) {
        return jsonResponse({ parents: [{ sha: previousSha }, { sha: releaseHeadSha }] });
      }
      if (url.includes(`/git/commits/${previousSha}`)) {
        return jsonResponse({ parents: [{ sha: bootstrapSha }, { sha: previousHeadSha }] });
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    await expect(
      verifyMergedPullRequest(releaseEnvironment(), request, async () => {})
    ).resolves.toBe(releasePullRequest);
    expect(request.mock.calls.some(([url]) => url.includes(`/commits/${staleBaseSha}/pulls`))).toBe(
      false
    );
  });

  it("rejects a pull request whose head is not the merge commit's second parent", async () => {
    const pullRequestHeadSha = "d".repeat(40);
    const mergeHeadSha = "e".repeat(40);
    const mergedPullRequest = {
      base: {
        ref: "main",
        repo: { full_name: repository },
        sha: bootstrapSha
      },
      head: { sha: pullRequestHeadSha },
      merge_commit_sha: releaseSha,
      merged_at: "2026-08-25T19:01:31Z",
      number: 536
    };
    const request = vi.fn(async (url) => {
      if (url.includes("/deployments?")) return jsonResponse([]);
      if (url.includes(`/commits/${releaseSha}/pulls`)) {
        return jsonResponse([mergedPullRequest]);
      }
      if (url.includes(`/git/commits/${releaseSha}`)) {
        return jsonResponse({ parents: [{ sha: bootstrapSha }, { sha: mergeHeadSha }] });
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    await expect(
      verifyMergedPullRequest(releaseEnvironment(), request, async () => {})
    ).rejects.toThrow("does not match pull request #536 head metadata");
  });

  it("accepts the exact CI-tested merge when GitHub omits PR associations", async () => {
    const headSha = "d".repeat(40);
    const treeSha = "e".repeat(40);
    const mergedPullRequest = {
      base: {
        ref: "main",
        repo: { full_name: repository },
        sha: bootstrapSha
      },
      head: { sha: headSha },
      merge_commit_sha: releaseSha,
      merged_at: "2026-07-29T21:19:06Z",
      number: 103
    };
    const workflowRun = {
      conclusion: "success",
      event: "pull_request",
      head_sha: headSha,
      html_url: "https://github.com/uredan-app/uredan/actions/runs/30490401734",
      id: 30490401734,
      pull_requests: [],
      repository: { full_name: repository },
      status: "completed"
    };
    const request = vi.fn(async (url) => {
      if (url.includes("/deployments?")) return jsonResponse([]);
      if (url.includes(`/commits/${releaseSha}/pulls`)) {
        return jsonResponse([mergedPullRequest]);
      }
      if (url.includes(`/git/commits/${releaseSha}`)) {
        return jsonResponse({
          parents: [{ sha: bootstrapSha }, { sha: headSha }],
          tree: { sha: treeSha }
        });
      }
      if (url.includes("/actions/workflows/ci.yml/runs?")) {
        return jsonResponse({ workflow_runs: [workflowRun] });
      }
      if (url.includes(`/commits/${headSha}/statuses?`)) {
        return jsonResponse([
          {
            context: "Uredan CI tested merge",
            description: `base=${bootstrapSha};tree=${treeSha}`,
            state: "success",
            target_url: workflowRun.html_url
          }
        ]);
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    await expect(
      verifyReleaseCandidate(releaseEnvironment(), request, async () => {})
    ).resolves.toEqual({ pullRequest: mergedPullRequest, workflowRun });

    const ciUrl = request.mock.calls.find(([url]) =>
      url.includes("/actions/workflows/ci.yml/runs?")
    )[0];
    expect(ciUrl).toContain(`head_sha=${headSha}`);
    expect(ciUrl).toContain("event=pull_request");
    expect(ciUrl).toContain("status=success");
  });

  it("rejects PR CI when the released merge differs from the tested merge", async () => {
    const headSha = "d".repeat(40);
    const workflowRun = {
      conclusion: "success",
      event: "pull_request",
      head_sha: headSha,
      id: 30490401734,
      pull_requests: [],
      repository: { full_name: repository },
      status: "completed"
    };
    const mergedPullRequest = {
      base: {
        ref: "main",
        repo: { full_name: repository },
        sha: bootstrapSha
      },
      head: { sha: headSha },
      merge_commit_sha: releaseSha,
      merged_at: "2026-07-29T21:19:06Z",
      number: 103
    };
    const request = vi.fn(async (url) => {
      if (url.includes("/deployments?")) return jsonResponse([]);
      if (url.includes(`/commits/${releaseSha}/pulls`)) {
        return jsonResponse([mergedPullRequest]);
      }
      if (url.includes(`/git/commits/${releaseSha}`)) {
        return jsonResponse({
          parents: [{ sha: bootstrapSha }, { sha: headSha }],
          tree: { sha: "e".repeat(40) }
        });
      }
      if (url.includes("/actions/workflows/ci.yml/runs?")) {
        return jsonResponse({ workflow_runs: [workflowRun] });
      }
      if (url.includes(`/commits/${headSha}/statuses?`)) {
        return jsonResponse([
          {
            context: "Uredan CI tested merge",
            description: `base=${bootstrapSha};tree=${"f".repeat(40)}`,
            state: "success",
            target_url: `https://github.com/${repository}/actions/runs/${workflowRun.id}`
          }
        ]);
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    await expect(
      verifyReleaseCandidate(releaseEnvironment(), request, async () => {})
    ).rejects.toThrow("does not match a successful CI-tested merge");
  });

  it.each([false, true])(
    "records the checked-out merge with a stale event SHA: %s",
    async (staleEventSha) => {
      const headSha = "d".repeat(40);
      const mergeSha = "e".repeat(40);
      const treeSha = "f".repeat(40);
      const request = vi.fn(async (url, options = {}) => {
        if (url.includes(`/git/commits/${mergeSha}`)) {
          return jsonResponse({
            parents: [{ sha: bootstrapSha }, { sha: headSha }],
            tree: { sha: treeSha }
          });
        }
        if (url.includes(`/commits/${headSha}/statuses?`)) return jsonResponse([]);
        if (url.endsWith(`/statuses/${headSha}`) && options.method === "POST") {
          return jsonResponse(JSON.parse(options.body), 201);
        }
        throw new Error(`Unexpected URL ${url}`);
      });

      await expect(
        recordPullRequestCiMergeProvenance(
          releaseEnvironment({
            CI_PULL_REQUEST_HEAD_SHA: headSha,
            GITHUB_EVENT_NAME: "pull_request",
            GITHUB_RUN_ID: "30490401734",
            GITHUB_SHA: staleEventSha ? "9".repeat(40) : mergeSha,
            ...(staleEventSha ? { CI_PULL_REQUEST_MERGE_SHA: mergeSha } : {})
          }),
          request,
          async () => {}
        )
      ).resolves.toMatchObject({
        context: "Uredan CI tested merge",
        description: `base=${bootstrapSha};tree=${treeSha}`,
        state: "success",
        target_url: `https://github.com/${repository}/actions/runs/30490401734`
      });
    }
  );

  it("stages and smokes the app and website concurrently", async () => {
    let resolveApp;
    let resolveWeb;
    const appDeployment = new Promise((resolve) => {
      resolveApp = resolve;
    });
    const webDeployment = new Promise((resolve) => {
      resolveWeb = resolve;
    });
    const app = {
      stagedDeployment: vi.fn(() => appDeployment),
      smoke: vi.fn(async () => {})
    };
    const web = {
      stagedDeployment: vi.fn(() => webDeployment),
      smoke: vi.fn(async () => {})
    };

    const staging = stageProjects({ app, releaseSha, web });
    expect(app.stagedDeployment).toHaveBeenCalledWith(releaseSha);
    expect(web.stagedDeployment).toHaveBeenCalledWith(releaseSha);

    resolveApp({ id: "dpl_app", url: "https://app.example" });
    resolveWeb({ id: "dpl_web", url: "https://web.example" });

    await expect(staging).resolves.toEqual({
      stagedApp: { id: "dpl_app", url: "https://app.example" },
      stagedWeb: { id: "dpl_web", url: "https://web.example" }
    });
    expect(app.smoke).toHaveBeenCalledWith("https://app.example");
    expect(web.smoke).toHaveBeenCalledWith("https://web.example");
  });

  it("rejects a direct main push and retries transient GitHub API errors", async () => {
    const environment = {
      ...releaseEnvironment(),
      RELEASE_SHA: previousSha
    };

    await expect(
      verifyMergedPullRequest(
        environment,
        async () => jsonResponse([]),
        async () => {}
      )
    ).rejects.toThrow("must have one unambiguous merged pull request");

    const request = vi.fn(async (url) =>
      url.includes("/deployments?") ? jsonResponse([]) : jsonResponse([], 503)
    );
    await expect(verifyMergedPullRequest(environment, request, async () => {})).rejects.toThrow(
      "HTTP 503"
    );
    expect(
      request.mock.calls.filter(([url]) => url.includes(`/commits/${previousSha}/pulls`))
    ).toHaveLength(3);
  });

  it("rejects a direct commit hidden beneath a later pull-request merge", async () => {
    const directSha = previousSha;
    const headSha = "d".repeat(40);
    const request = vi.fn(async (url) => {
      if (url.includes("/deployments?")) return jsonResponse([]);
      if (url.includes(`/commits/${releaseSha}/pulls`)) {
        return jsonResponse([
          {
            base: {
              ref: "main",
              repo: { full_name: repository },
              sha: directSha
            },
            head: { sha: headSha },
            merge_commit_sha: releaseSha,
            merged_at: "2026-07-28T12:00:00Z",
            number: 62
          }
        ]);
      }
      if (url.includes(`/git/commits/${releaseSha}`)) {
        return jsonResponse({ parents: [{ sha: directSha }, { sha: headSha }] });
      }
      return jsonResponse([]);
    });

    await expect(
      verifyMergedPullRequest(releaseEnvironment(), request, async () => {})
    ).rejects.toThrow(`release history at ${directSha}`);
  });

  it("completes an interrupted release when both verified staged aliases are current", async () => {
    const deployment = ledgerDeployment();
    const request = mutableLedgerRequest([deployment], {
      [deployment.id]: "in_progress"
    });
    const app = recoveryProject({
      current: { gitSha: releaseSha, id: "dpl_stagedapp" },
      label: "Uredan app"
    });
    const web = recoveryProject({
      current: { gitSha: releaseSha, id: "dpl_stagedweb" },
      label: "Uredan website"
    });

    await reconcileInterruptedProductionRelease(
      releaseEnvironment({ VERCEL_TOKEN: "vercel-token" }),
      request,
      async () => {},
      {
        configuration: { app, releaseSha, web },
        currentMainSha: () => releaseSha
      }
    );

    expect(request.stateFor(deployment.id).state).toBe("success");
    expect(app.rollback).not.toHaveBeenCalled();
    expect(web.rollback).not.toHaveBeenCalled();
    expect(app.smoke).toHaveBeenCalledWith(app.canonicalHost);
    expect(web.smoke).toHaveBeenCalledWith(web.canonicalHost);
  });

  it("restores a partial app-only promotion after runner loss", async () => {
    const deployment = ledgerDeployment();
    const request = mutableLedgerRequest([deployment], {
      [deployment.id]: "in_progress"
    });
    const app = recoveryProject({
      current: { gitSha: releaseSha, id: "dpl_stagedapp" },
      label: "Uredan app"
    });
    const web = recoveryProject({
      current: { gitSha: previousSha, id: "dpl_previousweb" },
      label: "Uredan website"
    });

    await reconcileInterruptedProductionRelease(
      releaseEnvironment({ VERCEL_TOKEN: "vercel-token" }),
      request,
      async () => {},
      {
        configuration: { app, releaseSha, web },
        currentMainSha: () => releaseSha
      }
    );

    expect(app.rollback).toHaveBeenCalledWith({ id: "dpl_previousapp" });
    expect(web.rollback).not.toHaveBeenCalled();
    expect(app.smokeRestored).toHaveBeenCalledWith(app.canonicalHost);
    expect(web.smokeRestored).toHaveBeenCalledWith(web.canonicalHost);
    expect(request.stateFor(deployment.id).state).toBe("error");
  });

  it("closes a pre-promotion interruption using bootstrap-compatible health checks", async () => {
    const deployment = ledgerDeployment();
    const request = mutableLedgerRequest([deployment]);
    const app = recoveryProject({
      current: { gitSha: null, id: "dpl_previousapp" },
      label: "Uredan app"
    });
    const web = recoveryProject({
      current: { gitSha: null, id: "dpl_previousweb" },
      label: "Uredan website"
    });

    await reconcileInterruptedProductionRelease(
      releaseEnvironment({ VERCEL_TOKEN: "vercel-token" }),
      request,
      async () => {},
      {
        configuration: { app, releaseSha, web },
        currentMainSha: () => releaseSha
      }
    );

    expect(app.smokeRestored).toHaveBeenCalledWith(app.canonicalHost);
    expect(web.smokeRestored).toHaveBeenCalledWith(web.canonicalHost);
    expect(app.smoke).not.toHaveBeenCalled();
    expect(request.stateFor(deployment.id).state).toBe("error");
  });

  it("does not let an older orphan roll back a newer successful ledger", async () => {
    const orphan = ledgerDeployment({ id: 10, sha: previousSha });
    const successful = ledgerDeployment({ id: 20 });
    const request = mutableLedgerRequest([orphan, successful], {
      [orphan.id]: "in_progress",
      [successful.id]: "success"
    });
    const app = recoveryProject({
      current: { gitSha: releaseSha, id: "dpl_stagedapp" },
      label: "Uredan app"
    });
    const web = recoveryProject({
      current: { gitSha: releaseSha, id: "dpl_stagedweb" },
      label: "Uredan website"
    });

    await reconcileInterruptedProductionRelease(
      releaseEnvironment({ VERCEL_TOKEN: "vercel-token" }),
      request,
      async () => {},
      {
        configuration: { app, releaseSha, web },
        currentMainSha: () => releaseSha
      }
    );

    expect(app.rollback).not.toHaveBeenCalled();
    expect(web.rollback).not.toHaveBeenCalled();
    expect(request.stateFor(orphan.id).state).toBe("in_progress");
  });

  it("rejects malformed recovery IDs before they can reach the Vercel CLI", async () => {
    const deployment = ledgerDeployment({
      payload: ledgerPayload({ previousAppDeploymentId: "--scope" })
    });
    const request = mutableLedgerRequest([deployment], {
      [deployment.id]: "in_progress"
    });
    const app = recoveryProject({
      current: { gitSha: releaseSha, id: "dpl_stagedapp" },
      label: "Uredan app"
    });
    const web = recoveryProject({
      current: { gitSha: previousSha, id: "dpl_previousweb" },
      label: "Uredan website"
    });

    await expect(
      reconcileInterruptedProductionRelease(
        releaseEnvironment({ VERCEL_TOKEN: "vercel-token" }),
        request,
        async () => {},
        {
          configuration: { app, releaseSha, web },
          currentMainSha: () => releaseSha
        }
      )
    ).rejects.toThrow("invalid controller record");
    expect(app.assertRestorableDeployment).not.toHaveBeenCalled();
    expect(app.rollback).not.toHaveBeenCalled();
  });

  it("rejects active or drifted Vercel project configuration", () => {
    const vercelProject = new VercelProject({
      canonicalHost: "app.uredan.com",
      label: "Uredan app",
      organizationId: "team_uredan",
      projectId: "prj_app",
      rootDirectory: "apps/app",
      scope: "uredan",
      token: "test-token"
    });
    const state = {
      autoAssignCustomDomains: false,
      enableAffectedProjectsDeployments: false,
      id: "prj_app",
      lastAliasRequest: null,
      rollingRelease: null,
      rootDirectory: "apps/app",
      targets: { production: { id: "dpl_current" } }
    };

    expect(vercelProject.assertProjectConfiguration(state)).toBe(state);
    const stateWithoutRequiredVercelFields = {
      id: state.id,
      lastAliasRequest: state.lastAliasRequest,
      rootDirectory: state.rootDirectory,
      targets: state.targets
    };
    expect(() =>
      vercelProject.assertProjectConfiguration(stateWithoutRequiredVercelFields)
    ).toThrow("mismatched: automatic domain assignment");
    expect(() =>
      vercelProject.assertProjectConfiguration({
        ...state,
        lastAliasRequest: { jobStatus: "pending" }
      })
    ).toThrow("active Vercel alias transition");
    expect(() =>
      vercelProject.assertProjectConfiguration({
        ...state,
        rootDirectory: "apps/web"
      })
    ).toThrow("mismatched: root directory");
    expect(() =>
      vercelProject.assertProjectConfiguration({
        ...state,
        autoAssignCustomDomains: true
      })
    ).toThrow("mismatched: automatic domain assignment");
    expect(() =>
      vercelProject.assertProjectConfiguration({
        ...state,
        enableAffectedProjectsDeployments: true
      })
    ).toThrow("mismatched: affected-project deployment skipping");
    expect(() =>
      vercelProject.assertProjectConfiguration({
        ...state,
        rollingRelease: { target: "production" }
      })
    ).toThrow("mismatched: rolling release");
    expect(() =>
      vercelProject.assertProjectConfiguration({
        ...state,
        targets: { production: { id: "not-a-deployment" } }
      })
    ).toThrow("mismatched: production target");
  });

  it("uses the full deployment URL without leaking Vercel flags to system curl", async () => {
    const vercelProject = new VercelProject({
      canonicalHost: "app.uredan.com",
      label: "Uredan app",
      organizationId: "team_uredan",
      projectId: "prj_app",
      rootDirectory: "apps/app",
      scope: "uredan",
      token: "test-token"
    });
    vercelProject.run = vi.fn(() => "200");

    await expect(
      vercelProject.requestStatus("/api/health", "app-deployment.example")
    ).resolves.toBe(200);
    expect(vercelProject.run).toHaveBeenCalledWith(
      [
        "curl",
        "https://app-deployment.example/api/health",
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
      expect.objectContaining({ capture: true })
    );
  });

  it("enriches project state with the authoritative disabled rolling release configuration", async () => {
    const vercelProject = new VercelProject({
      canonicalHost: "app.uredan.com",
      label: "Uredan app",
      organizationId: "team_uredan",
      projectId: "prj_app",
      rootDirectory: "apps/app",
      scope: "uredan",
      token: "test-token"
    });
    const state = {
      autoAssignCustomDomains: false,
      enableAffectedProjectsDeployments: false,
      id: "prj_app",
      lastAliasRequest: null,
      rootDirectory: "apps/app",
      targets: { production: { id: "dpl_current" } }
    };
    vercelProject.run = vi.fn(() => JSON.stringify(state));
    vercelProject.rollingReleaseConfiguration = vi.fn(async () => ({
      rollingRelease: null
    }));

    await expect(vercelProject.projectState()).resolves.toEqual({
      ...state,
      rollingRelease: null
    });
    expect(vercelProject.rollingReleaseConfiguration).toHaveBeenCalledOnce();

    vercelProject.run.mockReturnValue(
      JSON.stringify({
        ...state,
        rollingRelease: { target: "production" }
      })
    );
    const enabledState = await vercelProject.projectState();
    expect(() => vercelProject.assertProjectConfiguration(enabledState)).toThrow(
      "mismatched: rolling release"
    );

    vercelProject.rollingReleaseConfiguration.mockResolvedValue({});
    await expect(vercelProject.projectState()).rejects.toThrow("mismatched: rolling release");
  });

  it("selects the exact staged Git Production deployment and verifies its metadata", async () => {
    const vercelProject = new VercelProject({
      canonicalHost: "app.uredan.com",
      label: "Uredan app",
      organizationId: "team_uredan",
      projectId: "prj_app",
      rootDirectory: "apps/app",
      scope: "uredan",
      token: "test-token"
    });
    vercelProject.run = vi.fn(() =>
      JSON.stringify({
        deployments: [
          {
            meta: { githubCommitSha: releaseSha },
            projectId: "prj_app",
            readyState: "READY",
            source: "git",
            target: "production",
            uid: "dpl_stagedapp",
            url: "staged-app.example"
          }
        ]
      })
    );
    vercelProject.metadata = vi.fn(async () => ({
      meta: { githubCommitSha: releaseSha },
      projectId: "prj_app",
      readyState: "READY",
      regions: ["iad1"],
      target: "production"
    }));

    await expect(vercelProject.stagedDeployment(releaseSha)).resolves.toEqual({
      id: "dpl_stagedapp",
      url: "https://staged-app.example"
    });
    expect(vercelProject.run.mock.calls[0][0][1]).toContain(`meta-githubCommitSha=${releaseSha}`);
    expect(vercelProject.metadata).toHaveBeenCalledWith("dpl_stagedapp");
  });

  it("rejects CLI or non-Production deployments as staged Git artifacts", async () => {
    const vercelProject = new VercelProject({
      canonicalHost: "app.uredan.com",
      label: "Uredan app",
      organizationId: "team_uredan",
      projectId: "prj_app",
      rootDirectory: "apps/app",
      scope: "uredan",
      token: "test-token"
    });
    vercelProject.run = vi.fn(() =>
      JSON.stringify({
        deployments: [
          {
            meta: { githubCommitSha: releaseSha },
            projectId: "prj_app",
            readyState: "READY",
            source: "cli",
            target: "production",
            uid: "dpl_stagedapp",
            url: "staged-app.example"
          }
        ]
      })
    );

    await expect(vercelProject.stagedDeployment(releaseSha)).rejects.toThrow(
      "no exact-SHA staged Git Production deployment"
    );
  });

  it("fails when another Vercel transition replaces the requested promotion", async () => {
    const vercelProject = new VercelProject({
      canonicalHost: "app.uredan.com",
      label: "Uredan app",
      organizationId: "team_uredan",
      projectId: "prj_app",
      rootDirectory: "apps/app",
      scope: "uredan",
      token: "test-token"
    });
    vercelProject.projectState = vi.fn(async () => ({
      autoAssignCustomDomains: false,
      enableAffectedProjectsDeployments: false,
      id: "prj_app",
      lastAliasRequest: {
        jobStatus: "in-progress",
        requestedAt: 2_000,
        toDeploymentId: "dpl_interfering",
        type: "promote"
      },
      rollingRelease: null,
      rootDirectory: "apps/app",
      targets: { production: { id: "dpl_previous" } }
    }));

    await expect(vercelProject.waitForTransition("dpl_expected", "promote", 1_000)).rejects.toThrow(
      "replaced or interfered"
    );
  });

  it("accepts a skipped Vercel transition only when the expected deployment is canonical", async () => {
    const vercelProject = new VercelProject({
      canonicalHost: "app.uredan.com",
      label: "Uredan app",
      organizationId: "team_uredan",
      projectId: "prj_app",
      rootDirectory: "apps/app",
      scope: "uredan",
      token: "test-token"
    });
    const state = {
      autoAssignCustomDomains: false,
      enableAffectedProjectsDeployments: false,
      id: "prj_app",
      lastAliasRequest: {
        jobStatus: "skipped",
        requestedAt: 2_000,
        toDeploymentId: "dpl_expected",
        type: "rollback"
      },
      rollingRelease: null,
      rootDirectory: "apps/app",
      targets: { production: { id: "dpl_expected" } }
    };
    vercelProject.projectState = vi.fn(async () => state);
    vercelProject.assertCanonical = vi.fn(async () => {});

    await expect(
      vercelProject.waitForTransition("dpl_expected", "rollback", 1_000)
    ).resolves.toBeUndefined();
    expect(vercelProject.assertCanonical).toHaveBeenCalledWith("dpl_expected");

    state.targets.production.id = "dpl_other";
    await expect(
      vercelProject.waitForTransition("dpl_expected", "rollback", 1_000)
    ).rejects.toThrow("without assigning the expected deployment");
  });

  it("does not request a rollback when the previous deployment is already canonical", async () => {
    const vercelProject = new VercelProject({
      canonicalHost: "app.uredan.com",
      label: "Uredan app",
      organizationId: "team_uredan",
      projectId: "prj_app",
      rootDirectory: "apps/app",
      scope: "uredan",
      token: "test-token"
    });
    vercelProject.isStableAt = vi.fn(async () => true);
    vercelProject.run = vi.fn();
    vercelProject.waitForTransition = vi.fn();

    await expect(vercelProject.rollback({ id: "dpl_previous" })).resolves.toBeUndefined();
    expect(vercelProject.run).not.toHaveBeenCalled();
    expect(vercelProject.waitForTransition).not.toHaveBeenCalled();
  });

  it("passes only the selected project token to Vercel subprocesses", () => {
    expect(
      releaseChildEnvironment(
        {
          DATABASE_URL_UNPOOLED: "postgresql://secret",
          GITHUB_TOKEN: "github-secret",
          KEEP_ME: "yes",
          VERCEL_APP_TOKEN: "app-secret",
          VERCEL_TOKEN: "parent-secret",
          VERCEL_WEB_TOKEN: "web-secret"
        },
        {
          VERCEL_TOKEN: "selected-secret"
        }
      )
    ).toEqual({
      KEEP_ME: "yes",
      VERCEL_TOKEN: "selected-secret"
    });
  });

  it("audits MCP only on the canonical app, excluding staged and restored deployments", async () => {
    const audit = vi.spyOn(mcpReadiness, "verifyMcpRelease").mockResolvedValue("ready");
    try {
      for (const [label, canonicalHost] of [
        ["Uredan website", "uredan.com"],
        ["Uredan app", "app.uredan.com"]
      ]) {
        const target = new VercelProject({ canonicalHost, label });
        target.expectStatus = vi.fn();
        await target.smoke("https://staged.vercel.app");
        await target.smokeRestored(canonicalHost);
        expect(audit).not.toHaveBeenCalled();
        await target.smoke(canonicalHost);
      }
      expect(audit).toHaveBeenCalledExactlyOnceWith({ appOrigin: "https://app.uredan.com" });
    } finally {
      audit.mockRestore();
    }
  });

  it("restores both aliases when MCP initialization fails after promotion", async () => {
    const app = project();
    const web = project();
    app.smoke.mockRejectedValueOnce(new mcpReadiness.PublicMcpReadinessError("MCP HTTP 500"));

    await expect(
      promoteCoordinated({
        app,
        previousApp: { id: "previous-app" },
        previousWeb: { id: "previous-web" },
        stagedApp: { id: "staged-app" },
        stagedWeb: { id: "staged-web" },
        web
      })
    ).rejects.toThrow("MCP HTTP 500");

    expect(app.rollback).toHaveBeenCalledWith({ id: "previous-app" });
    expect(web.rollback).toHaveBeenCalledWith({ id: "previous-web" });
    expect(app.smokeRestored).toHaveBeenCalledWith(app.canonicalHost);
    expect(web.smokeRestored).toHaveBeenCalledWith(web.canonicalHost);
  });

  it("rolls both projects back when cross-project promotion fails", async () => {
    const app = project();
    const web = project({ failDeploymentId: "staged-web" });

    await expect(
      promoteCoordinated({
        app,
        previousApp: { id: "previous-app", url: "https://previous-app.example" },
        previousWeb: { id: "previous-web", url: "https://previous-web.example" },
        stagedApp: { id: "staged-app", url: "https://staged-app.example" },
        stagedWeb: { id: "staged-web", url: "https://staged.example" },
        web
      })
    ).rejects.toThrow("promotion failed");

    expect(app.promote).toHaveBeenCalledWith({
      id: "staged-app",
      url: "https://staged-app.example"
    });
    expect(web.promote).toHaveBeenCalledWith({
      id: "staged-web",
      url: "https://staged.example"
    });
    expect(app.rollback).toHaveBeenCalledWith({
      id: "previous-app",
      url: "https://previous-app.example"
    });
    expect(web.rollback).toHaveBeenCalledWith({
      id: "previous-web",
      url: "https://previous-web.example"
    });
    expect(app.assertCanonical).toHaveBeenLastCalledWith("previous-app");
    expect(web.assertCanonical).toHaveBeenLastCalledWith("previous-web");
  });

  it("does not submit a rollback for a project whose promotion never started", async () => {
    const app = project({ failDeploymentId: "staged-app" });
    const web = project();

    await expect(
      promoteCoordinated({
        app,
        previousApp: { id: "previous-app", url: "https://previous-app.example" },
        previousWeb: { id: "previous-web", url: "https://previous-web.example" },
        stagedApp: { id: "staged-app", url: "https://staged-app.example" },
        stagedWeb: { id: "staged-web", url: "https://staged-web.example" },
        web
      })
    ).rejects.toThrow("promotion failed");

    expect(app.rollback).toHaveBeenCalledOnce();
    expect(web.promote).not.toHaveBeenCalled();
    expect(web.rollback).not.toHaveBeenCalled();
    expect(web.assertCanonical).toHaveBeenCalledWith("previous-web");
  });

  it("restores the app when main changes before website promotion", async () => {
    const app = project();
    const web = project();
    const assertFresh = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new ReleaseError("superseded"));

    await expect(
      promoteCoordinated({
        app,
        assertFresh,
        previousApp: { id: "previous-app", url: "https://previous-app.example" },
        previousWeb: { id: "previous-web", url: "https://previous-web.example" },
        stagedApp: { id: "staged-app", url: "https://staged-app.example" },
        stagedWeb: { id: "staged-web", url: "https://staged-web.example" },
        web
      })
    ).rejects.toThrow("superseded");

    expect(app.rollback).toHaveBeenCalledWith({
      id: "previous-app",
      url: "https://previous-app.example"
    });
    expect(web.promote).not.toHaveBeenCalled();
    expect(web.rollback).not.toHaveBeenCalled();
  });

  it("refuses promotion if either recorded rollback target changed during staging", async () => {
    const app = project();
    const web = project();
    app.assertCanonical.mockRejectedValueOnce(new ReleaseError("rollback target changed"));

    await expect(
      promoteCoordinated({
        app,
        previousApp: { id: "previous-app", url: "https://previous-app.example" },
        previousWeb: { id: "previous-web", url: "https://previous-web.example" },
        stagedApp: { id: "staged-app", url: "https://staged-app.example" },
        stagedWeb: { id: "staged-web", url: "https://staged-web.example" },
        web
      })
    ).rejects.toThrow("rollback target changed");

    expect(app.promote).not.toHaveBeenCalled();
    expect(web.promote).not.toHaveBeenCalled();
    expect(app.rollback).not.toHaveBeenCalled();
    expect(web.rollback).not.toHaveBeenCalled();
  });
});
