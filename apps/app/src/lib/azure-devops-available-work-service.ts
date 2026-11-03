import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import {
  ApplicationError,
  azureDevOpsAvailableListV1InputSchema,
  azureDevOpsAvailableListV1OutputSchema,
  type AzureDevOpsAvailableListV1Input,
  type AzureDevOpsAvailableListV1Output
} from "@uredan/application";
import {
  AzureDevOpsWorkError,
  createAzureDevOpsWorkRepository,
  type AzureDevOpsWorkRepository
} from "@uredan/db";
import { z } from "zod";

import {
  resolveAzureDevOpsIntegrationConfig,
  resolveAzureDevOpsRolloutState,
  type AzureDevOpsIntegrationEnvironment
} from "./azure-devops-integration-config";
import type { WorkSourceSecretKeyring } from "./work-source-secret-envelope";

const CURSOR_LIFETIME_MILLISECONDS = 10 * 60_000;
const CLOCK_SKEW_MILLISECONDS = 60_000;

const cursorPayloadSchema = z
  .object({
    queryDigest: z.string().regex(/^[a-f0-9]{64}$/),
    snapshot: z.string().regex(/^[a-f0-9]{64}$/),
    position: z.object({ at: z.iso.datetime({ offset: true }), id: z.uuid() }).strict(),
    expiresAt: z.number().int().positive()
  })
  .strict();
type CursorPayload = z.output<typeof cursorPayloadSchema>;

function mac(key: Buffer, owner: string, version: string, body: string): Buffer {
  return createHmac("sha256", key)
    .update(`uredan-azure-devops-available-cursor-v1\0${owner}\0${version}\0${body}`)
    .digest();
}

/** Owner-bound, expiring pagination cursor. It signs only a query digest,
 * snapshot fence, and keyset position; no provider content or identity. */
export function createAzureDevOpsAvailableCursors(
  keyring: WorkSourceSecretKeyring,
  now: () => Date = () => new Date()
) {
  return {
    seal(owner: string, payload: Omit<CursorPayload, "expiresAt">, expiresAt?: number): string {
      const version = keyring.activeKeyVersion;
      const key = keyring.keys.get(version);
      if (!key || key.length !== 32) throw new Error("Azure DevOps cursor key unavailable.");
      const body = Buffer.from(
        JSON.stringify({
          ...payload,
          expiresAt: expiresAt ?? now().getTime() + CURSOR_LIFETIME_MILLISECONDS
        })
      ).toString("base64url");
      return `${version}.${body}.${mac(key, owner.toLowerCase(), version, body).toString("base64url")}`;
    },
    open(owner: string, token: string): CursorPayload {
      const parts = token.split(".");
      const signature = parts.pop();
      const body = parts.pop();
      const version = parts.join(".");
      const key = keyring.keys.get(version);
      if (!key || !body || !signature || !/^[A-Za-z0-9_-]+$/.test(body + signature))
        throw new Error("Azure DevOps cursor invalid.");
      const actual = Buffer.from(signature, "base64url");
      const expected = mac(key, owner.toLowerCase(), version, body);
      if (
        actual.length !== expected.length ||
        actual.toString("base64url") !== signature ||
        !timingSafeEqual(actual, expected)
      )
        throw new Error("Azure DevOps cursor invalid.");
      const payload = cursorPayloadSchema.parse(
        JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(body, "base64url")))
      );
      const current = now().getTime();
      // The signed deadline is never extended across pages.
      if (
        payload.expiresAt <= current ||
        payload.expiresAt > current + CURSOR_LIFETIME_MILLISECONDS + CLOCK_SKEW_MILLISECONDS
      )
        throw new Error("Azure DevOps cursor expired.");
      return payload;
    }
  };
}

type Dependencies = {
  repository?: Pick<AzureDevOpsWorkRepository, "list" | "facets">;
  environment?: AzureDevOpsIntegrationEnvironment;
  now?: () => Date;
};

