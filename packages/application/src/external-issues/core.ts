import { isDeepStrictEqual } from "node:util";

import {
  ApplicationError,
  conflictError,
  invalidInputError,
  readOnlyError,
  unavailableError
} from "../errors";
import { assertApplicationPrincipal, type ApplicationPrincipal } from "../principal";
import type { z } from "zod";

import { issueReviewPrepareV1InputSchema } from "../issue-reviews/schemas";
import type {
  ExternalIssueCorePorts,
  ExternalIssueDispatchKey,
  ValidatedIssueReview,
  ValidatedIssueReviewV2
} from "./ports";
import {
  externalIssueAcknowledgementV1Schema,
  externalIssueIntentV1Schema,
  externalIssueOperationV1InputSchema,
  externalIssueOperationV1OutputSchema,
  externalIssuePendingReadV1InputSchema,
  externalIssuePendingReadV1OutputSchema,
  externalIssueRecordV1Schema,
  type ExternalIssuePublishV1Input,
  type ExternalIssueOperationV1Input,
  type ExternalIssueRecordV1
} from "./schemas";

const changed = () =>
  conflictError("The issue review or publication changed. Read its current state.");
const unavailable = () => unavailableError("Issue publication is temporarily unavailable.");
const key = (row: ExternalIssueRecordV1): ExternalIssueDispatchKey => ({
  operationId: row.operationId,
  requestDigest: row.requestDigest,
  dispatchToken: row.dispatchToken
});
function output(row: ExternalIssueRecordV1) {
  const acknowledged = row.state === "provider_acknowledged" || row.state === "linked";
  return externalIssueOperationV1OutputSchema.parse({
    provider: "linear",
    taskId: row.taskId,
    operationId: row.operationId,
    status: acknowledged
      ? row.state === "linked"
        ? "linked"
        : "link_pending"
      : row.state === "not_created"
        ? "not_created"
        : "checking_creation",
    issue: acknowledged
      ? {
          issueId: row.issueId,
          workspaceId: row.workspaceId,
          teamId: row.teamId,
          projectId: row.projectId,
          issueIdentifier: row.issueIdentifier,
          issueUrl: row.issueUrl
        }
      : null,
    linkedSourceId: row.state === "linked" ? row.linkedSourceId : null,
    recordedAt: row.updatedAt.toISOString()
  });
}
function exactAcknowledgement(value: unknown, row: ExternalIssueRecordV1) {
  const ack = externalIssueAcknowledgementV1Schema.parse(value);
  if (
    ack.workspaceId !== row.workspaceId ||
    ack.teamId !== row.teamId ||
    ack.projectId !== row.projectId ||
    (row.recoveryIssueId && ack.issueId !== row.recoveryIssueId) ||
    new URL(ack.issueUrl).pathname.split("/")[1] !== row.workspaceUrlKey
  )
    throw changed();
  return ack;
}

