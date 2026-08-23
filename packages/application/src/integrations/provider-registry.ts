import {
  parseIntegrationProviderManifest,
  type ReadonlyIntegrationProviderManifest
} from "./provider-manifest";
import { githubProviderManifestV1 } from "./provider-manifests/github-v1";
import { googleCalendarProviderManifestV1 } from "./provider-manifests/google-calendar-v1";

export interface IntegrationProviderRegistry {
  readonly manifests: readonly ReadonlyIntegrationProviderManifest[];
  getExact(provider: string, manifestVersion: number): ReadonlyIntegrationProviderManifest | null;
}

export function createIntegrationProviderRegistry(
  inputs: readonly unknown[]
): IntegrationProviderRegistry {
  const manifests = inputs.map(parseIntegrationProviderManifest);
  const byExactVersion = new Map<string, ReadonlyIntegrationProviderManifest>();
  for (const manifest of manifests) {
    const key = `${manifest.provider}\u0000${manifest.manifestVersion}`;
    if (byExactVersion.has(key)) {
      throw new Error(
        `Integration provider manifest ${manifest.provider} v${manifest.manifestVersion} is duplicated.`
      );
    }
    byExactVersion.set(key, manifest);
  }

  return Object.freeze({
    manifests: Object.freeze([...manifests]),
    getExact(provider: string, manifestVersion: number) {
      return byExactVersion.get(`${provider}\u0000${manifestVersion}`) ?? null;
    }
  });
}

export const integrationProviderRegistry = createIntegrationProviderRegistry([
  githubProviderManifestV1,
  googleCalendarProviderManifestV1
]);
