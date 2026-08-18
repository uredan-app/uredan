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
  if (process.env.UREDAN_PREVIEW_DATABASE_ISOLATED !== "true") {
    throw new Error(
      "Preview migrations are disabled. Require the Vercel Neon resource, enable its Preview deployment branch, verify the child branch in Neon, then set UREDAN_PREVIEW_DATABASE_ISOLATED=true for Preview only."
    );
  }

  run("pnpm", ["--filter", "@uredan/db", "db:verify-auth"]);
  run("pnpm", ["--filter", "@uredan/db", "db:migrate"]);
}

run("next", ["build"]);
