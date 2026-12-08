// Bundles the service worker (ADR 0057, "Bundling") from `src/service-worker/` into the
// generated, untracked `public/sw.js`. The app's production build runs this before `next build`;
// tests bundle the same source in memory with `write: false`.
//
// The output is a classic script (an IIFE): browsers that run Uredan without module service
// workers keep their worker, and `/sw.js?build=<id>` versions it with the app as before.
import { build } from "esbuild";
import { fileURLToPath, pathToFileURL } from "node:url";

export const serviceWorkerEntry = fileURLToPath(
  new URL("../src/service-worker/worker.js", import.meta.url)
);
export const serviceWorkerOutput = fileURLToPath(new URL("../public/sw.js", import.meta.url));

/** The browsers Next.js 16 targets for client code. */
const TARGETS = ["chrome111", "edge111", "firefox111", "safari16.4"];

export function serviceWorkerBuildOptions(overrides = {}) {
  return {
    entryPoints: [serviceWorkerEntry],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: TARGETS,
    // Like Next.js client bundles: minified, without a published source map.
    minify: true,
    legalComments: "none",
    charset: "utf8",
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "warning",
    ...overrides
  };
}

export async function buildServiceWorker(overrides = {}) {
  return await build(serviceWorkerBuildOptions(overrides));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildServiceWorker({ outfile: serviceWorkerOutput });
}
