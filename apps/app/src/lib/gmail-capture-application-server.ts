import {
  ApplicationError,
  createGmailAppsScriptCaptureRequestDigestV1,
  createGmailCurrentMessageCaptureApplication,
  createIntegrationSourceIdentityDigestV1,
  createTrustedProviderPrincipal,
  type GmailAppsScriptCaptureRequestV1,
  type GmailCurrentMessageCaptureMutationPort
} from "@uredan/application";
import { evaluateEntitlement } from "@uredan/billing";
import {
  createProfileRepository,
  createSubscriptionRepository,
  createTaskRepository,
  GmailProviderSubjectConnectionResolutionError,
  TaskConflictError,
  type GmailIntegrationConnectionRepository
} from "@uredan/db";

import type {
  GmailCaptureApplicationPort,
  GmailCaptureCommitInput,
  GmailCaptureConnectionResolver
} from "./gmail-capture-service";
import {
  resolveGmailIntegrationConfig,
  type GmailIntegrationEnvironment
} from "./gmail-integration-config";
import { getBillingMode } from "./runtime";
import { dateInTimeZone } from "./zoned-date";

type DestinationMetadata = Readonly<{
  plannedDate: string | null;
  backlogWeekStart: string | null;
  listId: string | null;
  priority: "none" | "high";
  labelIds: string[];
  beforeTaskId?: string;
  afterTaskId?: string;
}>;

function destinationMetadata(
  destination: GmailAppsScriptCaptureRequestV1["destination"],
  today: string
): DestinationMetadata {
  switch (destination.kind) {
    case "planner_date":
      return {
        plannedDate: destination.plannedDate,
        backlogWeekStart: null,
        listId: null,
        priority: "none",
        labelIds: [],
        beforeTaskId: destination.beforeTaskId,
        afterTaskId: destination.afterTaskId
      };
    case "weekly_backlog":
      return {
        plannedDate: null,
        backlogWeekStart: destination.backlogWeekStart,
        listId: null,
        priority: "none",
        labelIds: [],
        beforeTaskId: destination.beforeTaskId,
        afterTaskId: destination.afterTaskId
      };
    case "today":
      return {
        plannedDate: today,
        backlogWeekStart: null,
        listId: null,
        priority: "none",
        labelIds: []
      };
    case "important":
      return {
        plannedDate: null,
        backlogWeekStart: null,
        listId: null,
        priority: "high",
        labelIds: []
      };
    case "list":
      return {
        plannedDate: null,
        backlogWeekStart: null,
        listId: destination.listId,
        priority: "none",
        labelIds: []
      };
    case "braindump":
      return {
        plannedDate: null,
        backlogWeekStart: null,
        listId: null,
        priority: "none",
        labelIds: [],
        beforeTaskId: destination.beforeTaskId,
        afterTaskId: destination.afterTaskId
      };
    case "all_tasks":
    case "quick_add":
      return {
        plannedDate: null,
        backlogWeekStart: null,
        listId: null,
        priority: "none",
        labelIds: []
      };
  }
}

export function createGmailCaptureConnectionResolver(
  repository: GmailIntegrationConnectionRepository
): GmailCaptureConnectionResolver {
  return {
    async resolveConnectedSubject({ providerSubjectCandidates }) {
      try {
        return await repository.resolveConnectionByProviderSubjectHashes(providerSubjectCandidates);
      } catch (error) {
        if (
          error instanceof GmailProviderSubjectConnectionResolutionError &&
          error.code === "not_found"
        ) {
          return null;
        }
        throw error;
      }
    }
  };
}

