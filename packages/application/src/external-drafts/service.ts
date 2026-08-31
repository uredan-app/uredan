import {
  ApplicationError,
  conflictError,
  invalidInputError,
  permissionDeniedError,
  readOnlyError,
  taskNotFoundError,
  unavailableError
} from "../errors";
import { assertApplicationPrincipal, type ApplicationPrincipal } from "../principal";
import type {
  ExternalDraftApplicationPorts,
  ExternalDraftCommandDecision,
  ExternalDraftConnectionSnapshot,
  ExternalDraftDispatchDecision,
  ExternalDraftProviderAdapter
} from "./ports";
import {
  EXTERNAL_DRAFT_PREVIEW_REVISION,
  createExternalDraftCreateRequestDigestV1,
  createExternalDraftContentDigestV1,
  createExternalDraftPreviewDigestV1,
  externalDraftCreateInputSchema,
  externalDraftCreateOutputSchema,
  externalDraftPreviewInputSchema,
  externalDraftPreviewOutputSchema,
  externalDraftProviderContextSchema,
  externalDraftReceiptSchema,
  type ExternalDraftCreateInput,
  type ExternalDraftCreateOutput,
  type ExternalDraftPreviewInput,
  type ExternalDraftPreviewOutput,
  type ExternalDraftProviderContext,
  type ExternalDraftReceipt
} from "./schemas";

const DEFAULT_COMMAND_REPLAY_WINDOW_MILLISECONDS = 24 * 60 * 60_000;

function draftConflict(): ApplicationError {
  return conflictError("The draft preview changed. Review it again before creating the draft.");
}

function connectionNotFound(): ApplicationError {
  return new ApplicationError("NOT_FOUND", "The draft connection was not found.");
}

function assertConnectionReady(connection: ExternalDraftConnectionSnapshot): void {
  if (connection.capabilityState === "permission_required") throw permissionDeniedError();
  if (connection.capabilityState !== "ready") {
    throw unavailableError("Draft creation is temporarily unavailable for this connection.");
  }
}

function receiptOutput(receiptValue: ExternalDraftReceipt): ExternalDraftCreateOutput {
  const receipt = externalDraftReceiptSchema.parse(receiptValue);
  return externalDraftCreateOutputSchema.parse({
    taskId: receipt.taskId,
    idempotencyKey: receipt.idempotencyKey,
    status: receipt.status,
    receipt
  });
}

function commandOutput(
  taskId: string,
  idempotencyKey: string,
  status: "retryable_before_dispatch" | "dispatching"
): ExternalDraftCreateOutput {
  return externalDraftCreateOutputSchema.parse({ taskId, idempotencyKey, status, receipt: null });
}

function uncertainReceipt(
  preview: ExternalDraftPreviewOutput,
  idempotencyKey: string,
  recordedAt: Date
): ExternalDraftReceipt {
  return externalDraftReceiptSchema.parse({
    provider: preview.provider,
    taskId: preview.taskId,
    taskVersion: preview.taskVersion,
    connectionId: preview.connectionId,
    connectionGrantRevision: preview.connectionGrantRevision,
    previewRevision: preview.previewRevision,
    previewDigest: preview.previewDigest,
    contentDigest: preview.contentDigest,
    idempotencyKey,
    status: "creation_uncertain",
    providerDraftId: null,
    externalUrl: null,
    recordedAt: recordedAt.toISOString()
  });
}

function decisionOutput(
  decision:
    ExternalDraftCommandDecision | Exclude<ExternalDraftDispatchDecision, { kind: "dispatch" }>,
  taskId: string,
  idempotencyKey: string
): ExternalDraftCreateOutput {
  if (decision.kind === "conflict") throw draftConflict();
  if (decision.kind === "receipt") return receiptOutput(decision.receipt);
  if (decision.state === "retryable_before_dispatch" || decision.state === "dispatching") {
    return commandOutput(taskId, idempotencyKey, decision.state);
  }
  throw unavailableError("Draft creation is temporarily unavailable.");
}

