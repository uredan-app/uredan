import {
  createExternalDraftApplication,
  createTrustedBrowserPrincipal,
  externalDraftReceiptSchema,
  type ApplicationPrincipal,
  type ExternalDraftApplication,
  type ExternalDraftCommandDecision,
  type ExternalDraftCommandPort,
  type ExternalDraftReceipt
} from "@uredan/application";
import {
  createExternalDraftRepository,
  createGmailIntegrationConnectionRepository,
  createTaskRepository,
  type ExternalDraftRepository
} from "@uredan/db";

import { createExternalDraftCommandEncryptionPort } from "./external-draft-command-encryption";
import { createGmailDraftProviderAdapter } from "./gmail-draft-provider";
import {
  resolveGmailIntegrationConfig,
  resolveGmailRolloutState,
  type GmailIntegrationEnvironment
} from "./gmail-integration-config";
import { createGmailIntegrationService } from "./gmail-integration-service";
import { getReadablePlannerContext } from "./planner-server";

const GMAIL_DRAFT_SCOPE = "https://www.googleapis.com/auth/gmail.compose";

type DatabaseReceipt = NonNullable<Awaited<ReturnType<ExternalDraftRepository["getReceipt"]>>>;
type DatabaseDecision = Awaited<ReturnType<ExternalDraftRepository["lookup"]>>;

function applicationReceipt(receipt: DatabaseReceipt): ExternalDraftReceipt {
  return externalDraftReceiptSchema.parse({
    provider: receipt.provider,
    taskId: receipt.taskId,
    taskVersion: receipt.taskVersion,
    connectionId: receipt.connectionId,
    connectionGrantRevision: receipt.connectionGrantRevision,
    previewRevision: receipt.previewRevision,
    previewDigest: receipt.previewDigest,
    contentDigest: receipt.contentDigest,
    idempotencyKey: receipt.idempotencyKey,
    recordedAt: receipt.recordedAt.toISOString(),
    status: receipt.status,
    providerDraftId: receipt.providerDraftId,
    externalUrl: receipt.providerDraftUrl
  });
}

function applicationDecision(
  decision: Exclude<DatabaseDecision, null>
): ExternalDraftCommandDecision {
  return decision.kind === "receipt"
    ? { kind: "receipt", receipt: applicationReceipt(decision.receipt) }
    : decision;
}

function commandPort(repository: ExternalDraftRepository): ExternalDraftCommandPort {
  return {
    async lookup(ownerId, input) {
      // Draft creation is an infrequent contextual action, so it is also a
      // bounded owner-scoped retention checkpoint for encrypted commands.
      await repository.purgeExpiredCommands(ownerId, { now: new Date(), limit: 100 });
      const decision = await repository.lookup(ownerId, input);
      return decision ? applicationDecision(decision) : null;
    },
    async prepare(ownerId, input) {
      return applicationDecision(await repository.prepare(ownerId, input));
    },
    async beginDispatch(ownerId, input) {
      const decision = await repository.beginDispatch(ownerId, input);
      return decision.kind === "receipt"
        ? { kind: "receipt", receipt: applicationReceipt(decision.receipt) }
        : decision;
    },
    async acknowledge(ownerId, input) {
      return applicationReceipt(await repository.acknowledge(ownerId, input));
    },
    async markCreationUncertain(ownerId, input) {
      return applicationReceipt(await repository.markCreationUncertain(ownerId, input));
    },
    markRetryableBeforeDispatch(ownerId, input) {
      return repository.markRetryableBeforeDispatch(ownerId, input);
    }
  };
}

export type ExternalDraftApplicationRuntime = Readonly<{
  application: ExternalDraftApplication;
}>;

export function createExternalDraftApplicationRuntime(input: {
  ownerId: string;
  canWrite: boolean;
  environment?: GmailIntegrationEnvironment;
}): ExternalDraftApplicationRuntime {
  const environment = input.environment ?? process.env;
  const taskRepository = createTaskRepository();
  const connectionRepository = createGmailIntegrationConnectionRepository();
  const draftRepository = createExternalDraftRepository();
  const gmail = createGmailIntegrationService({ environment });

  const application = createExternalDraftApplication({
    tasks: {
      async getTask(ownerId, taskId) {
        if (ownerId !== input.ownerId) return null;
        const task = await taskRepository.getById(ownerId, taskId);
        return task ? { id: task.id, version: task.version } : null;
      }
    },
    connections: {
      async getConnection(ownerId, connectionId) {
        if (ownerId !== input.ownerId) return null;
        const connection = await connectionRepository.getConnection(ownerId, connectionId);
        if (!connection) return null;
        const rollout = resolveGmailRolloutState(environment, ownerId);
        const hasDraftPermission = connection.grantedScopes.includes(GMAIL_DRAFT_SCOPE);
        const permissionRequired =
          !hasDraftPermission ||
          connection.health === "reauthorization_required" ||
          connection.state === "permission_required";
        const ready =
          rollout.draftAvailable &&
          hasDraftPermission &&
          connection.health === "healthy" &&
          connection.state === null;
        return {
          id: connection.id,
          provider: "gmail",
          providerSubjectId: connection.providerSubjectId,
          grantRevision: connection.grantRevision,
          accountLabel: connection.accountLabel,
          capabilityState: ready
            ? "ready"
            : rollout.draftAvailable && permissionRequired
              ? "permission_required"
              : "unavailable"
        };
      },
      async recordProviderOutcome(ownerId, outcome) {
        if (ownerId !== input.ownerId || outcome.provider !== "gmail") return false;
        return gmail.recordDraftProviderOutcome(ownerId, {
          connectionId: outcome.connectionId,
          connectionGrantRevision: outcome.connectionGrantRevision,
          outcome: outcome.outcome,
          occurredAt: outcome.occurredAt
        });
      }
    },
    threading: {
      async getRetainedThread(ownerId, input) {
        if (input.provider !== "gmail") return null;
        const retained = await taskRepository.getGmailRetainedDraftThread(ownerId, {
          taskId: input.taskId,
          connectionId: input.connectionId
        });
        return retained
          ? {
              kind: "retained_thread" as const,
              threadId: retained.threadId,
              inReplyTo: retained.inReplyTo,
              references: [...retained.references]
            }
          : null;
      }
    },
    commands: commandPort(draftRepository),
    commandEncryption: createExternalDraftCommandEncryptionPort(() => {
      const secrets = resolveGmailIntegrationConfig(environment).secrets;
      if (!secrets) throw new Error("Gmail draft-command encryption is unavailable.");
      return secrets.credentialKeys;
    }),
    providerAdapters: {
      gmail: createGmailDraftProviderAdapter({ gmail })
    },
    entitlements: {
      async canWrite(ownerId) {
        return ownerId === input.ownerId && input.canWrite;
      }
    }
  });
  return {
    application: {
      async preview(principal, value) {
        await gmail.assertOwnerDeletionInactive(input.ownerId);
        return application.preview(principal, value);
      },
      async create(principal, value) {
        await gmail.assertOwnerDeletionInactive(input.ownerId);
        return application.create(principal, value);
      }
    }
  };
}

export async function getBrowserExternalDraftApplication(requestHeaders: Headers): Promise<
  ExternalDraftApplicationRuntime & {
    ownerId: string;
    principal: ApplicationPrincipal;
  }
> {
  const context = await getReadablePlannerContext(requestHeaders);
  const ownerId = context.session.user.id;
  return {
    ...createExternalDraftApplicationRuntime({
      ownerId,
      canWrite: context.entitlement.canWrite
    }),
    ownerId,
    principal: createTrustedBrowserPrincipal(ownerId)
  };
}
