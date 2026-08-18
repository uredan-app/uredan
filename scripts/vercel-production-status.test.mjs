import { describe, expect, it, vi } from "vitest";

import {
  exactProductionBuildsReady,
  PRODUCTION_VERCEL_CONTEXTS
} from "./vercel-production-status.mjs";

const repository = "uredan-app/uredan";
const sha = "a".repeat(40);

function jsonResponse(statuses) {
  return {
    json: async () => ({ statuses }),
    ok: true,
    status: 200
  };
}

function commitStatus(context, state, id) {
  return {
    context,
    id,
    state,
    updated_at: `2026-08-18T00:00:0${id}Z`
  };
}

describe("Vercel Production commit statuses", () => {
  it("is ready only after both exact-SHA project statuses succeed", async () => {
    const pendingRequest = vi.fn(async () =>
      jsonResponse([commitStatus(PRODUCTION_VERCEL_CONTEXTS[0], "success", 1)])
    );
    await expect(
      exactProductionBuildsReady({
        repository,
        request: pendingRequest,
        sha,
        token: "test-token"
      })
    ).resolves.toMatchObject({ ready: false });

    const readyRequest = vi.fn(async () =>
      jsonResponse([
        commitStatus(PRODUCTION_VERCEL_CONTEXTS[0], "success", 1),
        commitStatus(PRODUCTION_VERCEL_CONTEXTS[1], "success", 2)
      ])
    );
    await expect(
      exactProductionBuildsReady({
        repository,
        request: readyRequest,
        sha,
        token: "test-token"
      })
    ).resolves.toMatchObject({ ready: true });
  });

  it("fails closed when either project reports a terminal failure", async () => {
    const request = vi.fn(async () =>
      jsonResponse([
        commitStatus(PRODUCTION_VERCEL_CONTEXTS[0], "success", 1),
        commitStatus(PRODUCTION_VERCEL_CONTEXTS[1], "failure", 2)
      ])
    );

    await expect(
      exactProductionBuildsReady({ repository, request, sha, token: "test-token" })
    ).rejects.toThrow("Vercel Production status failed: Vercel – uredan-web (failure).");
  });
});
