import {
  ApplicationError,
  createIntegrationSourceIdentityDigestV1,
  createTrustedBrowserPrincipal,
  createWorkSourceApplication,
  type ApplicationPrincipal,
  type WorkSourceApplication,
  type WorkSourceEntitlementPort,
  type WorkSourceMutationPort,
  type WorkSourceProjectionPort
} from "@uredan/application";
import { evaluateEntitlement } from "@uredan/billing";
import {
  createAzureDevOpsTaskSourceRepository,
  createProfileRepository,
  createLinearTaskSourceRepository,
  createSubscriptionRepository,
  createTaskRepository,
  createWorkSourceRepository,
  TaskConflictError,
  TaskNotFoundError,
  WorkSourceConflictError,
  type TaskIntegrationSourceProjection,
  type WorkSourceRepository
} from "@uredan/db";

import { createAzureDevOpsAvailableWorkService } from "./azure-devops-available-work-service";
import { createAzureDevOpsCaptureService } from "./azure-devops-capture-service";
import { createLinearCaptureService } from "./linear-capture-service";
import { createLinearAvailableWorkService } from "./linear-available-work-service";

import { PlannerAuthenticationError } from "./planner-server";
import { getBillingMode, getViewerSession } from "./runtime";
import { resolveWorkSourceRolloutState } from "./work-source-config";
import { dateInTimeZone } from "./zoned-date";
import { workSourceTaskDestinationMetadata } from "./work-source-task-destination";

function gmailSourceDto(source: TaskIntegrationSourceProjection) {
  return {
    kind: source.kind,
    linkId: source.linkId,
    externalHref: source.externalHref,
    accountLabel: source.accountLabel,
    connectionState: source.connectionState,
    sourceState: source.sourceState,
    draftThreadAvailable: source.draftThreadAvailable,
    capturedAt: source.capturedAt,
    lastConfirmedAt: source.lastConfirmedAt,
    linkVersion: source.linkVersion
  };
}

export function createWorkSourceProjectionPort(
  repository: WorkSourceRepository,
  tasks?: Pick<ReturnType<typeof createTaskRepository>, "listTaskIntegrationSources">,
  linearSources?: Pick<ReturnType<typeof createLinearTaskSourceRepository>, "listForTask">,
  linearAvailable?: Pick<ReturnType<typeof createLinearAvailableWorkService>, "list">,
  azureAvailable?: Pick<ReturnType<typeof createAzureDevOpsAvailableWorkService>, "list">,
  azureSources?: Pick<ReturnType<typeof createAzureDevOpsTaskSourceRepository>, "listForTask">
): WorkSourceProjectionPort {
  const port: WorkSourceProjectionPort = {
    async listAvailable(ownerId, input) {
      if (!resolveWorkSourceRolloutState(process.env, ownerId).available) {
        throw new ApplicationError("UNAVAILABLE", "Work sources are temporarily unavailable.");
      }
      const page = await repository.listAvailable(ownerId, input);
      const sourcesConfigured = await repository.hasUsableConnection(ownerId);
      return {
        nextCursor: page.nextCursor,
        sourcesConfigured,
        facets: page.facets,
        items: page.items.map((item) => ({
          id: item.id,
          provider: item.provider,
          title: item.title,
          itemKind: item.itemKind,
          lifecycleState: item.lifecycleState,
          relationship: item.relationship,
          repository: {
            owner: item.repositoryOwner,
            name: item.repositoryName,
            number: item.itemNumber
          },
          accountLabels: item.accountLabels,
          externalUrl: item.externalUrl,
          providerUpdatedAt: item.providerUpdatedAt.toISOString(),
          lastConfirmedAt: item.lastConfirmedAt.toISOString(),
          stale: item.stale
        }))
      };
    },
    async listAvailableV3(ownerId, input) {
      if (input.provider === "linear") {
        linearAvailable ??= createLinearAvailableWorkService();
        return linearAvailable.list(ownerId, input);
      }
      return { provider: "github", ...(await port.listAvailable(ownerId, input)) };
    },
    async listAvailableV4(ownerId, input) {
      if (input.provider === "azure_devops") {
        azureAvailable ??= createAzureDevOpsAvailableWorkService();
        return azureAvailable.list(ownerId, input);
      }
      return port.listAvailableV3!(ownerId, input);
    },
    async listTaskSourcesV2(ownerId, taskId) {
      try {
        const linear = await (linearSources ?? createLinearTaskSourceRepository()).listForTask(
          ownerId,
          taskId
        );
        const gmail = await (tasks ?? createTaskRepository()).listTaskIntegrationSources(
          ownerId,
          taskId
        );
        return {
          taskId,
          sources: [
            ...gmail.map((source) => ({
              ...gmailSourceDto(source),
              capturedAt: new Date(source.capturedAt).toISOString(),
              lastConfirmedAt: new Date(source.lastConfirmedAt).toISOString()
            })),
            ...linear
          ]
        };
      } catch (error) {
        if (error instanceof TaskNotFoundError)
          throw new ApplicationError("NOT_FOUND", "The task was not found.");
        if (error instanceof TaskConflictError)
          throw new ApplicationError("CONFLICT", "The retained task source needs repair.");
        throw error;
      }
    },
    async listTaskSourcesV3(ownerId, taskId) {
      const retained = await port.listTaskSourcesV2!(ownerId, taskId);
      try {
        const azure = await (azureSources ?? createAzureDevOpsTaskSourceRepository()).listForTask(
          ownerId,
          taskId
        );
        return { taskId, sources: [...retained.sources, ...azure] };
      } catch (error) {
        if (error instanceof TaskNotFoundError)
          throw new ApplicationError("NOT_FOUND", "The task was not found.");
        if (error instanceof TaskConflictError)
          throw new ApplicationError("CONFLICT", "The retained task source needs repair.");
        throw error;
      }
    },
    async listTaskSources(ownerId, taskId) {
      const taskRepository =
        tasks ??
        createTaskRepository(undefined, {
          createSourceIdentityDigest: createIntegrationSourceIdentityDigestV1
        });
      const sources = await taskRepository.listTaskIntegrationSources(ownerId, taskId);
      return {
        taskId,
        sources: sources.map(gmailSourceDto)
      };
    }
  };
  return port;
}