export function createGmailCaptureApplicationPort(
  environment: GmailIntegrationEnvironment = process.env,
  dependencies: Readonly<{
    profiles?: Pick<ReturnType<typeof createProfileRepository>, "get">;
    subscriptions?: Pick<ReturnType<typeof createSubscriptionRepository>, "getForOwner">;
    tasks?: Pick<ReturnType<typeof createTaskRepository>, "createFromGmailCurrentMessage">;
    billingMode?: ReturnType<typeof getBillingMode>;
  }> = {}
): GmailCaptureApplicationPort {
  const profiles = dependencies.profiles ?? createProfileRepository();
  const subscriptions = dependencies.subscriptions ?? createSubscriptionRepository();
  const tasks =
    dependencies.tasks ??
    createTaskRepository(undefined, {
      createSourceIdentityDigest: createIntegrationSourceIdentityDigestV1
    });

  function mutationPort(input: GmailCaptureCommitInput): GmailCurrentMessageCaptureMutationPort {
    return {
      async commit(ownerId, { connectionId, request, capturedAt }) {
        const profile = await profiles.get(ownerId);
        if (!profile) throw new ApplicationError("NOT_FOUND", "The owner profile was not found.");
        const metadata = destinationMetadata(
          request.destination,
          dateInTimeZone(capturedAt, profile.timezone)
        );
        try {
          const result = await tasks.createFromGmailCurrentMessage(ownerId, {
            interactionId: request.interactionId,
            requestDigest: createGmailAppsScriptCaptureRequestDigestV1({
              connectionId,
              providerSubjectId: input.providerSubjectId,
              request
            }),
            connectionId,
            providerSubjectId: input.providerSubjectId,
            messageId: request.message.messageId,
            threadId: request.message.threadId,
            subject: request.message.subject,
            replyTo: request.message.replyTo,
            rfcMessageId: request.message.rfcMessageId,
            references: request.message.references,
            externalUrl: request.message.externalUrl,
            capturedAt,
            title: request.message.title,
            notes: null,
            plannedMinutes: null,
            plannedStartMinutes: null,
            plannedDate: metadata.plannedDate,
            backlogWeekStart: metadata.backlogWeekStart,
            priority: metadata.priority,
            listId: metadata.listId,
            dueDate: null,
            dueTime: null,
            labelIds: metadata.labelIds,
            beforeTaskId: metadata.beforeTaskId,
            afterTaskId: metadata.afterTaskId
          });
          return {
            taskId: result.taskId,
            linkId: result.linkId,
            result: result.result === "already_linked" ? "already_added" : "created",
            destination: request.destination
          };
        } catch (error) {
          if (error instanceof TaskConflictError) {
            throw new ApplicationError("CONFLICT", "The Gmail capture changed.", {
              cause: error
            });
          }
          throw error;
        }
      }
    };
  }

  return {
    async captureCurrentMessage(input) {
      const resolved = resolveGmailIntegrationConfig(environment);
      if (!resolved.appsScript) {
        throw new ApplicationError("UNAVAILABLE", "Gmail capture is unavailable.");
      }
      const application = createGmailCurrentMessageCaptureApplication({
        connectionId: input.connectionId,
        clock: () => new Date(input.capturedAt),
        mutations: mutationPort(input),
        entitlements: {
          async canWrite(ownerId, now) {
            const profile = await profiles.get(ownerId);
            if (!profile) return false;
            return evaluateEntitlement({
              trialEndsAt: profile.trialEndsAt,
              subscription: await subscriptions.getForOwner(ownerId),
              unlimitedAlphaAccess: (dependencies.billingMode ?? getBillingMode()) === "disabled",
              now
            }).canWrite;
          }
        }
      });
      return application.capture(
        createTrustedProviderPrincipal(input.ownerId, resolved.appsScript.audience, [
          "tasks:write"
        ]),
        {
          version: 1,
          interactionId: input.interactionId,
          platform: input.platform,
          message: {
            messageId: input.messageId,
            threadId: input.threadId,
            subject: input.subject,
            title: input.title,
            replyTo: input.replyTo,
            rfcMessageId: input.rfcMessageId,
            references: input.references,
            externalUrl: input.externalUrl
          },
          destination: input.destination
        }
      );
    }
  };
}
