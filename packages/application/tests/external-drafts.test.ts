import { describe, expect, it, vi } from "vitest";

import {
  EXTERNAL_DRAFT_PREVIEW_REVISION,
  createExternalDraftApplication,
  createTrustedApplicationPrincipal,
  externalDraftCreateInputSchema,
  externalDraftFieldsSchema,
  externalDraftReceiptSchema,
  type ExternalDraftApplicationPorts,
  type ExternalDraftCommandPort,
  type ExternalDraftPrepareCommandInput,
  type ExternalDraftProviderAdapter,
  type ExternalDraftReceipt
} from "../src";

const ownerId = "11111111-1111-4111-8111-111111111111";
const otherOwnerId = "11111111-1111-4111-8111-111111111112";
const taskId = "22222222-2222-4222-8222-222222222222";
const connectionId = "33333333-3333-4333-8333-333333333333";
const providerSubjectId = "44444444-4444-4444-8444-444444444444";
const idempotencyKey = "55555555-5555-4555-8555-555555555555";
const otherIdempotencyKey = "55555555-5555-4555-8555-555555555556";
const now = new Date("2026-08-30T08:00:00.000Z");

const fields = {
  to: ["recipient@example.com"],
  cc: [],
  bcc: [],
  subject: "Follow up on the rollout",
  body: "Thanks for the review."
};
const newMessageAssociation = { kind: "new_message" as const };

function principal(
  scopes: Array<"tasks:read" | "external-drafts:write"> = ["tasks:read", "external-drafts:write"],
  subject = ownerId
) {
  return createTrustedApplicationPrincipal({
    subject,
    transport: "mcp",
    clientId: "external-draft-test",
    scopes
  });
}

type CommandRecord = {
  input: ExternalDraftPrepareCommandInput;
  state:
    "retryable_before_dispatch" | "dispatching" | "creation_uncertain" | "provider_acknowledged";
  receipt: ExternalDraftReceipt | null;
};

function fakeCommands() {
  const records = new Map<string, CommandRecord>();
  const key = (owner: string, idempotency: string) => `${owner}:${idempotency}`;

  const port: ExternalDraftCommandPort = {
    async lookup(owner, input) {
      const retained = records.get(key(owner, input.idempotencyKey));
      if (!retained) return null;
      if (
        retained.input.requestDigest !== input.requestDigest ||
        retained.input.taskId !== input.taskId ||
        retained.input.taskVersion !== input.taskVersion ||
        retained.input.connectionId !== input.connectionId ||
        retained.input.connectionGrantRevision !== input.connectionGrantRevision ||
        retained.input.previewRevision !== input.previewRevision ||
        retained.input.previewDigest !== input.previewDigest
      ) {
        return { kind: "conflict" };
      }
      if (retained.receipt) return { kind: "receipt", receipt: retained.receipt };
      return { kind: "command", state: retained.state };
    },
    async prepare(owner, input) {
      const retained = records.get(key(owner, input.idempotencyKey));
      if (retained) {
        if (retained.input.requestDigest !== input.requestDigest) return { kind: "conflict" };
        if (retained.receipt) return { kind: "receipt", receipt: retained.receipt };
        return { kind: "command", state: retained.state };
      }
      records.set(key(owner, input.idempotencyKey), {
        input,
        state: "retryable_before_dispatch",
        receipt: null
      });
      return { kind: "command", state: "retryable_before_dispatch" };
    },
    async beginDispatch(owner, input) {
      const retained = records.get(key(owner, input.idempotencyKey));
      if (!retained || retained.input.requestDigest !== input.requestDigest) {
        return { kind: "conflict" };
      }
      if (retained.receipt) return { kind: "receipt", receipt: retained.receipt };
      if (retained.state !== "retryable_before_dispatch") {
        return { kind: "command", state: retained.state };
      }
      retained.state = "dispatching";
      return { kind: "dispatch" };
    },
    async acknowledge(owner, input) {
      const retained = records.get(key(owner, input.idempotencyKey));
      if (!retained || retained.input.requestDigest !== input.requestDigest) {
        throw new Error("missing command");
      }
      if (retained.receipt) return retained.receipt;
      retained.state = "provider_acknowledged";
      retained.receipt = externalDraftReceiptSchema.parse({
        provider: retained.input.provider,
        taskId: retained.input.taskId,
        taskVersion: retained.input.taskVersion,
        connectionId: retained.input.connectionId,
        connectionGrantRevision: retained.input.connectionGrantRevision,
        previewRevision: retained.input.previewRevision,
        previewDigest: retained.input.previewDigest,
        contentDigest: retained.input.contentDigest,
        idempotencyKey: retained.input.idempotencyKey,
        status: "provider_acknowledged",
        providerDraftId: input.providerDraftId,
        externalUrl: input.externalUrl,
        recordedAt: input.recordedAt.toISOString()
      });
      return retained.receipt;
    },
    async markCreationUncertain(owner, input) {
      const retained = records.get(key(owner, input.idempotencyKey));
      if (!retained || retained.input.requestDigest !== input.requestDigest) {
        throw new Error("missing command");
      }
      if (retained.receipt) return retained.receipt;
      retained.state = "creation_uncertain";
      retained.receipt = externalDraftReceiptSchema.parse({
        provider: retained.input.provider,
        taskId: retained.input.taskId,
        taskVersion: retained.input.taskVersion,
        connectionId: retained.input.connectionId,
        connectionGrantRevision: retained.input.connectionGrantRevision,
        previewRevision: retained.input.previewRevision,
        previewDigest: retained.input.previewDigest,
        contentDigest: retained.input.contentDigest,
        idempotencyKey: retained.input.idempotencyKey,
        status: "creation_uncertain",
        providerDraftId: null,
        externalUrl: null,
        recordedAt: input.recordedAt.toISOString()
      });
      return retained.receipt;
    },
    async markRetryableBeforeDispatch(owner, input) {
      const retained = records.get(key(owner, input.idempotencyKey));
      if (
        !retained ||
        retained.input.requestDigest !== input.requestDigest ||
        retained.receipt ||
        retained.state !== "dispatching"
      ) {
        return false;
      }
      retained.state = "retryable_before_dispatch";
      return true;
    }
  };

  return { port, records, key };
}

