import { createHash } from "node:crypto";

import {
  ApplicationError,
  workItemCreateTaskV3InputSchema,
  workItemCreateTaskV3OutputSchema,
  type WorkItemCreateTaskV3Input,
  type WorkItemCreateTaskV3Output
} from "@uredan/application";
import {
  createProfileRepository,
  createTaskRepository,
  TaskConflictError,
  type TaskRepository
} from "@uredan/db";
import { z } from "zod";

import {
  resolveAzureDevOpsIntegrationConfig,
  resolveAzureDevOpsRolloutState,
  type AzureDevOpsIntegrationEnvironment
} from "./azure-devops-integration-config";
import { annotateRouteTelemetry } from "./route-telemetry";
import { workSourceTaskDestinationMetadata } from "./work-source-task-destination";
import { dateInTimeZone } from "./zoned-date";

type AzureInput = Extract<WorkItemCreateTaskV3Input, { provider: "azure_devops" }>;

function digest(input: AzureInput): string {
  function sort(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(sort);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => [key, sort(entry)])
    );
  }
  return createHash("sha256")
    .update(JSON.stringify(sort({ version: 3, ...input })))
    .digest("hex");
}

type Dependencies = {
  environment?: AzureDevOpsIntegrationEnvironment;
  tasks?: Pick<
    TaskRepository,
    "getAzureDevOpsTaskCaptureReceipt" | "createFromAzureDevOpsWorkItem"
  >;
  profiles?: Pick<ReturnType<typeof createProfileRepository>, "get">;
  now?: () => Date;
};

/**
 * Explicit capture of one freshly confirmed Azure DevOps item. The server
 * transaction is the only authority; Azure DevOps is never contacted, and a
 * stale or kill-switched source returns the Available work reload state.
 */
export function createAzureDevOpsCaptureService(dependencies: Dependencies = {}) {
  const environment = dependencies.environment ?? process.env;
  const now = dependencies.now ?? (() => new Date());
  let tasks = dependencies.tasks;
  let profiles = dependencies.profiles;
  const writer = () => (tasks ??= createTaskRepository());
  const unavailable = () =>
    new ApplicationError("UNAVAILABLE", "Task capture is temporarily unavailable.");

  function allowedItemKinds(owner: string): Array<"work_item" | "pull_request"> {
    if (!resolveAzureDevOpsRolloutState(environment, owner).available) throw unavailable();
    const config = resolveAzureDevOpsIntegrationConfig(environment);
    const kinds = [
      ...(config.boardsEnabled ? (["work_item"] as const) : []),
      ...(config.reposEnabled ? (["pull_request"] as const) : [])
    ];
    if (!kinds.length) throw unavailable();
    return kinds;
  }

  return {
    async capture(ownerValue: string, inputValue: unknown): Promise<WorkItemCreateTaskV3Output> {
      try {
        const owner = z.uuid().parse(ownerValue).toLowerCase();
        const parsed = workItemCreateTaskV3InputSchema.safeParse(inputValue);
        if (!parsed.success || parsed.data.provider !== "azure_devops")
          throw new ApplicationError("INVALID_INPUT", "The request was not valid.");
        const request = parsed.data;
        const requestDigest = digest(request);
        const output = (result: {
          taskId: string;
          resourceId: string;
          linkId: string;
          result: "created" | "already_linked";
        }) =>
          workItemCreateTaskV3OutputSchema.parse({
            provider: "azure_devops",
            itemId: result.resourceId,
            taskId: result.taskId,
            linkId: result.linkId,
            result: result.result,
            requestedDestination: request.destination
          });
        // Committed local evidence replays even after a rollout or connection
        // change; writable entitlement is enforced by the application layer.
        const receipt = await writer().getAzureDevOpsTaskCaptureReceipt(
          owner,
          request.idempotencyKey,
          requestDigest
        );
        if (receipt) return output(receipt);
        const kinds = allowedItemKinds(owner);
        const profile = await (profiles ??= createProfileRepository()).get(owner);
        if (!profile) throw new ApplicationError("NOT_FOUND", "The owner profile was not found.");
        const metadata = workSourceTaskDestinationMetadata(
          request,
          dateInTimeZone(now(), profile.timezone)
        );
        const result = await writer().createFromAzureDevOpsWorkItem(owner, {
          itemId: request.itemId,
          idempotencyKey: request.idempotencyKey,
          requestDigest,
          allowedItemKinds: kinds,
          title: request.taskDraft?.title ?? null,
          notes: request.taskDraft?.notes ?? null,
          plannedMinutes: request.taskDraft?.plannedMinutes ?? null,
          plannedStartMinutes: null,
          ...metadata,
          dueTime:
            request.destination.kind === "quick_add" ? (request.taskDraft?.dueTime ?? null) : null
        });
        return output(result);
      } catch (error) {
        const safe =
          error instanceof ApplicationError
            ? error
            : error instanceof TaskConflictError
              ? new ApplicationError("CONFLICT", "Available work changed. Reload and try again.")
              : error instanceof z.ZodError
                ? new ApplicationError("INVALID_INPUT", "The request was not valid.")
                : unavailable();
        annotateRouteTelemetry({
          provider: "azure_devops",
          phase: "work_capture",
          reason: safe.code.toLowerCase()
        });
        throw safe;
      }
    }
  };
}
