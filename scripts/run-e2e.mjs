import { spawnSync } from "node:child_process";

function testPort(name, fallback) {
  const value = process.env[name] ?? fallback;
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65_535) {
    throw new Error(`${name} must be a TCP port between 1 and 65535.`);
  }
  return String(Number(value));
}

const appPort = testPort("UREDAN_E2E_APP_PORT", "3000");
const webPort = testPort("UREDAN_E2E_WEB_PORT", "3001");
const environment = {
  ...process.env,
  NEXT_PUBLIC_APP_URL: `http://localhost:${appPort}`,
  NEXT_PUBLIC_WEB_URL: `http://localhost:${webPort}`,
  UREDAN_E2E_WEB_METADATA_URL: `http://localhost:${webPort}`,
  UREDAN_AUTH_MODE: "mock",
  UREDAN_BILLING_MODE: "mock",
  UREDAN_MCP_ENABLED: "false"
};

// Local browser builds must never enter Vercel's Preview migration path.
delete environment.VERCEL_ENV;

function run(args) {
  const result = spawnSync("pnpm", args, { env: environment, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (environment.UREDAN_E2E_SERVER_MODE !== "development") run(["build:products"]);
run([
  "--filter",
  "@uredan/app",
  "exec",
  "playwright",
  "test",
  "--workers=1",
  ...process.argv.slice(2)
]);
