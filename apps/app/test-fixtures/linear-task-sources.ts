import type { LinearTaskIntegrationSource } from "../src/lib/task-integration-sources-client";
import { linearAvailableFixture, linearAvailableIds } from "./linear-available";

export function linearTaskSourceFixture(
  resourceKind: "issue" | "project" = "issue"
): LinearTaskIntegrationSource {
  const item = linearAvailableFixture().items.find((item) => item.itemKind === resourceKind)!;
  return {
    kind: "linear",
    linkId: linearAvailableIds.link,
    resourceKind,
    title: item.title,
    identifier: item.identifier,
    workspaceName: item.workspace.name,
    accountLabels: ["owner@example.test", "work@example.test"],
    externalHref: item.externalUrl,
    connectionState: "connected",
    sourceState: "available",
    relationshipMode: "created_from",
    capturedAt: "2026-10-09T03:00:00.000Z",
    lastConfirmedAt: "2026-10-09T04:00:00.000Z",
    linkVersion: 1
  };
}
