import type { WorkSourceRepository } from "@uredan/db";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createWorkSourceProjectionPort } from "./work-source-application-server";

const allowedOwnerId = "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6";
const excludedOwnerId = "c11df663-f531-4d6d-abd9-65d3301b5321";

function enableOwnerRollout() {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
  vi.stubEnv("UREDAN_WORK_SOURCES_ENABLED", "true");
  vi.stubEnv("UREDAN_GITHUB_ENABLED", "true");
  vi.stubEnv("UREDAN_GITHUB_MODE", "mock");
  vi.stubEnv("UREDAN_GITHUB_ROLLOUT_OWNER_IDS", allowedOwnerId);
  vi.stubEnv("UREDAN_WORK_SOURCES_CREDENTIAL_ACTIVE_KEY", "sha256-8OOLgw69ilBmFezR");
  vi.stubEnv(
    "UREDAN_WORK_SOURCES_CREDENTIAL_KEYS",
    JSON.stringify({
      "sha256-8OOLgw69ilBmFezR": Buffer.alloc(32, 11).toString("base64url")
    })
  );
  vi.stubEnv("UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY", "sha256-ln6-NZYdlASzk1R7");
  vi.stubEnv(
    "UREDAN_WORK_SOURCES_IDENTITY_KEYS",
    JSON.stringify({
      "sha256-ln6-NZYdlASzk1R7": Buffer.alloc(32, 13).toString("base64url")
    })
  );
}

describe("work-source application rollout", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("rejects available-work reads outside the explicit owner cohort", async () => {
    enableOwnerRollout();
    const listAvailable = vi.fn();
    const repository = {
      listAvailable,
      hasUsableConnection: vi.fn()
    } as unknown as WorkSourceRepository;

    await expect(
      createWorkSourceProjectionPort(repository).listAvailable(excludedOwnerId, { pageSize: 25 })
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });
    expect(listAvailable).not.toHaveBeenCalled();
  });
});
