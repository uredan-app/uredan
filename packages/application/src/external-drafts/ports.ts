import type {
  ExternalDraftAssociation,
  ExternalDraftFields,
  ExternalDraftProvider,
  ExternalDraftProviderContext,
  ExternalDraftReceipt
} from "./schemas";

export type ExternalDraftTaskSnapshot = Readonly<{
  id: string;
  version: number;
}>;

export type ExternalDraftConnectionSnapshot = Readonly<{
  id: string;
  provider: ExternalDraftProvider;
  providerSubjectId: string;
  grantRevision: number;
  accountLabel: string;
  capabilityState: "ready" | "permission_required" | "unavailable";
}>;

export interface ExternalDraftTaskPort {
  getTask(ownerId: string, taskId: string): Promise<ExternalDraftTaskSnapshot | null>;
}

export interface ExternalDraftConnectionPort {
  getConnection(
    ownerId: string,
    connectionId: string
  ): Promise<ExternalDraftConnectionSnapshot | null>;
  recordProviderOutcome(
    ownerId: string,
    input: Readonly<{
      provider: ExternalDraftProvider;
      connectionId: string;
      connectionGrantRevision: number;
      outcome: "provider_acknowledged" | "permission_required";
      occurredAt: Date;
    }>
  ): Promise<boolean>;
}

export interface ExternalDraftThreadingContextPort {
  getRetainedThread(
    ownerId: string,
    input: Readonly<{
      provider: ExternalDraftProvider;
      taskId: string;
      taskVersion: number;
      connectionId: string;
      connectionGrantRevision: number;
    }>
  ): Promise<Extract<ExternalDraftProviderContext, { kind: "retained_thread" }> | null>;
}

export type ExternalDraftEncryptedCommand = Readonly<{
  ciphertext: string;
  nonce: string;
  authTag: string;
  keyVersion: string;
}>;

export interface ExternalDraftCommandEncryptionPort {
  seal(
    ownerId: string,
    input: Readonly<{
      idempotencyKey: string;
      provider: ExternalDraftProvider;
      connectionId: string;
      connectionGrantRevision: number;
      taskId: string;
      taskVersion: number;
      previewRevision: number;
      previewDigest: string;
      association: ExternalDraftAssociation;
      providerContext: ExternalDraftProviderContext;
      fields: ExternalDraftFields;
    }>
  ): Promise<ExternalDraftEncryptedCommand>;
}

export type ExternalDraftCommandState =
  "retryable_before_dispatch" | "dispatching" | "creation_uncertain" | "provider_acknowledged";

export type ExternalDraftPrepareCommandInput = Readonly<{
  idempotencyKey: string;
  requestDigest: string;
  provider: ExternalDraftProvider;
  providerSubjectId: string;
  connectionId: string;
  connectionGrantRevision: number;
  taskId: string;
  taskVersion: number;
  previewRevision: number;
  previewDigest: string;
  contentDigest: string;
  encryptedCommand: ExternalDraftEncryptedCommand;
  payloadExpiresAt: Date;
  now: Date;
}>;

export type ExternalDraftCommandDecision =
  | Readonly<{ kind: "command"; state: ExternalDraftCommandState }>
  | Readonly<{ kind: "receipt"; receipt: ExternalDraftReceipt }>
  | Readonly<{ kind: "conflict" }>;

export type ExternalDraftDispatchDecision =
  Readonly<{ kind: "dispatch" }> | ExternalDraftCommandDecision;

export interface ExternalDraftCommandPort {
  lookup(
    ownerId: string,
    input: Readonly<{
      idempotencyKey: string;
      requestDigest: string;
      taskId: string;
      taskVersion: number;
      connectionId: string;
      connectionGrantRevision: number;
      previewRevision: number;
      previewDigest: string;
    }>
  ): Promise<ExternalDraftCommandDecision | null>;
  prepare(
    ownerId: string,
    input: ExternalDraftPrepareCommandInput
  ): Promise<ExternalDraftCommandDecision>;
  beginDispatch(
    ownerId: string,
    input: Readonly<{ idempotencyKey: string; requestDigest: string; now: Date }>
  ): Promise<ExternalDraftDispatchDecision>;
  acknowledge(
    ownerId: string,
    input: Readonly<{
      idempotencyKey: string;
      requestDigest: string;
      providerDraftId: string;
      externalUrl: string | null;
      recordedAt: Date;
    }>
  ): Promise<ExternalDraftReceipt>;
  markCreationUncertain(
    ownerId: string,
    input: Readonly<{ idempotencyKey: string; requestDigest: string; recordedAt: Date }>
  ): Promise<ExternalDraftReceipt>;
  markRetryableBeforeDispatch(
    ownerId: string,
    input: Readonly<{ idempotencyKey: string; requestDigest: string; now: Date }>
  ): Promise<boolean>;
}

export type ExternalDraftProviderCreateResult =
  | Readonly<{
      kind: "provider_acknowledged";
      providerDraftId: string;
      externalUrl: string | null;
    }>
  | Readonly<{ kind: "rejected_before_creation" }>
  | Readonly<{ kind: "permission_required" }>
  | Readonly<{ kind: "creation_uncertain" }>;

/**
 * Deliberately exposes only provider-owned draft creation. A provider adapter
 * cannot send, update, read, list, or delete messages through this boundary.
 */
export interface ExternalDraftProviderAdapter {
  createDraft(
    input: Readonly<{
      ownerId: string;
      connectionId: string;
      connectionGrantRevision: number;
      taskId: string;
      taskVersion: number;
      providerContext: ExternalDraftProviderContext;
      fields: ExternalDraftFields;
      contentDigest: string;
    }>
  ): Promise<ExternalDraftProviderCreateResult>;
}

export interface ExternalDraftEntitlementPort {
  canWrite(ownerId: string, now: Date): Promise<boolean>;
}

export interface ExternalDraftApplicationPorts {
  tasks: ExternalDraftTaskPort;
  connections: ExternalDraftConnectionPort;
  threading?: ExternalDraftThreadingContextPort;
  commands: ExternalDraftCommandPort;
  commandEncryption: ExternalDraftCommandEncryptionPort;
  providerAdapters: Readonly<Partial<Record<ExternalDraftProvider, ExternalDraftProviderAdapter>>>;
  entitlements: ExternalDraftEntitlementPort;
  clock?: () => Date;
  commandReplayWindowMilliseconds?: number;
}
