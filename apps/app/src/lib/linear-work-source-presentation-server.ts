import "server-only";
import { isDeepStrictEqual } from "node:util";
import {
  integrationProviderRegistry,
  linearProviderManifestV1,
  type IntegrationProviderRegistry
} from "@uredan/application";
import {
  resolveLinearRolloutState,
  type LinearIntegrationEnvironment
} from "./linear-integration-config";

/** Presentation eligibility only; the application rechecks authority on every request. */
export function linearWorkSourceAvailableForOwner(
  ownerId: string,
  environment: LinearIntegrationEnvironment = process.env,
  registry: IntegrationProviderRegistry = integrationProviderRegistry
): boolean {
  if (typeof ownerId !== "string" || !ownerId) return false;
  return (
    resolveLinearRolloutState(environment, ownerId).available &&
    isDeepStrictEqual(registry.getExact("linear", 1), linearProviderManifestV1)
  );
}