function createWorkSourceMutationPort(
  repository: WorkSourceRepository,
  tasks = createTaskRepository(undefined, {
    createSourceIdentityDigest: createIntegrationSourceIdentityDigestV1
  })
): WorkSourceMutationPort {
  const profiles = createProfileRepository();
  const linear = createLinearCaptureService({ entitlements: createWorkSourceEntitlementPort() });
  const azure = createAzureDevOpsCaptureService();
  const mutations: WorkSourceMutationPort = {
    async createTaskV3(ownerId, input) {
      if (input.provider === "azure_devops") return azure.capture(ownerId, input);
      return mutations.createTaskV2!(ownerId, input);
    },
    async createTaskV2(ownerId, input) {
      if (input.provider === "linear") return linear.capture(ownerId, input);
      const { provider: _provider, ...github } = input;
      const { destination: _destination, ...result } = await mutations.createTask(ownerId, github);
      return { provider: "github", ...result, requestedDestination: input.destination };
    },
    async createTask(ownerId, input) {
      try {
        if (!resolveWorkSourceRolloutState(process.env, ownerId).available) {
          throw new ApplicationError("UNAVAILABLE", "Work sources are temporarily unavailable.");
        }
        const item = await repository.getItem(ownerId, input.itemId);
        if (!item) throw new ApplicationError("NOT_FOUND", "The GitHub item was not found.");
        const profile = await profiles.get(ownerId);
        if (!profile) throw new ApplicationError("NOT_FOUND", "The owner profile was not found.");
        const metadata = workSourceTaskDestinationMetadata(
          input,
          dateInTimeZone(new Date(), profile.timezone)
        );
        const result = await tasks.createFromExternalWorkItem(ownerId, {
          itemId: input.itemId,
          idempotencyKey: input.idempotencyKey,
          title: input.taskDraft?.title ?? item.title,
          notes: input.taskDraft?.notes ?? null,
          plannedMinutes: input.taskDraft?.plannedMinutes ?? null,
          plannedStartMinutes: null,
          plannedDate: metadata.plannedDate,
          backlogWeekStart: metadata.backlogWeekStart,
          priority: metadata.priority,
          listId: metadata.listId,
          dueDate: metadata.dueDate,
          dueTime:
            input.destination.kind === "quick_add" ? (input.taskDraft?.dueTime ?? null) : null,
          labelIds: metadata.labelIds,
          beforeTaskId: metadata.beforeTaskId,
          afterTaskId: metadata.afterTaskId
        });
        return { ...result, destination: input.destination };
      } catch (error) {
        if (error instanceof TaskConflictError || error instanceof WorkSourceConflictError) {
          throw new ApplicationError("CONFLICT", error.message);
        }
        throw error;
      }
    },
    async unlink(ownerId, input) {
      try {
        return await tasks.unlinkExternalWorkItem(ownerId, input);
      } catch (error) {
        if (error instanceof TaskNotFoundError) {
          throw new ApplicationError("NOT_FOUND", "The linked task was not found.");
        }
        if (error instanceof TaskConflictError) {
          throw new ApplicationError("CONFLICT", error.message);
        }
        throw error;
      }
    },
    async detachTaskSourceV2(ownerId, input) {
      try {
        return await tasks.detachIntegrationSourceV2(ownerId, input);
      } catch (error) {
        if (error instanceof TaskNotFoundError)
          throw new ApplicationError("NOT_FOUND", "The linked task was not found.");
        if (error instanceof TaskConflictError)
          throw new ApplicationError("CONFLICT", "The source link changed. Refresh and try again.");
        throw error;
      }
    },
    async detachTaskSourceV3(ownerId, input) {
      try {
        return await tasks.detachIntegrationSourceV3(ownerId, input);
      } catch (error) {
        if (error instanceof TaskNotFoundError)
          throw new ApplicationError("NOT_FOUND", "The linked task was not found.");
        if (error instanceof TaskConflictError)
          throw new ApplicationError("CONFLICT", "The source link changed. Refresh and try again.");
        throw error;
      }
    },
    async detachTaskSource(ownerId, input) {
      try {
        return await tasks.detachIntegrationSource(ownerId, input);
      } catch (error) {
        if (error instanceof TaskNotFoundError) {
          throw new ApplicationError("NOT_FOUND", "The linked task was not found.");
        }
        if (error instanceof TaskConflictError) {
          throw new ApplicationError("CONFLICT", error.message);
        }
        throw error;
      }
    }
  };
  return mutations;
}

