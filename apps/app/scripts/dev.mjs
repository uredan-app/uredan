// `next dev` with the service worker (ADR 0057, "Bundling"). `public/sw.js` is a build output
// that is not tracked in Git, so this builds it first and rebuilds it on every change to the
// worker's sources, then runs `next dev` with the given arguments (default `--port 3000`).
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { watchServiceWorker } from "./build-service-worker.mjs";

const args = process.argv.slice(2);
const nextArgs = args.length > 0 ? args : ["--port", "3000"];
const nextBin = createRequire(import.meta.url).resolve("next/dist/bin/next");

const worker = await watchServiceWorker();
const next = spawn(process.execPath, [nextBin, "dev", ...nextArgs], { stdio: "inherit" });

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => next.kill(signal));
}
next.on("exit", async (code, signal) => {
  await worker.dispose();
  process.exit(code ?? (signal ? 1 : 0));
});
