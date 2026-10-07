import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, expect, it } from "vitest";

const runner = fileURLToPath(new URL("./run-e2e.mjs", import.meta.url));
const directories = [];

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true });
});

function invoke(overrides = {}, args = []) {
  const directory = mkdtempSync(join(tmpdir(), "uredan-e2e-runner-"));
  directories.push(directory);
  const receipt = join(directory, "receipt.jsonl");
  writeFileSync(
    join(directory, "pnpm"),
    `#!/usr/bin/env node
import { appendFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(process.env.FIXTURE_RECEIPT, JSON.stringify({
  args,
  app: process.env.NEXT_PUBLIC_APP_URL,
  web: process.env.NEXT_PUBLIC_WEB_URL,
  metadata: process.env.UREDAN_E2E_WEB_METADATA_URL,
  auth: process.env.UREDAN_AUTH_MODE,
  billing: process.env.UREDAN_BILLING_MODE,
  mcp: process.env.UREDAN_MCP_ENABLED,
  vercel: process.env.VERCEL_ENV ?? null
}) + "\\n");
if (args[0] === "build:products") process.exit(Number(process.env.FIXTURE_BUILD_EXIT ?? "0"));
`,
    { mode: 0o755 }
  );
  const result = spawnSync(process.execPath, [runner, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${directory}:${process.env.PATH}`,
      FIXTURE_RECEIPT: receipt,
      UREDAN_E2E_APP_PORT: "13400",
      UREDAN_E2E_WEB_PORT: "13401",
      UREDAN_E2E_SERVER_MODE: "production",
      VERCEL_ENV: "preview",
      UREDAN_AUTH_MODE: "live",
      UREDAN_BILLING_MODE: "live",
      UREDAN_MCP_ENABLED: "true",
      UREDAN_E2E_WEB_METADATA_URL: "https://stale.invalid",
      ...overrides
    }
  });
  let calls = [];
  if (result.status === 0 || overrides.FIXTURE_BUILD_EXIT) {
    calls = readFileSync(receipt, "utf8").trim().split("\n").map(JSON.parse);
  }
  return { ...result, calls };
}

it("builds and tests matching loopback origins without Preview migrations or live adapters", () => {
  const result = invoke({}, ["--grep", "privacy|alpha"]);
  expect(result.status).toBe(0);
  expect(result.calls).toHaveLength(2);
  expect(result.calls[0].args).toEqual(["build:products"]);
  expect(result.calls[1].args).toEqual([
    "--filter",
    "@uredan/app",
    "exec",
    "playwright",
    "test",
    "--workers=1",
    "--grep",
    "privacy|alpha"
  ]);
  for (const call of result.calls) {
    expect(call).toMatchObject({
      app: "http://localhost:13400",
      web: "http://localhost:13401",
      metadata: "http://localhost:13401",
      auth: "mock",
      billing: "mock",
      mcp: "false",
      vercel: null
    });
  }
});

it("stops before browser execution when the product build fails", () => {
  const result = invoke({ FIXTURE_BUILD_EXIT: "7" });
  expect(result.status).toBe(7);
  expect(result.calls).toHaveLength(1);
});

it("rejects an invalid port before any build or browser command", () => {
  const result = invoke({ UREDAN_E2E_APP_PORT: "65536" });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("UREDAN_E2E_APP_PORT must be a TCP port");
  expect(result.calls).toEqual([]);
});
