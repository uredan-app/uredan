// Bundles the service worker (ADR 0057, "Bundling") from `src/service-worker/` into the
// generated, untracked `public/sw.js`. The app's production build runs this before `next build`,
// `scripts/dev.mjs` watches it during `next dev`, and tests bundle the same source in memory with
// `write: false`.
//
// The output is a classic script (an IIFE): browsers that run Uredan without module service
// workers keep their worker, and `/sw.js?build=<id>` versions it with the app as before.
import { build, context as esbuildContext } from "esbuild";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const serviceWorkerEntry = fileURLToPath(
  new URL("../src/service-worker/worker.js", import.meta.url)
);
export const serviceWorkerOutput = fileURLToPath(new URL("../public/sw.js", import.meta.url));
const backgroundSyncConfig = fileURLToPath(
  new URL("../src/lib/background-sync-config.ts", import.meta.url)
);

/** The browsers Next.js 16 targets for client code. */
const TARGETS = ["chrome111", "edge111", "firefox111", "safari16.4"];

/**
 * The Background Sync rollout switch as the page sees it. esbuild does not inline a constant
 * across modules, so the worker reads it as a compile-time define: while the switch is off the
 * drain and the replica it loads are left out of `sw.js` entirely.
 */
export async function backgroundSyncEnabled() {
  const result = await build({
    entryPoints: [backgroundSyncConfig],
    bundle: true,
    format: "esm",
    platform: "neutral",
    write: false,
    logLevel: "silent"
  });
  const source = Buffer.from(result.outputFiles[0].text).toString("base64");
  const config = await import(`data:text/javascript;base64,${source}`);
  if (typeof config.PLANNER_BACKGROUND_SYNC_ENABLED !== "boolean") {
    throw new Error("PLANNER_BACKGROUND_SYNC_ENABLED must be a boolean.");
  }
  return config.PLANNER_BACKGROUND_SYNC_ENABLED;
}

/**
 * zod re-exports every locale as `z.locales` (`export * as locales`), which a bundle cannot
 * tree-shake: with the drain in, that alone was most of `sw.js`. The worker shows no validation
 * messages and zod configures English by default, so its zod gets a locales index with English
 * alone. Nothing else is replaced.
 */
export const englishZodLocalesOnly = {
  name: "uredan-english-zod-locales",
  setup(build) {
    build.onResolve({ filter: /^\.\.\/locales\/index\.js$/ }, (args) =>
      /[\\/]zod[\\/]v4[\\/](?:classic|core)[\\/]/.test(args.importer)
        ? { path: join(dirname(args.importer), "../locales/index.js"), namespace: "zod-locales" }
        : undefined
    );
    build.onLoad({ filter: /.*/, namespace: "zod-locales" }, (args) => ({
      contents: 'export { default as en } from "./en.js";',
      resolveDir: dirname(args.path),
      loader: "js"
    }));
  }
};

export async function serviceWorkerBuildOptions(overrides = {}) {
  const { define = {}, ...rest } = overrides;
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
    define: {
      "process.env.NODE_ENV": '"production"',
      "globalThis.__UREDAN_BACKGROUND_SYNC_ENABLED__": JSON.stringify(
        await backgroundSyncEnabled()
      ),
      ...define
    },
    plugins: [englishZodLocalesOnly],
    logLevel: "warning",
    ...rest
  };
}

export async function buildServiceWorker(overrides = {}) {
  return await build(await serviceWorkerBuildOptions(overrides));
}

/**
 * Builds `public/sw.js` and rebuilds it whenever a file it bundles changes, for `next dev`.
 * The rollout switch is read once: restart the dev server after changing it.
 */
export async function watchServiceWorker({ outfile = serviceWorkerOutput } = {}) {
  const context = await esbuildContext(await serviceWorkerBuildOptions({ outfile }));
  await context.rebuild();
  await context.watch();
  return context;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildServiceWorker({ outfile: serviceWorkerOutput });
}
