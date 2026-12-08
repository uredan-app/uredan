import type { BuildOptions, BuildResult } from "esbuild";

export declare const serviceWorkerEntry: string;
export declare const serviceWorkerOutput: string;
export declare function serviceWorkerBuildOptions(overrides?: BuildOptions): BuildOptions;
export declare function buildServiceWorker<Options extends BuildOptions>(
  overrides?: Options
): Promise<BuildResult<Options & ReturnType<typeof serviceWorkerBuildOptions>>>;