function createPorts(
  adapter: ExternalDraftProviderAdapter = {
    createDraft: vi.fn(async () => ({
      kind: "provider_acknowledged" as const,
      providerDraftId: "r-opaque-draft-id",
      externalUrl: "https://mail.google.com/mail/u/0/#drafts"
    }))
  }
) {
  const commands = fakeCommands();
  const ports: ExternalDraftApplicationPorts = {
    tasks: {
      getTask: vi.fn(async () => ({ id: taskId, version: 7 }))
    },
    connections: {
      getConnection: vi.fn(async () => ({
        id: connectionId,
        provider: "gmail" as const,
        providerSubjectId,
        grantRevision: 3,
        accountLabel: "work@example.com",
        capabilityState: "ready" as const
      })),
      recordProviderOutcome: vi.fn(async () => true)
    },
    commands: commands.port,
    commandEncryption: {
      seal: vi.fn(async () => ({
        ciphertext: "A".repeat(32),
        nonce: "B".repeat(16),
        authTag: "C".repeat(22),
        keyVersion: "v1"
      }))
    },
    providerAdapters: { gmail: adapter },
    entitlements: { canWrite: vi.fn(async () => true) },
    clock: () => now
  };
  return { ports, commands, adapter };
}

async function preview(
  application: ReturnType<typeof createExternalDraftApplication>,
  overrides: Partial<{
    taskVersion: number;
    fields: typeof fields;
    association: { kind: "new_message" } | { kind: "retained_thread" };
  }> = {},
  owner = ownerId
) {
  return application.preview(principal(undefined, owner), {
    taskId,
    taskVersion: overrides.taskVersion ?? 7,
    connectionId,
    association: overrides.association ?? newMessageAssociation,
    fields: overrides.fields ?? fields
  });
}

