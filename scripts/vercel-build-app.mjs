import { spawnSync } from "node:child_process";

function run(command, args) {
  const result = spawnSync(command, args, {
    env: process.env,
    stdio: "inherit"
  });

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

if (process.env.VERCEL_ENV === "preview") {
  throw new Error("Vercel Preview deployments are disabled for Uredan.");
}

// The service worker is a build output (ADR 0057); `next build` publishes `public/sw.js`.
run("node", ["scripts/build-service-worker.mjs"]);
run("next", ["build"]);
