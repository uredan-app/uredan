import {
  parseIntegrationProviderManifest,
  type ReadonlyIntegrationProviderManifest
} from "./provider-manifest";
import { githubProviderManifestV1 } from "./provider-manifests/github-v1";
import { githubProviderManifestV2 } from "./provider-manifests/github-v2";
import { gmailProviderManifestV1 } from "./provider-manifests/gmail-v1";
import { googleCalendarProviderManifestV1 } from "./provider-manifests/google-calendar-v1";
import { linearProviderManifestV1 } from "./provider-manifests/linear-v1";

export interface IntegrationProviderRegistry {
  readonly manifests: readonly ReadonlyIntegrationProviderManifest[];
  getExact(provider: string, manifestVersion: number): ReadonlyIntegrationProviderManifest | null;
}

export const integrationProviderRegistryErrorCodes = [
  "duplicate_manifest_version",
  "initial_manifest_version_missing",
  "manifest_version_gap"
] as const;

export type IntegrationProviderRegistryErrorCode =
  (typeof integrationProviderRegistryErrorCodes)[number];

export class IntegrationProviderRegistryError extends Error {
  readonly code: IntegrationProviderRegistryErrorCode;

  constructor(code: IntegrationProviderRegistryErrorCode) {
    super("Integration provider registry construction failed.");
    this.name = "IntegrationProviderRegistryError";
    this.code = code;
  }
}

function compareManifests(
  left: ReadonlyIntegrationProviderManifest,
  right: ReadonlyIntegrationProviderManifest
): number {
  if (left.provider !== right.provider) return left.provider < right.provider ? -1 : 1;
  if (left.manifestVersion === right.manifestVersion) return 0;
  return left.manifestVersion < right.manifestVersion ? -1 : 1;
}

function fail(code: IntegrationProviderRegistryErrorCode): never {
  throw new IntegrationProviderRegistryError(code);
}

export function createIntegrationProviderRegistry(
  inputs: readonly unknown[]
): IntegrationProviderRegistry {
  const manifests = inputs.map(parseIntegrationProviderManifest).sort(compareManifests);
  const byProvider = new Map<string, Map<number, ReadonlyIntegrationProviderManifest>>();
  for (const manifest of manifests) {
    const versions = byProvider.get(manifest.provider) ?? new Map();
    if (versions.has(manifest.manifestVersion)) fail("duplicate_manifest_version");
    versions.set(manifest.manifestVersion, manifest);
    byProvider.set(manifest.provider, versions);
  }

  let currentProvider: string | null = null;
  let previousVersion = 0;
  for (const manifest of manifests) {
    if (manifest.provider !== currentProvider) {
      currentProvider = manifest.provider;
      previousVersion = 0;
      if (manifest.manifestVersion !== 1) fail("initial_manifest_version_missing");
    } else if (manifest.manifestVersion !== previousVersion + 1) {
      fail("manifest_version_gap");
    }
    previousVersion = manifest.manifestVersion;
  }

  return Object.freeze({
    manifests: Object.freeze([...manifests]),
    getExact(provider: string, manifestVersion: number) {
      return byProvider.get(provider)?.get(manifestVersion) ?? null;
    }
  });
}

export const integrationProviderRegistry = createIntegrationProviderRegistry([
  gmailProviderManifestV1,
  githubProviderManifestV1,
  githubProviderManifestV2,
  googleCalendarProviderManifestV1,
  linearProviderManifestV1
]);