export function createAzureDevOpsAvailableWorkService(dependencies: Dependencies = {}) {
  const environment = dependencies.environment ?? process.env;
  const now = dependencies.now ?? (() => new Date());
  let repository = dependencies.repository;

  function enabledKinds(owner: string): Array<"work_item" | "pull_request"> {
    const unavailable = new ApplicationError(
      "UNAVAILABLE",
      "External work is temporarily unavailable."
    );
    if (!resolveAzureDevOpsRolloutState(environment, owner).available) throw unavailable;
    const config = resolveAzureDevOpsIntegrationConfig(environment);
    const kinds = [
      ...(config.boardsEnabled ? (["work_item"] as const) : []),
      ...(config.reposEnabled ? (["pull_request"] as const) : [])
    ];
    if (!kinds.length || !config.secrets) throw unavailable;
    return kinds;
  }

  return {
    async list(
      owner: string,
      inputValue: AzureDevOpsAvailableListV1Input
    ): Promise<AzureDevOpsAvailableListV1Output> {
      const allowedItemKinds = enabledKinds(owner);
      const input = azureDevOpsAvailableListV1InputSchema.parse(inputValue);
      const keyring = resolveAzureDevOpsIntegrationConfig(environment).secrets!.identityKeys;
      const cursors = createAzureDevOpsAvailableCursors(keyring, now);
      const { cursor, provider: _provider, ...query } = input;
      const queryDigest = createHash("sha256")
        .update(JSON.stringify(["azure-devops-available-v1", query, allowedItemKinds]))
        .digest("hex");
      let continuation: CursorPayload | undefined;
      if (cursor) {
        try {
          continuation = cursors.open(owner, cursor);
          if (continuation.queryDigest !== queryDigest) throw new Error();
        } catch {
          throw new ApplicationError("CONFLICT", "Available work changed. Reload and try again.");
        }
      }
      // Filtering a direction whose kill switch is off is unavailable, not a
      // misleadingly empty result.
      if (query.itemKind && !allowedItemKinds.includes(query.itemKind)) {
        throw new ApplicationError("UNAVAILABLE", "External work is temporarily unavailable.");
      }
      repository ??= createAzureDevOpsWorkRepository();
      try {
        const facets = await repository.facets(owner, allowedItemKinds);
        const page = await repository.list(owner, {
          ...query,
          allowedItemKinds,
          ...(continuation
            ? { position: continuation.position, expectedSnapshot: continuation.snapshot }
            : {})
        });
        enabledKinds(owner);
        const { sourcesConfigured, ...facetValues } = facets;
        return azureDevOpsAvailableListV1OutputSchema.parse({
          provider: "azure_devops",
          sourcesConfigured,
          facets: { ...facetValues, itemKinds: allowedItemKinds },
          nextCursor: page.nextPosition
            ? cursors.seal(
                owner,
                { queryDigest, snapshot: page.snapshot, position: page.nextPosition },
                continuation?.expiresAt
              )
            : null,
          items: page.items.map((item) => ({
            id: item.id,
            provider: "azure_devops",
            itemKind: item.itemKind,
            title: item.title,
            number: item.number,
            typeLabel: item.typeLabel,
            state: { label: item.stateLabel, category: item.stateCategory },
            draft: item.lifecycleState === "draft",
            relationship: item.relationship,
            organization: item.organization,
            project: item.project,
            repository: item.repository,
            accountLabels: item.accountLabels,
            externalUrl: item.externalUrl,
            providerUpdatedAt: item.providerUpdatedAt?.toISOString() ?? null,
            lastConfirmedAt: item.lastConfirmedAt.toISOString(),
            stale: item.stale
          }))
        });
      } catch (error) {
        if (error instanceof AzureDevOpsWorkError)
          throw new ApplicationError(
            error.code === "invalid_input" ? "INVALID_INPUT" : "CONFLICT",
            "Available work changed. Reload and try again."
          );
        throw error;
      }
    }
  };
}