export function createExternalDraftApplication(ports: ExternalDraftApplicationPorts) {
  const clock = ports.clock ?? (() => new Date());
  const replayWindow =
    ports.commandReplayWindowMilliseconds ?? DEFAULT_COMMAND_REPLAY_WINDOW_MILLISECONDS;
  if (
    !Number.isSafeInteger(replayWindow) ||
    replayWindow < 60_000 ||
    replayWindow > 7 * 86_400_000
  ) {
    throw new RangeError("The external draft command replay window is invalid.");
  }

  async function requireAuthority(principal: ApplicationPrincipal): Promise<void> {
    assertApplicationPrincipal(principal);
    principal.requireScope("tasks:read");
    principal.requireScope("external-drafts:write");
    let writable: boolean;
    try {
      writable = await ports.entitlements.canWrite(principal.ownerId, clock());
    } catch (error) {
      if (error instanceof ApplicationError) throw error;
      throw unavailableError("Draft creation is temporarily unavailable.");
    }
    if (!writable) throw readOnlyError();
  }

  async function loadBinding(
    ownerId: string,
    input: ExternalDraftPreviewInput
  ): Promise<{
    preview: ExternalDraftPreviewOutput;
    connection: ExternalDraftConnectionSnapshot;
    providerContext: ExternalDraftProviderContext;
  }> {
    let task;
    let connection;
    try {
      [task, connection] = await Promise.all([
        ports.tasks.getTask(ownerId, input.taskId),
        ports.connections.getConnection(ownerId, input.connectionId)
      ]);
    } catch (error) {
      if (error instanceof ApplicationError) throw error;
      throw unavailableError("Draft preparation is temporarily unavailable.");
    }

    if (!task || task.id !== input.taskId) throw taskNotFoundError();
    if (task.version !== input.taskVersion) throw draftConflict();
    if (!connection || connection.id !== input.connectionId) throw connectionNotFound();
    assertConnectionReady(connection);

    let providerContext: ExternalDraftProviderContext;
    if (input.association.kind === "new_message") {
      providerContext = { kind: "new_message" };
    } else {
      if (!ports.threading) {
        throw unavailableError("The retained draft thread is temporarily unavailable.");
      }
      let retainedThread;
      try {
        retainedThread = await ports.threading.getRetainedThread(ownerId, {
          provider: connection.provider,
          taskId: task.id,
          taskVersion: task.version,
          connectionId: connection.id,
          connectionGrantRevision: connection.grantRevision
        });
      } catch (error) {
        if (error instanceof ApplicationError) throw error;
        throw unavailableError("The retained draft thread is temporarily unavailable.");
      }
      if (!retainedThread) throw draftConflict();
      const parsedThread = externalDraftProviderContextSchema.safeParse(retainedThread);
      if (!parsedThread.success || parsedThread.data.kind !== "retained_thread") {
        throw unavailableError("The retained draft thread is temporarily unavailable.");
      }
      providerContext = parsedThread.data;
    }

    const contentDigest = createExternalDraftContentDigestV1({
      fields: input.fields,
      providerContext
    });
    const previewDigest = createExternalDraftPreviewDigestV1({
      ownerId,
      provider: connection.provider,
      taskId: task.id,
      taskVersion: task.version,
      connectionId: connection.id,
      connectionGrantRevision: connection.grantRevision,
      fields: input.fields,
      providerContext
    });

    return {
      preview: externalDraftPreviewOutputSchema.parse({
        provider: connection.provider,
        accountLabel: connection.accountLabel,
        taskId: task.id,
        taskVersion: task.version,
        connectionId: connection.id,
        connectionGrantRevision: connection.grantRevision,
        association: input.association,
        fields: input.fields,
        previewRevision: EXTERNAL_DRAFT_PREVIEW_REVISION,
        previewDigest,
        contentDigest
      }),
      connection,
      providerContext
    };
  }

  async function persistUncertain(
    ownerId: string,
    preview: ExternalDraftPreviewOutput,
    idempotencyKey: string,
    requestDigest: string,
    recordedAt: Date
  ): Promise<ExternalDraftCreateOutput> {
    try {
      return receiptOutput(
        await ports.commands.markCreationUncertain(ownerId, {
          idempotencyKey,
          requestDigest,
          recordedAt
        })
      );
    } catch {
      // The dispatching command remains a durable no-redispatch fence. A later
      // maintenance pass can settle it to Creation uncertain.
      return receiptOutput(uncertainReceipt(preview, idempotencyKey, recordedAt));
    }
  }

  async function recordProviderOutcome(
    ownerId: string,
    preview: ExternalDraftPreviewOutput,
    outcome: "provider_acknowledged" | "permission_required",
    occurredAt: Date
  ): Promise<void> {
    try {
      await ports.connections.recordProviderOutcome(ownerId, {
        provider: preview.provider,
        connectionId: preview.connectionId,
        connectionGrantRevision: preview.connectionGrantRevision,
        outcome,
        occurredAt
      });
    } catch {
      // Connection health is a derived projection. A failed or stale update
      // must never change the durable command receipt or permit redispatch.
    }
  }

  return {
    async preview(
      principal: ApplicationPrincipal,
      inputValue: ExternalDraftPreviewInput
    ): Promise<ExternalDraftPreviewOutput> {
      await requireAuthority(principal);
      const parsed = externalDraftPreviewInputSchema.safeParse(inputValue);
      if (!parsed.success) throw invalidInputError(parsed.error);
      return (await loadBinding(principal.ownerId, parsed.data)).preview;
    },

    async create(
      principal: ApplicationPrincipal,
      inputValue: ExternalDraftCreateInput
    ): Promise<ExternalDraftCreateOutput> {
      await requireAuthority(principal);
      const parsed = externalDraftCreateInputSchema.safeParse(inputValue);
      if (!parsed.success) throw invalidInputError(parsed.error);
      const input = parsed.data;
      const requestDigest = createExternalDraftCreateRequestDigestV1({
        ownerId: principal.ownerId,
        taskId: input.taskId,
        taskVersion: input.taskVersion,
        connectionId: input.connectionId,
        connectionGrantRevision: input.connectionGrantRevision,
        association: input.association,
        fields: input.fields,
        previewRevision: input.previewRevision,
        previewDigest: input.previewDigest
      });

      let prior: ExternalDraftCommandDecision | null;
      try {
        prior = await ports.commands.lookup(principal.ownerId, {
          idempotencyKey: input.idempotencyKey,
          requestDigest,
          taskId: input.taskId,
          taskVersion: input.taskVersion,
          connectionId: input.connectionId,
          connectionGrantRevision: input.connectionGrantRevision,
          previewRevision: input.previewRevision,
          previewDigest: input.previewDigest
        });
      } catch (error) {
        if (error instanceof ApplicationError) throw error;
        throw unavailableError("Draft creation is temporarily unavailable.");
      }
      if (prior && (prior.kind !== "command" || prior.state !== "retryable_before_dispatch")) {
        return decisionOutput(prior, input.taskId, input.idempotencyKey);
      }

      const binding = await loadBinding(principal.ownerId, {
        taskId: input.taskId,
        taskVersion: input.taskVersion,
        connectionId: input.connectionId,
        association: input.association,
        fields: input.fields
      });
      const { preview } = binding;
      if (
        input.connectionGrantRevision !== preview.connectionGrantRevision ||
        input.previewRevision !== preview.previewRevision ||
        input.previewDigest !== preview.previewDigest
      ) {
        throw draftConflict();
      }

      const adapter: ExternalDraftProviderAdapter | undefined =
        ports.providerAdapters[preview.provider];
      if (!adapter) throw unavailableError("Draft creation is temporarily unavailable.");

      const now = clock();
      let encryptedCommand;
      try {
        encryptedCommand = await ports.commandEncryption.seal(principal.ownerId, {
          idempotencyKey: input.idempotencyKey,
          provider: preview.provider,
          connectionId: preview.connectionId,
          connectionGrantRevision: preview.connectionGrantRevision,
          taskId: preview.taskId,
          taskVersion: preview.taskVersion,
          previewRevision: preview.previewRevision,
          previewDigest: preview.previewDigest,
          association: preview.association,
          providerContext: binding.providerContext,
          fields: preview.fields
        });
      } catch {
        throw unavailableError("Draft creation is temporarily unavailable.");
      }

      let prepared: ExternalDraftCommandDecision;
      try {
        prepared = await ports.commands.prepare(principal.ownerId, {
          idempotencyKey: input.idempotencyKey,
          requestDigest,
          provider: preview.provider,
          providerSubjectId: binding.connection.providerSubjectId,
          connectionId: preview.connectionId,
          connectionGrantRevision: preview.connectionGrantRevision,
          taskId: preview.taskId,
          taskVersion: preview.taskVersion,
          previewRevision: preview.previewRevision,
          previewDigest: preview.previewDigest,
          contentDigest: preview.contentDigest,
          encryptedCommand,
          payloadExpiresAt: new Date(now.getTime() + replayWindow),
          now
        });
      } catch (error) {
        if (error instanceof ApplicationError) throw error;
        throw unavailableError("Draft creation is temporarily unavailable.");
      }

      if (prepared.kind !== "command" || prepared.state !== "retryable_before_dispatch") {
        return decisionOutput(prepared, preview.taskId, input.idempotencyKey);
      }

      let dispatch: ExternalDraftDispatchDecision;
      try {
        dispatch = await ports.commands.beginDispatch(principal.ownerId, {
          idempotencyKey: input.idempotencyKey,
          requestDigest,
          now
        });
      } catch (error) {
        if (error instanceof ApplicationError) throw error;
        throw unavailableError("Draft creation is temporarily unavailable.");
      }
      if (dispatch.kind !== "dispatch") {
        return decisionOutput(dispatch, preview.taskId, input.idempotencyKey);
      }

      let providerResult;
      try {
        providerResult = await adapter.createDraft({
          ownerId: principal.ownerId,
          connectionId: preview.connectionId,
          connectionGrantRevision: preview.connectionGrantRevision,
          taskId: preview.taskId,
          taskVersion: preview.taskVersion,
          providerContext: binding.providerContext,
          fields: preview.fields,
          contentDigest: preview.contentDigest
        });
      } catch {
        return persistUncertain(
          principal.ownerId,
          preview,
          input.idempotencyKey,
          requestDigest,
          clock()
        );
      }

      if (providerResult.kind === "creation_uncertain") {
        return persistUncertain(
          principal.ownerId,
          preview,
          input.idempotencyKey,
          requestDigest,
          clock()
        );
      }
      if (providerResult.kind === "permission_required") {
        await recordProviderOutcome(principal.ownerId, preview, "permission_required", clock());
        let retryable = false;
        try {
          retryable = await ports.commands.markRetryableBeforeDispatch(principal.ownerId, {
            idempotencyKey: input.idempotencyKey,
            requestDigest,
            now: clock()
          });
        } catch {
          // A failed reset cannot prove that another attempt is safe.
        }
        if (retryable) throw permissionDeniedError();
        return persistUncertain(
          principal.ownerId,
          preview,
          input.idempotencyKey,
          requestDigest,
          clock()
        );
      }
      if (providerResult.kind === "rejected_before_creation") {
        try {
          const retryable = await ports.commands.markRetryableBeforeDispatch(principal.ownerId, {
            idempotencyKey: input.idempotencyKey,
            requestDigest,
            now: clock()
          });
          if (retryable) {
            return commandOutput(preview.taskId, input.idempotencyKey, "retryable_before_dispatch");
          }
        } catch {
          // A failed reset cannot prove that another attempt is safe.
        }
        return persistUncertain(
          principal.ownerId,
          preview,
          input.idempotencyKey,
          requestDigest,
          clock()
        );
      }

      const acknowledgedAt = clock();
      try {
        const receipt = await ports.commands.acknowledge(principal.ownerId, {
          idempotencyKey: input.idempotencyKey,
          requestDigest,
          providerDraftId: providerResult.providerDraftId,
          externalUrl: providerResult.externalUrl,
          recordedAt: acknowledgedAt
        });
        await recordProviderOutcome(
          principal.ownerId,
          preview,
          "provider_acknowledged",
          acknowledgedAt
        );
        return receiptOutput(receipt);
      } catch {
        return persistUncertain(
          principal.ownerId,
          preview,
          input.idempotencyKey,
          requestDigest,
          clock()
        );
      }
    }
  };
}

export type ExternalDraftApplication = ReturnType<typeof createExternalDraftApplication>;
