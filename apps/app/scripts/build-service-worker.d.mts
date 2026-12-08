import type { BuildContext, BuildOptions, BuildResult } from "esbuild";

export declare const serviceWorkerEntry: string;
export declare const serviceWorkerOutput: string;
export declare function backgroundSyncEnabled(): Promise<boolean>;
export declare function serviceWorkerBuildOptions(overrides?: BuildOptions): Promise<BuildOptions>;
export declare function buildServiceWorker<Options extends BuildOptions>(
  overrides?: Options
): Promise<BuildResult<Options & BuildOptions>>;
export declare function watchServiceWorker(options?: { outfile?: string }): Promise<BuildContext>;