/** One browser/MCP coordinator. A receipt, review or lease alone grants no I/O. */
export function createExternalIssueCore<R extends ValidatedIssueReview | ValidatedIssueReviewV2>(
  ports: ExternalIssueCorePorts<R>,
  contract: {
    input: z.ZodType<ExternalIssuePublishV1Input>;
    requestDigest(input: ExternalIssuePublishV1Input): string;
    repeatDispatchFence?: boolean;
  }
) {
  const clock = ports.clock ?? (() => new Date());
  function readAuthority(principal: ApplicationPrincipal) {
    assertApplicationPrincipal(principal);
    if (principal.transport === "provider")
      throw new ApplicationError(
        "PERMISSION_DENIED",
        "Issue operations require browser or MCP authority."
      );
    principal.requireScope("tasks:read");
  }
  async function writeAuthority(principal: ApplicationPrincipal) {
    readAuthority(principal);
    principal.requireScope("tasks:write");
    principal.requireScope("external-issues:write");
    await ports.assertPrincipalCurrent(principal, clock());
    if (!(await ports.entitlements.canWrite(principal.ownerId, clock()))) throw readOnlyError();
  }
  async function safe<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof ApplicationError) throw error;
      throw unavailable();
    }
  }
  async function read(owner: string, input: ExternalIssueOperationV1Input) {
    const value = await ports.operations.getForTask(owner, {
      operationId: input.operationId,
      taskId: input.taskId
    });
    if (!value) return null;
    const row = externalIssueRecordV1Schema.parse(value);
    if (
      row.ownerId !== owner ||
      row.taskId !== input.taskId ||
      row.operationId !== input.operationId
    )
      throw unavailable();
    return row;
  }
  async function current(
    owner: string,
    input: ExternalIssueOperationV1Input,
    fallback: ExternalIssueRecordV1
  ) {
    try {
      return (await read(owner, input)) ?? fallback;
    } catch {
      return fallback;
    }
  }
  async function finish(principal: ApplicationPrincipal, row: ExternalIssueRecordV1) {
    if (row.state !== "provider_acknowledged") return row;
    try {
      await writeAuthority(principal);
      return externalIssueRecordV1Schema.parse(
        await ports.operations.linkAcknowledgedIssue(principal.ownerId, key(row))
      );
    } catch {
      // An external success must not become an apparent failed create. Recovery
      // can finish this acknowledged local transaction after authority returns.
      return current(
        principal.ownerId,
        { provider: "linear", taskId: row.taskId, operationId: row.operationId },
        row
      );
    }
  }
  const application = {
    async publish(principal: ApplicationPrincipal, value: unknown) {
      return safe(async () => {
        await writeAuthority(principal);
        principal.requireScope("external-issue-reviews:read");
        const parsed = contract.input.safeParse(value);
        if (!parsed.success) throw invalidInputError();
        const input = parsed.data;
        const requestDigest = contract.requestDigest(input);
        const replay = await read(principal.ownerId, input);
        if (replay) {
          if (replay.requestDigest !== requestDigest) throw changed();
          return output(await finish(principal, replay));
        }
        await ports.assertAvailable(principal.ownerId);
        const {
          operationId: _operation,
          reviewHandle: _handle,
          confirmation: _confirmation,
          ...reviewInput
        } = input;
        const fields = issueReviewPrepareV1InputSchema.parse(reviewInput);
        const reviewed = await ports.reviews.validateReview(principal, fields, input.reviewHandle);
        if (
          reviewed.review.creationPermission !== "granted" ||
          reviewed.binding.reviewDigest !== input.confirmation.reviewDigest ||
          reviewed.binding.contentDigest !== input.confirmation.contentDigest ||
          reviewed.review.effect !== input.confirmation.effect
        )
          throw changed();
        const protocol = await ports.protocol.prepare(principal.ownerId, reviewed);
        const {
          issuedAt: _issued,
          expiresAt,
          reviewVersion: _version,
          provider: _provider,
          ...binding
        } = reviewed.binding;
        const intent = externalIssueIntentV1Schema.parse({
          ...binding,
          operationId: input.operationId,
          requestDigest,
          workspaceUrlKey: protocol.workspaceUrlKey,
          recoveryIssueId: protocol.recoveryIssueId,
          conformanceDigest: protocol.conformanceDigest,
          reviewExpiresAt: new Date(expiresAt)
        });
        let decision;
        try {
          decision = await ports.operations.begin(principal.ownerId, intent);
        } catch (error) {
          // Concurrent identical calls can prepare different reserved UUIDs. The
          // committed winner is authoritative; neither loser may redispatch.
          const existing = await read(principal.ownerId, input);
          if (!existing || existing.requestDigest !== requestDigest) throw error;
          return output(await finish(principal, existing));
        }
        let row = externalIssueRecordV1Schema.parse(decision.operation);
        if (
          row.ownerId !== principal.ownerId ||
          row.requestDigest !== requestDigest ||
          row.operationId !== input.operationId ||
          row.taskId !== input.taskId
        )
          throw unavailable();
        if (decision.kind === "existing") return output(await finish(principal, row));
        const claimedIntent = Object.fromEntries(
          Object.keys(intent).map((field) => [field, row[field as keyof typeof intent]])
        );
        if (!isDeepStrictEqual(claimedIntent, intent)) throw unavailable();

        let attempted = false;
        try {
          await writeAuthority(principal);
          await ports.assertAvailable(principal.ownerId);
          const revalidated = await ports.reviews.validateReview(
            principal,
            fields,
            input.reviewHandle
          );
          if (!isDeepStrictEqual(revalidated.binding, reviewed.binding)) throw changed();
          await protocol.assertReady(principal.ownerId, revalidated);
          if (contract.repeatDispatchFence) {
            // The protocol may have read current token identity. Refresh the
            // exact default/project catalog after that I/O before dispatch.
            const finalReview = await ports.reviews.validateReview(
              principal,
              fields,
              input.reviewHandle
            );
            if (!isDeepStrictEqual(finalReview.binding, reviewed.binding)) throw changed();
          }
          await writeAuthority(principal);
          await ports.operations.assertDispatchReady(principal.ownerId, key(row));
          // Synchronous transition immediately before invoking the sole mutation
          // port. It may throw before fetch; that remains conservatively unknown.
          attempted = true;
          const result = contract.repeatDispatchFence
            ? await protocol.create(async () => {
                await writeAuthority(principal);
                await ports.assertAvailable(principal.ownerId);
                await ports.operations.assertDispatchReady(principal.ownerId, key(row));
              })
            : await protocol.create();
          const ack = exactAcknowledgement(result, row);
          row = externalIssueRecordV1Schema.parse(
            await ports.operations.acknowledge(principal.ownerId, { ...key(row), ...ack })
          );
        } catch {
          try {
            row = externalIssueRecordV1Schema.parse(
              await (attempted
                ? ports.operations.markUncertain(principal.ownerId, key(row))
                : ports.operations.recordRequestNotSent(principal.ownerId, key(row)))
            );
          } catch {
            /* Never invent noncreation after an expired claim or write failure. */
          }
          row = await current(principal.ownerId, input, row);
        }
        return output(await finish(principal, row));
      });
    },
    async readPending(principal: ApplicationPrincipal, value: unknown) {
      return safe(async () => {
        readAuthority(principal);
        const parsed = externalIssuePendingReadV1InputSchema.safeParse(value);
        if (!parsed.success) throw invalidInputError();
        await ports.assertPrincipalCurrent(principal, clock());
        const stored = await ports.operations.findPendingForTask(
          principal.ownerId,
          parsed.data.taskId
        );
        await ports.assertPrincipalCurrent(principal, clock());
        const row = stored === null ? null : externalIssueRecordV1Schema.parse(stored);
        if (
          row &&
          (row.ownerId !== principal.ownerId ||
            row.taskId !== parsed.data.taskId ||
            !["dispatching", "creation_uncertain", "provider_acknowledged"].includes(row.state))
        )
          throw unavailable();
        return externalIssuePendingReadV1OutputSchema.parse({
          provider: "linear",
          taskId: parsed.data.taskId,
          operation: row ? output(row) : null
        });
      });
    },
    async read(principal: ApplicationPrincipal, value: unknown) {
      return safe(async () => {
        readAuthority(principal);
        const parsed = externalIssueOperationV1InputSchema.safeParse(value);
        if (!parsed.success) throw invalidInputError();
        const row = await read(principal.ownerId, parsed.data);
        if (!row) throw new ApplicationError("NOT_FOUND", "The issue operation was not found.");
        return output(row);
      });
    },
    async recover(principal: ApplicationPrincipal, value: unknown) {
      return safe(async () => {
        await writeAuthority(principal);
        const parsed = externalIssueOperationV1InputSchema.safeParse(value);
        if (!parsed.success) throw invalidInputError();
        const input = parsed.data;
        let row = await read(principal.ownerId, input);
        if (!row) throw new ApplicationError("NOT_FOUND", "The issue operation was not found.");
        if (["linked", "not_created", "provider_acknowledged"].includes(row.state))
          return output(await finish(principal, row));
        if (row.recoveryIssueId) {
          try {
            await writeAuthority(principal);
            // The trusted port must repeat current account/cohort/provider read
            // authority and accepted exact-protocol checks. No create port exists.
            const resolved = await ports.protocol.resolve(principal.ownerId, row);
            if (resolved && resolved.conformanceDigest === row.conformanceDigest) {
              const ack = exactAcknowledgement(resolved.acknowledgement, row);
              row = externalIssueRecordV1Schema.parse(
                await ports.operations.acknowledge(principal.ownerId, { ...key(row), ...ack })
              );
            }
          } catch {
            /* Null, inaccessible, partial or changed results retain the hold. */
          }
        }
        row = await current(principal.ownerId, input, row);
        return output(await finish(principal, row));
      });
    }
  };
  return application;
}