function createWorkSourceEntitlementPort(): WorkSourceEntitlementPort {
  const profiles = createProfileRepository();
  const subscriptions = createSubscriptionRepository();
  return {
    async canWrite(ownerId, now) {
      const profile = await profiles.get(ownerId);
      if (!profile) return false;
      return evaluateEntitlement({
        trialEndsAt: profile.trialEndsAt,
        subscription: await subscriptions.getForOwner(ownerId),
        unlimitedAlphaAccess: getBillingMode() === "disabled",
        now
      }).canWrite;
    }
  };
}

export type WorkSourceApplicationRuntime = Readonly<{
  application: WorkSourceApplication;
  projections: WorkSourceProjectionPort;
}>;

export function createWorkSourceApplicationRuntime(
  repository: WorkSourceRepository = createWorkSourceRepository()
): WorkSourceApplicationRuntime {
  const tasks = createTaskRepository(undefined, {
    createSourceIdentityDigest: createIntegrationSourceIdentityDigestV1
  });
  const projections = createWorkSourceProjectionPort(repository, tasks);
  return {
    projections,
    application: createWorkSourceApplication({
      projections,
      mutations: createWorkSourceMutationPort(repository, tasks),
      entitlements: createWorkSourceEntitlementPort()
    })
  };
}

export async function getBrowserWorkSourceApplication(
  requestHeaders: Headers,
  repository: WorkSourceRepository = createWorkSourceRepository()
): Promise<WorkSourceApplicationRuntime & { ownerId: string; principal: ApplicationPrincipal }> {
  const session = await getViewerSession(requestHeaders);
  if (!session) throw new PlannerAuthenticationError();
  return {
    ...createWorkSourceApplicationRuntime(repository),
    ownerId: session.user.id,
    principal: createTrustedBrowserPrincipal(session.user.id)
  };
}
