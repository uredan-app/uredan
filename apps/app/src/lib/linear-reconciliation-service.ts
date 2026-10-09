import { isDeepStrictEqual } from "node:util";
import {
  createLinearReconciliationApplication,
  integrationProviderRegistry,
  linearProviderManifestV1,
  type IntegrationProviderRegistry
} from "@uredan/application";
import {
  createLinearReconciliationRepository,
  type LinearReconciliationRepository
} from "@uredan/db";
import { z } from "zod";
import {
  resolveLinearIntegrationConfig,
  type LinearIntegrationEnvironment
} from "./linear-integration-config";
import { createLinearObservationService } from "./linear-observation-service";

export function createLinearReconciliationService(
  dependencies: {
    environment?: LinearIntegrationEnvironment;
    registry?: IntegrationProviderRegistry;
    repository?: Pick<LinearReconciliationRepository, "claimDueConnections" | "backlog">;
    observation?: Pick<ReturnType<typeof createLinearObservationService>, "refreshScheduled">;
  } = {}
) {
  const environment = dependencies.environment ?? process.env;
  const registry = dependencies.registry ?? integrationProviderRegistry;
  let repository = dependencies.repository;
  let observation = dependencies.observation;
  let cohort: string[] = [];
  return createLinearReconciliationApplication({
    configured() {
      if (
        environment.UREDAN_LINEAR_ENABLED !== "true" ||
        environment.UREDAN_WORK_SOURCES_ENABLED !== "true" ||
        !isDeepStrictEqual(registry.getExact("linear", 1), linearProviderManifestV1)
      )
        return false;
      resolveLinearIntegrationConfig(environment);
      cohort = z
        .array(z.uuid().transform((value) => value.toLowerCase()))
        .min(1)
        .max(25)
        .refine((ids) => new Set(ids).size === ids.length)
        .parse(
          environment.UREDAN_LINEAR_ROLLOUT_OWNER_IDS?.split(",").map((value) => value.trim()) ?? []
        );
      return true;
    },
    claimDueConnections(limit) {
      return (repository ??= createLinearReconciliationRepository()).claimDueConnections(
        cohort,
        limit
      );
    },
    refresh(owner, connection) {
      return (observation ??= createLinearObservationService({
        environment,
        registry
      })).refreshScheduled(owner, connection);
    },
    backlog() {
      return (repository ??= createLinearReconciliationRepository()).backlog(cohort);
    }
  });
}
