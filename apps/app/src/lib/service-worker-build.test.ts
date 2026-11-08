import { describe, expect, it } from "vitest";

import { resolveServiceWorkerBuildId } from "../../next.config";
import {
  isServiceWorkerBuildId,
  serviceWorkerBuildFromScriptUrl,
  serviceWorkerScriptUrl
} from "./service-worker-build";

describe("service worker build stamp", () => {
  it("prefers the Vercel deployment, then the commit, then a local build", () => {
    expect(
      resolveServiceWorkerBuildId({
        VERCEL_DEPLOYMENT_ID: "dpl_abc123",
        VERCEL_GIT_COMMIT_SHA: "a".repeat(40),
        GITHUB_SHA: "b".repeat(40)
      } as unknown as NodeJS.ProcessEnv)
    ).toBe("dpl_abc123");
    expect(
      resolveServiceWorkerBuildId({
        VERCEL_GIT_COMMIT_SHA: "a".repeat(40),
        GITHUB_SHA: "b".repeat(40)
      } as unknown as NodeJS.ProcessEnv)
    ).toBe("a".repeat(40));
    expect(
      resolveServiceWorkerBuildId({ GITHUB_SHA: "b".repeat(40) } as unknown as NodeJS.ProcessEnv)
    ).toBe("b".repeat(40));
    expect(resolveServiceWorkerBuildId({} as NodeJS.ProcessEnv)).toBe("local");
  });

  it("ignores values that are unsafe in a script URL or header", () => {
    expect(
      resolveServiceWorkerBuildId({
        VERCEL_DEPLOYMENT_ID: "dpl abc/../x",
        GITHUB_SHA: "c".repeat(40)
      } as unknown as NodeJS.ProcessEnv)
    ).toBe("c".repeat(40));
    expect(isServiceWorkerBuildId("x".repeat(81))).toBe(false);
    expect(isServiceWorkerBuildId("dpl_ok-1.2")).toBe(true);
  });

  it("round-trips the build through the registered script URL", () => {
    const scriptUrl = serviceWorkerScriptUrl("dpl_abc123");
    expect(scriptUrl).toBe("/sw.js?build=dpl_abc123");
    expect(serviceWorkerBuildFromScriptUrl(`https://app.uredan.com${scriptUrl}`)).toBe(
      "dpl_abc123"
    );
    expect(serviceWorkerBuildFromScriptUrl("https://app.uredan.com/sw.js")).toBeNull();
    expect(serviceWorkerBuildFromScriptUrl(undefined)).toBeNull();
  });
});