describe("external draft application contract", () => {
  it("validates complete editable fields without accepting headers or an empty recipient set", () => {
    expect(externalDraftFieldsSchema.parse(fields)).toEqual(fields);
    expect(
      externalDraftFieldsSchema.safeParse({ ...fields, body: "😀".repeat(50_000) }).success
    ).toBe(true);
    for (const invalid of [
      { ...fields, to: [], cc: [], bcc: [] },
      { ...fields, to: ["not-an-address"] },
      { ...fields, subject: "Injected\r\nBcc: hidden@example.com" },
      { ...fields, subject: "  " },
      { ...fields, body: "unsafe\0body" },
      { ...fields, to: ["recipient@example.com", "recipient@example.com"] }
    ]) {
      expect(externalDraftFieldsSchema.safeParse(invalid).success).toBe(false);
    }
    expect(
      externalDraftCreateInputSchema.safeParse({
        taskId,
        taskVersion: 7,
        connectionId,
        connectionGrantRevision: 3,
        association: newMessageAssociation,
        fields,
        previewRevision: EXTERNAL_DRAFT_PREVIEW_REVISION,
        previewDigest: "a".repeat(64),
        confirmed: false,
        idempotencyKey
      }).success
    ).toBe(false);
  });

  it("derives a deterministic owner, task, grant, and content-bound preview", async () => {
    const { ports } = createPorts();
    const application = createExternalDraftApplication(ports);

    const first = await preview(application);
    const repeated = await preview(application);
    const changed = await preview(application, {
      fields: { ...fields, body: "A changed reviewed body." }
    });
    const otherOwner = await preview(application, {}, otherOwnerId);

    expect(first).toMatchObject({
      provider: "gmail",
      accountLabel: "work@example.com",
      taskId,
      taskVersion: 7,
      connectionId,
      connectionGrantRevision: 3,
      association: newMessageAssociation,
      previewRevision: 1,
      fields
    });
    expect(repeated.previewDigest).toBe(first.previewDigest);
    expect(repeated.contentDigest).toBe(first.contentDigest);
    expect(changed.previewDigest).not.toBe(first.previewDigest);
    expect(changed.contentDigest).not.toBe(first.contentDigest);
    expect(otherOwner.previewDigest).not.toBe(first.previewDigest);
    expect(ports.tasks.getTask).toHaveBeenCalledWith(ownerId, taskId);
    expect(ports.connections.getConnection).toHaveBeenCalledWith(ownerId, connectionId);
  });

  it("requires task-read, external-draft-write, and writable entitlement", async () => {
    const { ports } = createPorts();
    const application = createExternalDraftApplication(ports);
    const input = {
      taskId,
      taskVersion: 7,
      connectionId,
      association: newMessageAssociation,
      fields
    };

    await expect(application.preview(principal(["tasks:read"]), input)).rejects.toMatchObject({
      code: "PERMISSION_DENIED"
    });
    await expect(
      application.preview(principal(["external-drafts:write"]), input)
    ).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    ports.entitlements.canWrite = vi.fn(async () => false);
    await expect(application.preview(principal(), input)).rejects.toMatchObject({
      code: "READ_ONLY"
    });
  });

  it("rejects stale tasks, changed grants, missing connections, and unavailable permission", async () => {
    const { ports } = createPorts();
    const application = createExternalDraftApplication(ports);
    await expect(preview(application, { taskVersion: 6 })).rejects.toMatchObject({
      code: "CONFLICT",
      message: "The draft preview changed. Review it again before creating the draft."
    });

    ports.connections.getConnection = vi.fn(async () => null);
    await expect(preview(application)).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "The draft connection was not found."
    });

    ports.connections.getConnection = vi.fn(async () => ({
      id: connectionId,
      provider: "gmail" as const,
      providerSubjectId,
      grantRevision: 4,
      accountLabel: "work@example.com",
      capabilityState: "permission_required" as const
    }));
    await expect(preview(application)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  });

  it("resolves retained threading only from the trusted owner-scoped port", async () => {
    const createDraft = vi.fn(async () => ({
      kind: "provider_acknowledged" as const,
      providerDraftId: "threaded-draft",
      externalUrl: null
    }));
    const { ports } = createPorts({ createDraft });
    const getRetainedThread = vi.fn(async () => ({
      kind: "retained_thread" as const,
      threadId: "18f0opaqueThread",
      inReplyTo: "<message-1@example.com>",
      references: ["<message-0@example.com>", "<message-1@example.com>"]
    }));
    ports.threading = { getRetainedThread };
    const application = createExternalDraftApplication(ports);

    const unthreaded = await preview(application);
    const prepared = await preview(application, {
      association: { kind: "retained_thread" }
    });
    expect(prepared.association).toEqual({ kind: "retained_thread" });
    expect(prepared.previewDigest).not.toBe(unthreaded.previewDigest);
    expect(prepared.contentDigest).not.toBe(unthreaded.contentDigest);
    expect(JSON.stringify(prepared)).not.toContain("18f0opaqueThread");
    expect(getRetainedThread).toHaveBeenCalledWith(ownerId, {
      provider: "gmail",
      taskId,
      taskVersion: 7,
      connectionId,
      connectionGrantRevision: 3
    });

    await application.create(principal(), {
      taskId,
      taskVersion: 7,
      connectionId,
      connectionGrantRevision: 3,
      association: { kind: "retained_thread" },
      fields,
      previewRevision: 1,
      previewDigest: prepared.previewDigest,
      confirmed: true,
      idempotencyKey
    });
    expect(createDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        providerContext: {
          kind: "retained_thread",
          threadId: "18f0opaqueThread",
          inReplyTo: "<message-1@example.com>",
          references: ["<message-0@example.com>", "<message-1@example.com>"]
        }
      })
    );
  });

  it("acknowledges once and replays the durable receipt without redispatching", async () => {
    const createDraft = vi.fn(async () => ({
      kind: "provider_acknowledged" as const,
      providerDraftId: "r-opaque-draft-id",
      externalUrl: "https://mail.google.com/mail/u/0/#drafts"
    }));
    const { ports } = createPorts({ createDraft });
    const application = createExternalDraftApplication(ports);
    const prepared = await preview(application);
    const input = {
      taskId,
      taskVersion: prepared.taskVersion,
      connectionId,
      connectionGrantRevision: prepared.connectionGrantRevision,
      association: newMessageAssociation,
      fields,
      previewRevision: prepared.previewRevision,
      previewDigest: prepared.previewDigest,
      confirmed: true as const,
      idempotencyKey
    };

    await expect(application.create(principal(), input)).resolves.toMatchObject({
      status: "provider_acknowledged",
      receipt: { providerDraftId: "r-opaque-draft-id", contentDigest: prepared.contentDigest }
    });
    ports.tasks.getTask = vi.fn(async () => {
      throw new Error("task changed after acknowledgement");
    });
    ports.connections.getConnection = vi.fn(async () => null);
    await expect(application.create(principal(), input)).resolves.toMatchObject({
      status: "provider_acknowledged",
      receipt: { idempotencyKey }
    });
    expect(createDraft).toHaveBeenCalledOnce();
    expect(ports.connections.recordProviderOutcome).toHaveBeenCalledWith(ownerId, {
      provider: "gmail",
      connectionId,
      connectionGrantRevision: 3,
      outcome: "provider_acknowledged",
      occurredAt: now
    });
    expect(createDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId,
        connectionId,
        connectionGrantRevision: 3,
        taskId,
        taskVersion: 7,
        providerContext: { kind: "new_message" },
        fields,
        contentDigest: prepared.contentDigest
      })
    );
    expect(Object.keys({ createDraft })).toEqual(["createDraft"]);
  });

  it("never dispatches a stale preview or a conflicting reuse of an idempotency key", async () => {
    const createDraft = vi.fn(async () => ({
      kind: "provider_acknowledged" as const,
      providerDraftId: "draft-one",
      externalUrl: null
    }));
    const { ports } = createPorts({ createDraft });
    const application = createExternalDraftApplication(ports);
    const first = await preview(application);
    const baseInput = {
      taskId,
      taskVersion: 7,
      connectionId,
      connectionGrantRevision: 3,
      association: newMessageAssociation,
      fields,
      previewRevision: 1 as const,
      previewDigest: first.previewDigest,
      confirmed: true as const,
      idempotencyKey
    };

    await expect(
      application.create(principal(), { ...baseInput, previewDigest: "f".repeat(64) })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(createDraft).not.toHaveBeenCalled();

    await application.create(principal(), baseInput);
    const changedFields = { ...fields, subject: "A different reviewed subject" };
    await expect(
      application.create(principal(), {
        ...baseInput,
        fields: changedFields
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    const changedPreview = await preview(application, { fields: changedFields });
    await expect(
      application.create(principal(), {
        ...baseInput,
        fields: changedFields,
        previewDigest: changedPreview.previewDigest
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(createDraft).toHaveBeenCalledOnce();
  });

  it("records ambiguous provider outcomes and never calls the provider again for that key", async () => {
    const createDraft = vi.fn(async () => ({ kind: "creation_uncertain" as const }));
    const { ports } = createPorts({ createDraft });
    const application = createExternalDraftApplication(ports);
    const prepared = await preview(application);
    const input = {
      taskId,
      taskVersion: 7,
      connectionId,
      connectionGrantRevision: 3,
      association: newMessageAssociation,
      fields,
      previewRevision: 1 as const,
      previewDigest: prepared.previewDigest,
      confirmed: true as const,
      idempotencyKey
    };

    await expect(application.create(principal(), input)).resolves.toMatchObject({
      status: "creation_uncertain",
      receipt: { providerDraftId: null, externalUrl: null }
    });
    await expect(application.create(principal(), input)).resolves.toMatchObject({
      status: "creation_uncertain"
    });
    expect(createDraft).toHaveBeenCalledOnce();
    expect(ports.connections.recordProviderOutcome).not.toHaveBeenCalled();
  });

  it("conservatively records thrown provider details as uncertain without leaking them", async () => {
    const createDraft = vi.fn(async () => {
      throw new Error("raw provider response with recipient@example.com");
    });
    const { ports } = createPorts({ createDraft });
    const application = createExternalDraftApplication(ports);
    const prepared = await preview(application);

    const result = await application.create(principal(), {
      taskId,
      taskVersion: 7,
      connectionId,
      connectionGrantRevision: 3,
      association: newMessageAssociation,
      fields,
      previewRevision: 1,
      previewDigest: prepared.previewDigest,
      confirmed: true,
      idempotencyKey: otherIdempotencyKey
    });
    expect(result.status).toBe("creation_uncertain");
    expect(JSON.stringify(result)).not.toContain("recipient@example.com");
  });

  it("permits a same-key retry only after the adapter proves no draft was created", async () => {
    const createDraft = vi
      .fn()
      .mockResolvedValueOnce({ kind: "rejected_before_creation" as const })
      .mockResolvedValueOnce({
        kind: "provider_acknowledged" as const,
        providerDraftId: "draft-after-safe-retry",
        externalUrl: null
      });
    const { ports } = createPorts({ createDraft });
    const application = createExternalDraftApplication(ports);
    const prepared = await preview(application);
    const input = {
      taskId,
      taskVersion: 7,
      connectionId,
      connectionGrantRevision: 3,
      association: newMessageAssociation,
      fields,
      previewRevision: 1 as const,
      previewDigest: prepared.previewDigest,
      confirmed: true as const,
      idempotencyKey
    };

    await expect(application.create(principal(), input)).resolves.toMatchObject({
      status: "retryable_before_dispatch"
    });
    await expect(application.create(principal(), input)).resolves.toMatchObject({
      status: "provider_acknowledged"
    });
    expect(createDraft).toHaveBeenCalledTimes(2);
  });

  it("restores the no-dispatch command before surfacing provider permission recovery", async () => {
    const createDraft = vi
      .fn()
      .mockResolvedValueOnce({ kind: "permission_required" as const })
      .mockResolvedValueOnce({
        kind: "provider_acknowledged" as const,
        providerDraftId: "draft-after-reconnect",
        externalUrl: null
      });
    const { ports } = createPorts({ createDraft });
    const application = createExternalDraftApplication(ports);
    const prepared = await preview(application);
    const input = {
      taskId,
      taskVersion: 7,
      connectionId,
      connectionGrantRevision: 3,
      association: newMessageAssociation,
      fields,
      previewRevision: 1 as const,
      previewDigest: prepared.previewDigest,
      confirmed: true as const,
      idempotencyKey
    };

    await expect(application.create(principal(), input)).rejects.toMatchObject({
      code: "PERMISSION_DENIED"
    });
    expect(ports.connections.recordProviderOutcome).toHaveBeenCalledWith(ownerId, {
      provider: "gmail",
      connectionId,
      connectionGrantRevision: 3,
      outcome: "permission_required",
      occurredAt: now
    });
    await expect(application.create(principal(), input)).resolves.toMatchObject({
      status: "provider_acknowledged",
      receipt: { providerDraftId: "draft-after-reconnect" }
    });
    expect(createDraft).toHaveBeenCalledTimes(2);
  });

  it("keeps an acknowledged receipt authoritative when health projection persistence fails", async () => {
    const createDraft = vi.fn(async () => ({
      kind: "provider_acknowledged" as const,
      providerDraftId: "durable-draft",
      externalUrl: null
    }));
    const { ports } = createPorts({ createDraft });
    ports.connections.recordProviderOutcome = vi.fn(async () => {
      throw new Error("health projection unavailable");
    });
    const application = createExternalDraftApplication(ports);
    const prepared = await preview(application);
    const input = {
      taskId,
      taskVersion: 7,
      connectionId,
      connectionGrantRevision: 3,
      association: newMessageAssociation,
      fields,
      previewRevision: 1 as const,
      previewDigest: prepared.previewDigest,
      confirmed: true as const,
      idempotencyKey
    };

    await expect(application.create(principal(), input)).resolves.toMatchObject({
      status: "provider_acknowledged",
      receipt: { providerDraftId: "durable-draft" }
    });
    await expect(application.create(principal(), input)).resolves.toMatchObject({
      status: "provider_acknowledged"
    });
    expect(createDraft).toHaveBeenCalledOnce();
    expect(ports.connections.recordProviderOutcome).toHaveBeenCalledOnce();
  });
});
