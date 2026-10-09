import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import {
  ApplicationError,
  integrationProviderRegistry,
  linearProviderManifestV1,
  linearAvailableListV3InputSchema,
  workSourceAvailableListV3OutputSchema,
  type IntegrationProviderRegistry,
  type LinearAvailableListV3Input
} from "@uredan/application";
import {
  createLinearAvailableWorkRepository,
  LinearAvailableWorkError,
  type LinearAvailableWorkRepository
} from "@uredan/db";

import {
  resolveLinearIntegrationConfig,
  resolveLinearRolloutState,
  type LinearIntegrationEnvironment
} from "./linear-integration-config";
import { createLinearWorkHandles } from "./linear-work-handles";

type Dependencies = {
  repository?: LinearAvailableWorkRepository;
  environment?: LinearIntegrationEnvironment;
  registry?: IntegrationProviderRegistry;
  now?: () => Date;
};
export function createLinearAvailableWorkService(dependencies: Dependencies = {}) {
  const environment = dependencies.environment ?? process.env;
  const registry = dependencies.registry ?? integrationProviderRegistry;
  const now = dependencies.now ?? (() => new Date());
  let repository = dependencies.repository;
  function active(owner: string) {
    if (
      !resolveLinearRolloutState(environment, owner).available ||
      !isDeepStrictEqual(registry.getExact("linear", 1), linearProviderManifestV1)
    )
      throw new ApplicationError("UNAVAILABLE", "External work is temporarily unavailable.");
  }
  return {
    async list(owner: string, inputValue: LinearAvailableListV3Input) {
      active(owner);
      const input = linearAvailableListV3InputSchema.parse(inputValue);
      const secrets = resolveLinearIntegrationConfig(environment).secrets;
      if (!secrets)
        throw new ApplicationError("UNAVAILABLE", "External work is temporarily unavailable.");
      const handles = createLinearWorkHandles(secrets.identityKeys, now);
      const { cursor, ...query } = input;
      const queryDigest = createHash("sha256").update(JSON.stringify(query)).digest("hex");
      let continuation: ReturnType<typeof handles.readCursor> | undefined;
      if (cursor) {
        try {
          continuation = handles.readCursor(owner, cursor);
          if (continuation.queryDigest !== queryDigest) throw new Error();
        } catch {
          throw new ApplicationError("CONFLICT", "Available work changed. Reload and try again.");
        }
      }
      try {
        repository ??= createLinearAvailableWorkRepository();
        const page = await repository.list(owner, {
          ...query,
          ...(continuation
            ? { position: continuation.position, expectedSnapshot: continuation.snapshot }
            : {})
        });
        active(owner);
        const output = workSourceAvailableListV3OutputSchema.parse({
          provider: "linear",
          sourcesConfigured: page.sourcesConfigured,
          facets: page.facets,
          nextCursor: page.nextPosition
            ? handles.cursor(
                owner,
                { queryDigest, snapshot: page.snapshot, position: page.nextPosition },
                continuation?.expiresAt
              )
            : null,
          items: page.items.map(({ id, resource, accountLabels, relationships, binding }) => ({
            id,
            provider: "linear",
            itemKind: resource.identity.resourceType,
            title: resource.title,
            identifier: resource.identifier,
            workspace: resource.workspace,
            teams: resource.teams,
            project: resource.project,
            parentIdentifier: resource.parentIdentifier,
            providerState: { name: resource.providerState.name, type: resource.providerState.type },
            relationships,
            priority: resource.priority,
            estimatePoints: resource.estimate,
            dueDate: resource.dueDate,
            startDate: resource.startDate,
            targetDate: resource.targetDate,
            archivedAt: resource.archivedAt,
            accountLabels,
            externalUrl: binding ? resource.externalUrl : null,
            providerUpdatedAt: resource.providerUpdatedAt,
            lastConfirmedAt: resource.lastConfirmedAt,
            stale: !binding,
            captureHandle: binding
              ? handles.capture(owner, binding, page.captureExpiresAt.getTime())
              : null
          }))
        });
        return output;
      } catch (error) {
        if (error instanceof LinearAvailableWorkError)
          throw new ApplicationError(
            error.code === "invalid_input" ? "INVALID_INPUT" : "CONFLICT",
            "Available work changed. Reload and try again."
          );
        throw error;
      }
    }
  };
}
