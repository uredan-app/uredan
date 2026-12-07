import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
  type AnyColumn,
  type SQL
} from "drizzle-orm";
import { alias, union } from "drizzle-orm/pg-core";
import { z } from "zod";

import { getDb, type Database } from "../client";
import {
  externalWorkItemObservations,
  externalWorkItems,
  githubInstallationObservations,
  githubWebhookDeliveries,
  integrationConnections,
  integrationProviderSubjects,
  taskExternalWorkLinks,
  taskTrash,
  tasks,
  workSourceConnections,
  workSourceMutationReceipts,
  type ExternalWorkItem,
  type GithubInstallationObservation,
  type WorkSourceConnection
} from "../schema";
import { allocateOwnerTaskRevision, recordOwnerTaskChanges } from "../task-sync";

export type WorkSourceSecretEnvelope = Readonly<{
  authTag: string;
  ciphertext: string;
  keyVersion: string;
  nonce: string;
}>;

export type GithubInstallationInput = Readonly<{
  installationId: string;
  installationHash: string;
  accountLabel: string;
  repositorySelection: "all" | "selected";
  repositoryCount: number;
  status?: "healthy" | "pending_approval" | "stale" | "unavailable";
}>;

export type ExternalWorkObservationInput = Readonly<{
  repositoryNodeId: string;
  itemNodeId: string;
  repositoryOwner: string;
  repositoryName: string;
  itemNumber: number;
  itemKind: "issue" | "pull_request" | "discussion";
  title: string;
  lifecycleState: "open" | "draft" | "closed" | "merged";
  externalUrl: string;
  providerUpdatedAt: Date;
  relationship: "none" | "assigned" | "review_requested" | "author";
  sourceIdentityDigest: string;
}>;

export type AvailableWorkItemRow = ExternalWorkItem & {
  relationship: "none" | "assigned" | "review_requested" | "author";
  accountLabels: string[];
};

export type GithubLinkedItemRepairCandidate = Readonly<{
  itemId: string;
  repositoryNodeId: string;
  itemNodeId: string;
  itemKind: "issue" | "pull_request" | "discussion";
  itemNumber: number;
}>;

export type WorkSourceConflictReason =
  | "conflict"
  | "source_identity_invalid"
  | "source_identity_mismatch"
  | "source_identity_digest_collision"
  | "duplicate_active_source_identity";

export class WorkSourceConflictError extends Error {
  readonly reason: WorkSourceConflictReason;

  constructor(message: string, reason: WorkSourceConflictReason = "conflict") {
    super(message);
    this.name = "WorkSourceConflictError";
    this.reason = reason;
  }
}

export type WorkSourceProviderIdentityHash = Readonly<{
  hash: string;
  keyVersion: string;
}>;

const providerIdentityHashSchema = z
  .object({
    hash: z.string().regex(/^[a-f0-9]{64}$/),
    keyVersion: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/)
  })
  .strict();

const sourceIdentityDigestSchema = z.string().regex(/^[a-f0-9]{64}$/);

const sourceIdentityMismatchMessage =
  "Provider-confirmed source identity conflicts with retained data.";
const sourceIdentityDigestCollisionMessage = "A source identity digest collision requires repair.";
const duplicateActiveSourceIdentityMessage =
  "The source identity is linked by multiple active tasks and requires repair.";

type ExactSourceIdentity = Readonly<{
  provider: "github";
  providerInstance: string;
  resourceType: string;
  providerResourceId: string;
}>;

type ConfirmedSourceIdentity = ExactSourceIdentity &
  Readonly<{
    itemId: string;
    sourceIdentityDigest: string;
  }>;

type RetainedExternalWorkItem = Pick<
  ExternalWorkItem,
  | "id"
  | "providerInstance"
  | "resourceType"
  | "providerResourceId"
  | "itemNodeId"
  | "itemKind"
  | "repositoryOwner"
  | "repositoryName"
  | "itemNumber"
  | "title"
  | "lifecycleState"
  | "externalUrl"
  | "providerUpdatedAt"
  | "lastConfirmedAt"
  | "stale"
>;

function exactSourceIdentityKey(identity: ExactSourceIdentity): string {
  return JSON.stringify([
    identity.provider,
    identity.providerInstance,
    identity.resourceType,
    identity.providerResourceId
  ]);
}

function sameExactSourceIdentity(left: ExactSourceIdentity, right: ExactSourceIdentity): boolean {
  return exactSourceIdentityKey(left) === exactSourceIdentityKey(right);
}

function normalizeConfirmedObservations(
  observations: readonly ExternalWorkObservationInput[]
): readonly ExternalWorkObservationInput[] {
  const identityByDigest = new Map<string, string>();
  const observationByIdentity = new Map<string, ExternalWorkObservationInput>();
  for (const observation of observations) {
    const parsedDigest = sourceIdentityDigestSchema.safeParse(observation.sourceIdentityDigest);
    if (!parsedDigest.success) {
      throw new WorkSourceConflictError(sourceIdentityMismatchMessage, "source_identity_invalid");
    }
    const identityKey = exactSourceIdentityKey({
      provider: "github",
      providerInstance: "github.com",
      resourceType: observation.itemKind,
      providerResourceId: observation.itemNodeId
    });
    const retainedIdentityKey = identityByDigest.get(parsedDigest.data);
    if (retainedIdentityKey !== undefined && retainedIdentityKey !== identityKey) {
      throw new WorkSourceConflictError(
        sourceIdentityDigestCollisionMessage,
        "source_identity_digest_collision"
      );
    }
    const retainedObservation = observationByIdentity.get(identityKey);
    if (
      retainedObservation !== undefined &&
      retainedObservation.sourceIdentityDigest !== parsedDigest.data
    ) {
      throw new WorkSourceConflictError(sourceIdentityMismatchMessage, "source_identity_mismatch");
    }
    identityByDigest.set(parsedDigest.data, identityKey);
    if (
      retainedObservation === undefined ||
      observation.providerUpdatedAt >= retainedObservation.providerUpdatedAt
    ) {
      observationByIdentity.set(identityKey, observation);
    }
  }
  return [...observationByIdentity.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([, observation]) => observation);
}

function expectedSourceIdentityDigest(ownerId: string, identity: ExactSourceIdentity): SQL<string> {
  return sql<string>`pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        '[' ||
        pg_catalog.to_json('uredan-source-identity-v1'::text)::text || ',' ||
        pg_catalog.to_json(${ownerId}::uuid::text)::text || ',' ||
        pg_catalog.to_json(${identity.provider}::text)::text || ',' ||
        pg_catalog.to_json(${identity.providerInstance}::text)::text || ',' ||
        pg_catalog.to_json(${identity.resourceType}::text)::text || ',' ||
        pg_catalog.to_json(${identity.providerResourceId}::text)::text ||
        ']',
        'UTF8'
      )
    ),
    'hex'
  )`;
}

function queryResultRows<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  if (
    typeof result === "object" &&
    result !== null &&
    "rows" in result &&
    Array.isArray((result as { rows: unknown }).rows)
  ) {
    return (result as { rows: T[] }).rows;
  }
  return [];
}

async function validateConfirmedObservationDigests(
  database: Database,
  ownerId: string,
  observations: readonly ExternalWorkObservationInput[]
): Promise<void> {
  const batchSize = 250;
  for (let offset = 0; offset < observations.length; offset += batchSize) {
    const checks = observations.slice(offset, offset + batchSize).map((observation) => {
      const identity: ExactSourceIdentity = {
        provider: "github",
        providerInstance: "github.com",
        resourceType: observation.itemKind,
        providerResourceId: observation.itemNodeId
      };
      return sql`select ${expectedSourceIdentityDigest(ownerId, identity)} as expected_digest,
                        ${observation.sourceIdentityDigest}::text as supplied_digest`;
    });
    if (checks.length === 0) continue;
    const result = await database.execute(sql`
      select 1 as invalid
        from (${sql.join(checks, sql` union all `)}) source_identity_checks
       where expected_digest is distinct from supplied_digest
       limit 1
    `);
    if (queryResultRows<{ invalid: number }>(result).length > 0) {
      throw new WorkSourceConflictError(sourceIdentityMismatchMessage, "source_identity_invalid");
    }
  }
}

function postgresErrorCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  const code = "code" in error ? (error as { code?: unknown }).code : undefined;
  if (typeof code === "string") return code;
  return "cause" in error ? postgresErrorCode((error as { cause?: unknown }).cause) : null;
}

type GithubRefreshTarget = { ownerId: string; connectionId: string };

type GithubWebhookTarget =
  | { kind: "installation"; installationId: string; installationHashes: readonly string[] }
  | { kind: "authorization"; subjectHashes: readonly WorkSourceProviderIdentityHash[] };

const githubRefreshLeaseMs = 5 * 60_000;

function connectionCanRefresh(now: Date, abandonedBefore: Date): SQL {
  const connection = workSourceConnections;
  return and(
    or(isNull(connection.retryNotBefore), lte(connection.retryNotBefore, now)),
    or(
      inArray(connection.status, ["healthy", "stale"]),
      and(eq(connection.status, "syncing"), lte(connection.updatedAt, abandonedBefore)),
      and(
        eq(connection.webhookRefreshUrgent, true),
        inArray(connection.status, ["needs_reconnect", "unavailable"])
      )
    )
  )!;
}

async function claimGithubRefreshTarget(
  database: Database,
  target: GithubRefreshTarget,
  now: Date,
  abandonedBefore: Date,
  urgentOnly = false
): Promise<boolean> {
  const connection = workSourceConnections;
  const scope = and(eq(connection.ownerId, target.ownerId), eq(connection.id, target.connectionId));
  const [current] = await database
    .select({ id: connection.id })
    .from(connection)
    .where(
      and(
        scope,
        connectionCanRefresh(now, abandonedBefore),
        urgentOnly ? eq(connection.webhookRefreshUrgent, true) : undefined
      )
    )
    .for("update", { skipLocked: true })
    .limit(1);
  if (!current) return false;

  // Clear only the hint covered by this claim. Intake waits on the same row
  // and a delivery committed after the claim leaves a hint for the next run.
  await database
    .update(connection)
    .set({
      status: "syncing",
      statusReason: null,
      updatedAt: now,
      webhookRefreshRequestedAt: null,
      webhookRefreshUrgent: null
    })
    .where(scope);
  return true;
}

const projectionContentionMessage = "Another work-source update is already in progress.";

async function beginOwnerProjectionUpdate(database: Database, ownerId: string): Promise<void> {
  const gateResult = await database.execute(
    sql`select pg_try_advisory_xact_lock(hashtextextended(${ownerId}::text, 31)) as locked`
  );
  const [gate] = queryResultRows<{ locked: boolean }>(gateResult);
  if (!gate?.locked) throw new WorkSourceConflictError(projectionContentionMessage);
}

async function acquireOwnerItemProjectionLocks(database: Database, ownerId: string): Promise<void> {
  try {
    await database.execute(sql`
      select count(*)::integer
        from (
          select item.id
            from ${externalWorkItems} item
           where item.owner_id = ${ownerId}
           order by item.id
           for no key update nowait
        ) locked_items
    `);
  } catch (error) {
    if (postgresErrorCode(error) === "55P03") {
      throw new WorkSourceConflictError(projectionContentionMessage);
    }
    throw error;
  }
}

async function acquireOwnerTaskProjectionLock(database: Database, ownerId: string): Promise<void> {
  try {
    await database.execute(sql`
      select count(*)::integer
        from (
          select link.id
            from ${taskExternalWorkLinks} link
           where link.owner_id = ${ownerId}
           order by link.id
           for update nowait
        ) locked_links
    `);
  } catch (error) {
    if (postgresErrorCode(error) === "55P03") {
      throw new WorkSourceConflictError(projectionContentionMessage);
    }
    throw error;
  }
  const result = await database.execute(
    sql`select pg_try_advisory_xact_lock(hashtextextended(${ownerId}::text, 0)) as locked`
  );
  const [lock] = queryResultRows<{ locked: boolean }>(result);
  if (!lock?.locked) throw new WorkSourceConflictError(projectionContentionMessage);
}

function normalizeProviderIdentityHashes(
  values: readonly WorkSourceProviderIdentityHash[]
): WorkSourceProviderIdentityHash[] {
  const parsed = z.array(providerIdentityHashSchema).min(1).max(8).parse(values);
  if (
    new Set(parsed.map(({ hash }) => hash)).size !== parsed.length ||
    new Set(parsed.map(({ keyVersion }) => keyVersion)).size !== parsed.length
  ) {
    throw new RangeError("Work-source provider identity candidates must be unique.");
  }
  return parsed;
}

function normalizeDigestHashes(values: readonly string[]): string[] {
  const parsed = z
    .array(z.string().regex(/^[a-f0-9]{64}$/))
    .min(1)
    .max(8)
    .parse(values);
  if (new Set(parsed).size !== parsed.length) {
    throw new RangeError("Work-source identity hashes must be unique.");
  }
  return parsed;
}

function providerIdentityCandidateCondition(
  candidates: readonly WorkSourceProviderIdentityHash[],
  hashColumn: AnyColumn,
  keyVersionColumn: AnyColumn
): SQL {
  return or(
    ...candidates.map((candidate) =>
      and(eq(hashColumn, candidate.hash), eq(keyVersionColumn, candidate.keyVersion))
    )
  )!;
}

function decodeCursor(cursor: string | undefined): { at: Date; id: string } | null {
  if (!cursor) return null;
  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    const parsed = z
      .object({ at: z.iso.datetime({ offset: true }), id: z.uuid() })
      .strict()
      .parse(value);
    return { at: new Date(parsed.at), id: parsed.id };
  } catch {
    throw new WorkSourceConflictError("The available-work cursor is invalid.");
  }
}

function encodeCursor(row: Pick<ExternalWorkItem, "id" | "providerUpdatedAt">): string {
  return Buffer.from(
    JSON.stringify({ at: row.providerUpdatedAt.toISOString(), id: row.id }),
    "utf8"
  ).toString("base64url");
}

async function refreshOwnerProjectionState(
  database: Database,
  ownerId: string,
  now: Date,
  confirmedIdentities: readonly ConfirmedSourceIdentity[] = []
): Promise<void> {
  // Existing projection rows were locked without waiting before provider
  // persistence. Only try the task-owner lock: an older task or refresh writer
  // wins by making this transaction roll back for a later retry.
  await acquireOwnerTaskProjectionLock(database, ownerId);
  await database.execute(sql`
    with next_state as (
      select item.id, not exists (
        select 1 from ${externalWorkItemObservations} observation
         join ${githubInstallationObservations} installation
           on installation.owner_id = observation.owner_id
          and installation.connection_id = observation.connection_id
          and installation.installation_hash = observation.installation_hash
        where observation.owner_id = item.owner_id
          and observation.item_id = item.id
          and observation.stale = false
          and installation.status = 'healthy'
      ) as stale
      from ${externalWorkItems} item
      where item.owner_id = ${ownerId}
    )
    update ${externalWorkItems} item
       set stale = next_state.stale, updated_at = ${now}
      from next_state
     where item.owner_id = ${ownerId}
       and item.id = next_state.id
       and item.stale is distinct from next_state.stale
  `);

  const item = externalWorkItems;
  const observation = externalWorkItemObservations;
  const relationship = sql<AvailableWorkItemRow["relationship"]>`coalesce((
    select ${observation.relationship}
      from ${observation}
     where ${observation.ownerId} = ${ownerId}
       and ${observation.itemId} = ${taskExternalWorkLinks.itemId}
       and ${observation.stale} = false
     order by case ${observation.relationship}
       when 'review_requested' then 0 when 'assigned' then 1 when 'author' then 2 else 3 end,
       ${observation.lastConfirmedAt} desc
     limit 1
  ), 'none')`;
  const itemValue = <TColumn extends AnyColumn>(column: TColumn) =>
    sql<
      TColumn["_"]["data"]
    >`(select ${column} from ${item} where ${item.ownerId} = ${ownerId} and ${item.id} = ${taskExternalWorkLinks.itemId})`;
  const changedLinks = await database
    .update(taskExternalWorkLinks)
    .set({
      repositoryOwner: itemValue(item.repositoryOwner),
      repositoryName: itemValue(item.repositoryName),
      itemNumber: itemValue(item.itemNumber),
      itemKind: itemValue(item.itemKind),
      lifecycleState: itemValue(item.lifecycleState),
      relationship,
      title: itemValue(item.title),
      externalUrl: itemValue(item.externalUrl),
      stale: itemValue(item.stale),
      version: sql`${taskExternalWorkLinks.version} + 1`,
      updatedAt: now
    })
    .where(
      and(
        eq(taskExternalWorkLinks.ownerId, ownerId),
        sql`coalesce(${taskExternalWorkLinks.state}, 'active') = 'active'`,
        sql`exists (
          select 1 from ${item}
           where ${item.ownerId} = ${ownerId}
             and ${item.id} = ${taskExternalWorkLinks.itemId}
             and (${taskExternalWorkLinks.repositoryOwner}, ${taskExternalWorkLinks.repositoryName},
                  ${taskExternalWorkLinks.itemNumber}, ${taskExternalWorkLinks.itemKind},
                  ${taskExternalWorkLinks.lifecycleState}, ${taskExternalWorkLinks.relationship},
                  ${taskExternalWorkLinks.title}, ${taskExternalWorkLinks.externalUrl},
                  ${taskExternalWorkLinks.stale})
                 is distinct from
                 (${item.repositoryOwner}, ${item.repositoryName}, ${item.itemNumber},
                  ${item.itemKind}, ${item.lifecycleState}, ${relationship}, ${item.title},
                  ${item.externalUrl}, ${item.stale})
        )`
      )
    )
    .returning({ id: taskExternalWorkLinks.id, taskId: taskExternalWorkLinks.taskId });

  const repairedTaskIds = await repairProviderConfirmedLinkIdentities(
    database,
    ownerId,
    confirmedIdentities,
    new Set(changedLinks.map(({ id }) => id)),
    now
  );
  const taskIds = [...new Set([...repairedTaskIds, ...changedLinks.map(({ taskId }) => taskId)])];
  if (taskIds.length === 0) return;
  const taskStates = await database
    .select({ id: tasks.id, updatedAt: tasks.updatedAt, trashedAt: taskTrash.deletedAt })
    .from(tasks)
    .leftJoin(taskTrash, and(eq(taskTrash.ownerId, tasks.ownerId), eq(taskTrash.taskId, tasks.id)))
    .where(and(eq(tasks.ownerId, ownerId), inArray(tasks.id, taskIds)));
  if (taskStates.length === 0) return;
  const revision = await allocateOwnerTaskRevision(database as never, ownerId);
  await database
    .update(tasks)
    .set({ revision })
    .where(
      and(
        eq(tasks.ownerId, ownerId),
        inArray(
          tasks.id,
          taskStates.map(({ id }) => id)
        )
      )
    );
  await recordOwnerTaskChanges(
    database as never,
    ownerId,
    revision,
    taskStates.map((task) => ({
      taskId: task.id,
      changeKind: task.trashedAt ? ("delete" as const) : ("upsert" as const),
      changedAt: task.updatedAt
    })),
    now
  );
}

function rawLinkIdentity(link: {
  provider: "github";
  providerInstance: string | null;
  resourceType: string | null;
  providerResourceId: string | null;
}): ExactSourceIdentity | null {
  if (
    link.providerInstance === null ||
    link.resourceType === null ||
    link.providerResourceId === null
  ) {
    return null;
  }
  return {
    provider: link.provider,
    providerInstance: link.providerInstance,
    resourceType: link.resourceType,
    providerResourceId: link.providerResourceId
  };
}

async function repairProviderConfirmedLinkIdentities(
  database: Database,
  ownerId: string,
  confirmedIdentities: readonly ConfirmedSourceIdentity[],
  alreadyChangedLinkIds: ReadonlySet<string>,
  now: Date
): Promise<string[]> {
  if (confirmedIdentities.length === 0) return [];

  const confirmedByItemId = new Map(
    confirmedIdentities.map((identity) => [identity.itemId, identity] as const)
  );
  const confirmedByIdentity = new Map(
    confirmedIdentities.map((identity) => [exactSourceIdentityKey(identity), identity] as const)
  );
  const confirmedByDigest = new Map(
    confirmedIdentities.map((identity) => [identity.sourceIdentityDigest, identity] as const)
  );
  const item = externalWorkItems;
  const links = await database
    .select({
      id: taskExternalWorkLinks.id,
      taskId: taskExternalWorkLinks.taskId,
      itemId: taskExternalWorkLinks.itemId,
      provider: taskExternalWorkLinks.provider,
      providerInstance: taskExternalWorkLinks.providerInstance,
      resourceType: taskExternalWorkLinks.resourceType,
      providerResourceId: taskExternalWorkLinks.providerResourceId,
      sourceIdentityDigest: taskExternalWorkLinks.sourceIdentityDigest,
      state: taskExternalWorkLinks.state,
      relationshipMode: taskExternalWorkLinks.relationshipMode,
      directionPolicyVersion: taskExternalWorkLinks.directionPolicyVersion,
      itemProvider: item.provider,
      itemProviderInstance: sql<
        string | null
      >`case when ${item.id} is null then null else coalesce(${item.providerInstance}, 'github.com') end`,
      itemResourceType: sql<
        string | null
      >`case when ${item.id} is null then null else coalesce(${item.resourceType}, ${item.itemKind}) end`,
      itemProviderResourceId: sql<
        string | null
      >`case when ${item.id} is null then null else coalesce(${item.providerResourceId}, ${item.itemNodeId}) end`
    })
    .from(taskExternalWorkLinks)
    .leftJoin(
      item,
      and(
        eq(item.ownerId, taskExternalWorkLinks.ownerId),
        eq(item.id, taskExternalWorkLinks.itemId)
      )
    )
    .where(eq(taskExternalWorkLinks.ownerId, ownerId));

  const repairTargets = new Map<
    string,
    { taskId: string; identity: ConfirmedSourceIdentity; needsUpdate: boolean }
  >();
  const activeLinkIdsByIdentity = new Map<string, Set<string>>();

  for (const link of links) {
    const linkIsActive = link.state === null || link.state === "active";
    const rawIdentity = rawLinkIdentity(link);
    const referencedIdentity: ExactSourceIdentity | null =
      link.itemProvider !== null &&
      link.itemProviderInstance !== null &&
      link.itemResourceType !== null &&
      link.itemProviderResourceId !== null
        ? {
            provider: link.itemProvider,
            providerInstance: link.itemProviderInstance,
            resourceType: link.itemResourceType,
            providerResourceId: link.itemProviderResourceId
          }
        : null;
    const confirmedFromItem = confirmedByItemId.get(link.itemId);
    const confirmedFromRaw = rawIdentity
      ? confirmedByIdentity.get(exactSourceIdentityKey(rawIdentity))
      : undefined;
    const confirmedFromReferencedItem = referencedIdentity
      ? confirmedByIdentity.get(exactSourceIdentityKey(referencedIdentity))
      : undefined;
    const confirmedFromDigest = link.sourceIdentityDigest
      ? confirmedByDigest.get(link.sourceIdentityDigest)
      : undefined;

    if (
      rawIdentity &&
      referencedIdentity &&
      !sameExactSourceIdentity(rawIdentity, referencedIdentity) &&
      (confirmedFromItem || confirmedFromRaw || confirmedFromReferencedItem || confirmedFromDigest)
    ) {
      throw new WorkSourceConflictError(sourceIdentityMismatchMessage, "source_identity_mismatch");
    }
    if (
      confirmedFromDigest &&
      !confirmedFromItem &&
      !confirmedFromRaw &&
      !confirmedFromReferencedItem
    ) {
      throw new WorkSourceConflictError(
        sourceIdentityDigestCollisionMessage,
        "source_identity_digest_collision"
      );
    }

    const matches = [confirmedFromItem, confirmedFromRaw, confirmedFromReferencedItem].filter(
      (identity): identity is ConfirmedSourceIdentity => identity !== undefined
    );
    if (matches.length === 0) continue;
    const identity = matches[0]!;
    if (matches.some((match) => !sameExactSourceIdentity(match, identity))) {
      throw new WorkSourceConflictError(sourceIdentityMismatchMessage, "source_identity_mismatch");
    }
    if (
      (link.providerInstance !== null && link.providerInstance !== identity.providerInstance) ||
      (link.resourceType !== null && link.resourceType !== identity.resourceType) ||
      (link.providerResourceId !== null &&
        link.providerResourceId !== identity.providerResourceId) ||
      (referencedIdentity !== null && !sameExactSourceIdentity(referencedIdentity, identity))
    ) {
      throw new WorkSourceConflictError(sourceIdentityMismatchMessage, "source_identity_mismatch");
    }
    if (
      link.sourceIdentityDigest !== null &&
      link.sourceIdentityDigest !== identity.sourceIdentityDigest
    ) {
      const conflictingIdentity = confirmedByDigest.get(link.sourceIdentityDigest);
      throw new WorkSourceConflictError(
        conflictingIdentity && !sameExactSourceIdentity(conflictingIdentity, identity)
          ? sourceIdentityDigestCollisionMessage
          : sourceIdentityMismatchMessage,
        conflictingIdentity && !sameExactSourceIdentity(conflictingIdentity, identity)
          ? "source_identity_digest_collision"
          : "source_identity_mismatch"
      );
    }

    if (!linkIsActive) continue;

    const identityKey = exactSourceIdentityKey(identity);
    const activeLinkIds = activeLinkIdsByIdentity.get(identityKey) ?? new Set<string>();
    activeLinkIds.add(link.id);
    activeLinkIdsByIdentity.set(identityKey, activeLinkIds);
    repairTargets.set(link.id, {
      taskId: link.taskId,
      identity,
      needsUpdate:
        link.providerInstance !== identity.providerInstance ||
        link.resourceType !== identity.resourceType ||
        link.providerResourceId !== identity.providerResourceId ||
        link.sourceIdentityDigest !== identity.sourceIdentityDigest ||
        link.state === null ||
        link.relationshipMode === null ||
        link.directionPolicyVersion === null
    });
  }

  if ([...activeLinkIdsByIdentity.values()].some((linkIds) => linkIds.size > 1)) {
    throw new WorkSourceConflictError(
      duplicateActiveSourceIdentityMessage,
      "duplicate_active_source_identity"
    );
  }

  const changedTaskIds: string[] = [];
  for (const [linkId, target] of repairTargets) {
    if (!target.needsUpdate) continue;
    const [updated] = await database
      .update(taskExternalWorkLinks)
      .set({
        providerInstance: target.identity.providerInstance,
        resourceType: target.identity.resourceType,
        providerResourceId: target.identity.providerResourceId,
        sourceIdentityDigest: target.identity.sourceIdentityDigest,
        state: sql`coalesce(${taskExternalWorkLinks.state}, 'active')`,
        relationshipMode: sql`coalesce(${taskExternalWorkLinks.relationshipMode}, 'created_from')`,
        directionPolicyVersion: sql`coalesce(${taskExternalWorkLinks.directionPolicyVersion}, 'github-read-only-v1')`,
        version: alreadyChangedLinkIds.has(linkId)
          ? taskExternalWorkLinks.version
          : sql`${taskExternalWorkLinks.version} + 1`,
        updatedAt: now
      })
      .where(
        and(
          eq(taskExternalWorkLinks.ownerId, ownerId),
          eq(taskExternalWorkLinks.id, linkId),
          sql`coalesce(${taskExternalWorkLinks.state}, 'active') = 'active'`
        )
      )
      .returning({ taskId: taskExternalWorkLinks.taskId });
    if (!updated) {
      throw new WorkSourceConflictError(sourceIdentityMismatchMessage, "source_identity_mismatch");
    }
    changedTaskIds.push(updated.taskId);
  }
  return changedTaskIds;
}

export function createWorkSourceRepository(database: Database = getDb()) {
  return {
    async getItem(ownerId: string, itemId: string): Promise<ExternalWorkItem | null> {
      return (
        (
          await database
            .select()
            .from(externalWorkItems)
            .where(and(eq(externalWorkItems.ownerId, ownerId), eq(externalWorkItems.id, itemId)))
            .limit(1)
        )[0] ?? null
      );
    },

    async listConnections(ownerId: string): Promise<WorkSourceConnection[]> {
      return database
        .select()
        .from(workSourceConnections)
        .where(eq(workSourceConnections.ownerId, ownerId))
        .orderBy(desc(workSourceConnections.connectedAt), desc(workSourceConnections.id));
    },

    async claimScheduledRefreshTargets(
      input: { now?: Date; limit?: number; leaseMilliseconds?: number } = {}
    ): Promise<GithubRefreshTarget[]> {
      const now = z.date().parse(input.now ?? new Date());
      const limit = z
        .number()
        .int()
        .min(1)
        .max(50)
        .parse(input.limit ?? 8);
      const leaseMilliseconds = z
        .number()
        .int()
        .min(30_000)
        .max(15 * 60_000)
        .parse(input.leaseMilliseconds ?? githubRefreshLeaseMs);
      const abandonedBefore = new Date(now.getTime() - leaseMilliseconds);
      return database.transaction(async (transaction) => {
        const connection = workSourceConnections;
        // A hint advances priority by a bounded amount. An old enough
        // authoritative refresh still wins even under sustained webhook traffic.
        const priority = sql<Date | null>`case
          when ${connection.lastConfirmedAt} is not null
           and ${connection.webhookRefreshRequestedAt} is not null
          then least(${connection.lastConfirmedAt},
            greatest(${connection.lastConfirmedAt}, ${connection.webhookRefreshRequestedAt}) -
              case when ${connection.webhookRefreshUrgent} then interval '15 minutes'
                   else interval '10 minutes' end)
          else ${connection.lastConfirmedAt}
        end`;
        const rankedConnections = transaction
          .select({
            ownerId: connection.ownerId,
            connectionId: connection.id,
            priority: priority.as("refresh_priority"),
            ownerRank: sql<number>`row_number() over (
              partition by ${connection.ownerId}
              order by ${priority} asc nulls first, ${connection.updatedAt}, ${connection.id}
            )`.as("owner_rank")
          })
          .from(connection)
          .where(connectionCanRefresh(now, abandonedBefore))
          .as("ranked_work_source_connections");
        const candidates = await transaction
          .select({
            ownerId: rankedConnections.ownerId,
            connectionId: rankedConnections.connectionId
          })
          .from(rankedConnections)
          .where(eq(rankedConnections.ownerRank, 1))
          .orderBy(
            sql`${rankedConnections.priority} asc nulls first`,
            asc(rankedConnections.ownerId),
            asc(rankedConnections.connectionId)
          )
          .limit(Math.min(limit * 4, 200));
        const claimed: GithubRefreshTarget[] = [];
        for (const candidate of candidates) {
          if (claimed.length >= limit) break;
          if (
            await claimGithubRefreshTarget(
              transaction as unknown as Database,
              candidate,
              now,
              abandonedBefore
            )
          ) {
            claimed.push(candidate);
          }
        }
        return claimed;
      });
    },

    async hasScheduledRefreshDueBy(deadline: Date): Promise<boolean> {
      const abandonedBefore = new Date(deadline.getTime() - githubRefreshLeaseMs);
      const candidates = await database
        .select({ id: workSourceConnections.id })
        .from(workSourceConnections)
        .where(connectionCanRefresh(deadline, abandonedBefore))
        .limit(1);
      return candidates.length > 0;
    },

    async claimUrgentWebhookRefreshTarget(
      target: GithubRefreshTarget,
      now = new Date()
    ): Promise<boolean> {
      return database.transaction(async (transaction) =>
        claimGithubRefreshTarget(
          transaction as unknown as Database,
          target,
          now,
          new Date(now.getTime() - githubRefreshLeaseMs),
          true
        )
      );
    },

    async hasUsableConnection(ownerId: string): Promise<boolean> {
      const [connection] = await database
        .select({ id: workSourceConnections.id })
        .from(workSourceConnections)
        .where(
          and(
            eq(workSourceConnections.ownerId, ownerId),
            inArray(workSourceConnections.status, ["healthy", "syncing", "stale"])
          )
        )
        .limit(1);
      return Boolean(connection);
    },

    async getConnection(
      ownerId: string,
      connectionId: string
    ): Promise<WorkSourceConnection | null> {
      return (
        (
          await database
            .select()
            .from(workSourceConnections)
            .where(
              and(
                eq(workSourceConnections.ownerId, ownerId),
                eq(workSourceConnections.id, connectionId)
              )
            )
            .limit(1)
        )[0] ?? null
      );
    },

    async getConnectionByProviderSubjectHash(
      providerSubjectHash: string
    ): Promise<WorkSourceConnection | null> {
      return (
        (
          await database
            .select()
            .from(workSourceConnections)
            .where(
              and(
                eq(workSourceConnections.provider, "github"),
                eq(workSourceConnections.providerSubjectHash, providerSubjectHash)
              )
            )
            .limit(1)
        )[0] ?? null
      );
    },

    async getConnectionByProviderSubjectHashes(
      providerSubjectHashes: readonly WorkSourceProviderIdentityHash[]
    ): Promise<WorkSourceConnection | null> {
      const candidates = normalizeProviderIdentityHashes(providerSubjectHashes);
      const connections = await database
        .select({ ...getTableColumns(workSourceConnections) })
        .from(workSourceConnections)
        .leftJoin(
          integrationProviderSubjects,
          and(
            eq(integrationProviderSubjects.ownerId, workSourceConnections.ownerId),
            eq(integrationProviderSubjects.id, workSourceConnections.providerSubjectId),
            eq(integrationProviderSubjects.provider, workSourceConnections.provider),
            eq(
              integrationProviderSubjects.providerInstance,
              sql<string>`coalesce(${workSourceConnections.providerInstance}, 'github.com')`
            )
          )
        )
        .where(
          and(
            eq(workSourceConnections.provider, "github"),
            sql`coalesce(${workSourceConnections.providerInstance}, 'github.com') = 'github.com'`,
            or(
              providerIdentityCandidateCondition(
                candidates,
                workSourceConnections.providerSubjectHash,
                workSourceConnections.providerSubjectKeyVersion
              ),
              providerIdentityCandidateCondition(
                candidates,
                integrationProviderSubjects.providerSubjectHash,
                integrationProviderSubjects.providerSubjectKeyVersion
              )
            )
          )
        )
        .limit(2);
      if (connections.length > 1) {
        throw new WorkSourceConflictError("Duplicate GitHub identities require repair.");
      }
      return connections[0] ?? null;
    },

    async confirmConnection(
      ownerId: string,
      input: Readonly<{
        connectionId: string;
        providerSubjectHash: string;
        providerSubjectKeyVersion: string;
        providerSubjectCandidates?: readonly WorkSourceProviderIdentityHash[];
        requireExisting?: boolean;
        preserveRefreshState?: boolean;
        displayLogin: string;
        secret: WorkSourceSecretEnvelope;
        accessTokenExpiresAt: Date | null;
        refreshTokenExpiresAt: Date | null;
      }>,
      now = new Date()
    ): Promise<WorkSourceConnection> {
      const providerSubjectCandidates = normalizeProviderIdentityHashes(
        input.providerSubjectCandidates ?? [
          {
            hash: input.providerSubjectHash,
            keyVersion: input.providerSubjectKeyVersion
          }
        ]
      );
      if (
        !providerSubjectCandidates.some(
          ({ hash, keyVersion }) =>
            hash === input.providerSubjectHash && keyVersion === input.providerSubjectKeyVersion
        )
      ) {
        throw new RangeError("The active provider identity must be included in its candidates.");
      }
      return database.transaction(async (transaction) => {
        for (const candidateHash of providerSubjectCandidates.map(({ hash }) => hash).sort()) {
          await transaction.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${candidateHash}::text, 29))`
          );
        }
        const claimedConnections = await transaction
          .select({ ...getTableColumns(workSourceConnections) })
          .from(workSourceConnections)
          .where(
            and(
              eq(workSourceConnections.provider, "github"),
              sql`coalesce(${workSourceConnections.providerInstance}, 'github.com') = 'github.com'`,
              providerIdentityCandidateCondition(
                providerSubjectCandidates,
                workSourceConnections.providerSubjectHash,
                workSourceConnections.providerSubjectKeyVersion
              )
            )
          )
          .for("update")
          .limit(2);
        if (claimedConnections.length > 1) {
          throw new WorkSourceConflictError("Duplicate GitHub identities require repair.");
        }
        const claimed = claimedConnections[0];
        if (claimed && claimed.ownerId !== ownerId) {
          throw new WorkSourceConflictError(
            "This GitHub identity is already connected to another Uredan account."
          );
        }
        if (claimed && claimed.id !== input.connectionId) {
          throw new WorkSourceConflictError(
            "The GitHub connection changed. Refresh and try again."
          );
        }
        const [existing] = await transaction
          .select({
            id: workSourceConnections.id,
            providerSubjectId: workSourceConnections.providerSubjectId
          })
          .from(workSourceConnections)
          .where(
            and(
              eq(workSourceConnections.ownerId, ownerId),
              eq(workSourceConnections.id, input.connectionId)
            )
          )
          .for("update")
          .limit(1);
        if (input.requireExisting && !existing) {
          throw new WorkSourceConflictError(
            "The GitHub connection changed. Refresh and try again."
          );
        }
        const claimedSubjects = await transaction
          .select()
          .from(integrationProviderSubjects)
          .where(
            and(
              eq(integrationProviderSubjects.provider, "github"),
              eq(integrationProviderSubjects.providerInstance, "github.com"),
              providerIdentityCandidateCondition(
                providerSubjectCandidates,
                integrationProviderSubjects.providerSubjectHash,
                integrationProviderSubjects.providerSubjectKeyVersion
              )
            )
          )
          .for("update")
          .limit(2);
        if (claimedSubjects.length > 1) {
          throw new WorkSourceConflictError("Duplicate GitHub identities require repair.");
        }
        let claimedSubject: (typeof claimedSubjects)[number] | undefined = claimedSubjects[0];
        if (claimedSubject && claimedSubject.ownerId !== ownerId) {
          const [subjectConnection] = await transaction
            .select({ id: workSourceConnections.id })
            .from(workSourceConnections)
            .where(
              and(
                eq(workSourceConnections.ownerId, claimedSubject.ownerId),
                eq(workSourceConnections.providerSubjectId, claimedSubject.id)
              )
            )
            .for("update")
            .limit(1);
          if (subjectConnection) {
            throw new WorkSourceConflictError(
              "This GitHub identity is already connected to another Uredan account."
            );
          }
          const [releasedSubject] = await transaction
            .delete(integrationProviderSubjects)
            .where(
              and(
                eq(integrationProviderSubjects.ownerId, claimedSubject.ownerId),
                eq(integrationProviderSubjects.id, claimedSubject.id),
                sql`not exists (
                  select 1 from ${workSourceConnections} connection
                   where connection.owner_id = ${claimedSubject.ownerId}
                     and connection.provider_subject_id = ${claimedSubject.id}
                )`
              )
            )
            .returning({ id: integrationProviderSubjects.id });
          if (!releasedSubject) {
            throw new WorkSourceConflictError(
              "This GitHub identity is already connected to another Uredan account."
            );
          }
          claimedSubject = undefined;
        }
        const [boundSubject] = existing?.providerSubjectId
          ? await transaction
              .select()
              .from(integrationProviderSubjects)
              .where(eq(integrationProviderSubjects.id, existing.providerSubjectId))
              .for("update")
              .limit(1)
          : [];
        if (boundSubject && boundSubject.ownerId !== ownerId) {
          throw new WorkSourceConflictError("The GitHub identity binding requires repair.");
        }
        if (boundSubject && claimedSubject && boundSubject.id !== claimedSubject.id) {
          throw new WorkSourceConflictError("Duplicate GitHub identities require repair.");
        }
        const subject = boundSubject ?? claimedSubject;
        const [savedSubject] = subject
          ? await transaction
              .update(integrationProviderSubjects)
              .set({
                providerSubjectHash: input.providerSubjectHash,
                providerSubjectKeyVersion: input.providerSubjectKeyVersion,
                updatedAt: now
              })
              .where(
                and(
                  eq(integrationProviderSubjects.ownerId, ownerId),
                  eq(integrationProviderSubjects.id, subject.id),
                  eq(integrationProviderSubjects.provider, "github"),
                  eq(integrationProviderSubjects.providerInstance, "github.com")
                )
              )
              .returning({ id: integrationProviderSubjects.id })
          : await transaction
              .insert(integrationProviderSubjects)
              .values({
                ownerId,
                provider: "github",
                providerInstance: "github.com",
                providerSubjectHash: input.providerSubjectHash,
                providerSubjectKeyVersion: input.providerSubjectKeyVersion,
                createdAt: now,
                updatedAt: now
              })
              .returning({ id: integrationProviderSubjects.id });
        if (!savedSubject) {
          throw new WorkSourceConflictError("The GitHub identity was not saved.");
        }
        const values = {
          providerInstance: "github.com",
          providerSubjectId: savedSubject.id,
          providerSubjectHash: input.providerSubjectHash,
          providerSubjectKeyVersion: input.providerSubjectKeyVersion,
          displayLogin: input.displayLogin,
          secretCiphertext: input.secret.ciphertext,
          secretNonce: input.secret.nonce,
          secretAuthTag: input.secret.authTag,
          secretKeyVersion: input.secret.keyVersion,
          accessTokenExpiresAt: input.accessTokenExpiresAt,
          refreshTokenExpiresAt: input.refreshTokenExpiresAt,
          ...(input.preserveRefreshState
            ? {}
            : {
                status: "healthy" as const,
                statusReason: null,
                consecutiveFailures: 0,
                retryNotBefore: null,
                lastConfirmedAt: now
              }),
          updatedAt: now
        };
        const [connection] = existing
          ? await transaction
              .update(workSourceConnections)
              .set(values)
              .where(
                and(
                  eq(workSourceConnections.ownerId, ownerId),
                  eq(workSourceConnections.id, input.connectionId)
                )
              )
              .returning()
          : await transaction
              .insert(workSourceConnections)
              .values({
                id: input.connectionId,
                ownerId,
                provider: "github",
                ...values,
                connectedAt: now,
                createdAt: now
              })
              .returning();
        if (!connection) throw new WorkSourceConflictError("The GitHub connection was not saved.");
        return connection;
      });
    },

    async updateConnectionGrant(
      ownerId: string,
      connectionId: string,
      input: Readonly<{
        secret: WorkSourceSecretEnvelope;
        accessTokenExpiresAt: Date | null;
        refreshTokenExpiresAt: Date | null;
      }>,
      now = new Date()
    ): Promise<boolean> {
      const [updated] = await database
        .update(workSourceConnections)
        .set({
          secretCiphertext: input.secret.ciphertext,
          secretNonce: input.secret.nonce,
          secretAuthTag: input.secret.authTag,
          secretKeyVersion: input.secret.keyVersion,
          accessTokenExpiresAt: input.accessTokenExpiresAt,
          refreshTokenExpiresAt: input.refreshTokenExpiresAt,
          updatedAt: now
        })
        .where(
          and(
            eq(workSourceConnections.ownerId, ownerId),
            eq(workSourceConnections.id, connectionId)
          )
        )
        .returning({ id: workSourceConnections.id });
      return Boolean(updated);
    },

    async markConnectionStatus(
      ownerId: string,
      connectionId: string,
      status: WorkSourceConnection["status"],
      statusReason: string | null,
      now = new Date(),
      retry: { consecutiveFailures: number; notBefore: Date } | null = null
    ): Promise<boolean> {
      const [updated] = await database
        .update(workSourceConnections)
        .set({
          status,
          statusReason,
          consecutiveFailures: status === "healthy" ? 0 : retry?.consecutiveFailures,
          retryNotBefore: status === "healthy" ? null : retry?.notBefore,
          lastConfirmedAt: status === "healthy" ? now : undefined,
          updatedAt: now
        })
        .where(
          and(
            eq(workSourceConnections.ownerId, ownerId),
            eq(workSourceConnections.id, connectionId)
          )
        )
        .returning({ id: workSourceConnections.id });
      return Boolean(updated);
    },

    async disconnect(ownerId: string, connectionId: string): Promise<boolean> {
      return database.transaction(async (transaction) => {
        await beginOwnerProjectionUpdate(transaction as unknown as Database, ownerId);
        const [deleted] = await transaction
          .delete(workSourceConnections)
          .where(
            and(
              eq(workSourceConnections.ownerId, ownerId),
              eq(workSourceConnections.id, connectionId)
            )
          )
          .returning({
            id: workSourceConnections.id,
            providerSubjectId: workSourceConnections.providerSubjectId
          });
        if (!deleted) return false;
        await acquireOwnerItemProjectionLocks(transaction as unknown as Database, ownerId);
        await refreshOwnerProjectionState(transaction as unknown as Database, ownerId, new Date());
        await transaction.delete(externalWorkItems).where(
          and(
            eq(externalWorkItems.ownerId, ownerId),
            eq(externalWorkItems.stale, true),
            sql`not exists (
                select 1 from ${taskExternalWorkLinks} link
                 where link.owner_id = ${ownerId} and link.item_id = ${externalWorkItems.id}
              )`
          )
        );
        if (deleted.providerSubjectId) {
          await transaction.delete(integrationProviderSubjects).where(
            and(
              eq(integrationProviderSubjects.ownerId, ownerId),
              eq(integrationProviderSubjects.id, deleted.providerSubjectId),
              sql`not exists (
                select 1 from ${workSourceConnections} connection
                 where connection.owner_id = ${ownerId}
                   and connection.provider_subject_id = ${deleted.providerSubjectId}
              )`
            )
          );
        }
        return true;
      });
    },

    async listInstallations(
      ownerId: string,
      connectionId?: string
    ): Promise<GithubInstallationObservation[]> {
      return database
        .select()
        .from(githubInstallationObservations)
        .where(
          and(
            eq(githubInstallationObservations.ownerId, ownerId),
            connectionId ? eq(githubInstallationObservations.connectionId, connectionId) : undefined
          )
        )
        .orderBy(
          desc(githubInstallationObservations.lastConfirmedAt),
          desc(githubInstallationObservations.installationHash)
        );
    },

    async getInstallationHash(
      ownerId: string,
      connectionId: string,
      installationId: string
    ): Promise<string | null> {
      const parsedOwnerId = z.uuid().parse(ownerId);
      const parsedConnectionId = z.uuid().parse(connectionId);
      const parsedInstallationId = z
        .string()
        .regex(/^[1-9][0-9]{0,19}$/)
        .parse(installationId);
      const installations = await database
        .select({ installationHash: githubInstallationObservations.installationHash })
        .from(githubInstallationObservations)
        .where(
          and(
            eq(githubInstallationObservations.ownerId, parsedOwnerId),
            eq(githubInstallationObservations.connectionId, parsedConnectionId),
            eq(githubInstallationObservations.installationId, parsedInstallationId)
          )
        )
        .orderBy(
          desc(githubInstallationObservations.lastConfirmedAt),
          desc(githubInstallationObservations.updatedAt),
          desc(githubInstallationObservations.installationHash)
        )
        .limit(2);
      if (installations.length > 1) {
        throw new WorkSourceConflictError("Duplicate GitHub installations require repair.");
      }
      return installations[0]?.installationHash ?? null;
    },

    async listRefreshTargetsByInstallationHash(
      installationHash: string
    ): Promise<Array<{ ownerId: string; connectionId: string }>> {
      return database
        .selectDistinct({
          ownerId: githubInstallationObservations.ownerId,
          connectionId: githubInstallationObservations.connectionId
        })
        .from(githubInstallationObservations)
        .where(eq(githubInstallationObservations.installationHash, installationHash));
    },

    async listRefreshTargetsByInstallationHashes(
      installationHashes: readonly string[]
    ): Promise<Array<{ ownerId: string; connectionId: string }>> {
      const hashes = normalizeDigestHashes(installationHashes);
      return database
        .selectDistinct({
          ownerId: githubInstallationObservations.ownerId,
          connectionId: githubInstallationObservations.connectionId
        })
        .from(githubInstallationObservations)
        .where(inArray(githubInstallationObservations.installationHash, hashes));
    },

    async listRefreshTargetsByInstallationIdentity(input: {
      installationId: string;
      installationHashes: readonly string[];
    }): Promise<Array<{ ownerId: string; connectionId: string }>> {
      const installationId = z
        .string()
        .regex(/^[1-9][0-9]{0,19}$/)
        .parse(input.installationId);
      const hashes = normalizeDigestHashes(input.installationHashes);
      return database
        .selectDistinct({
          ownerId: githubInstallationObservations.ownerId,
          connectionId: githubInstallationObservations.connectionId
        })
        .from(githubInstallationObservations)
        .where(
          or(
            eq(githubInstallationObservations.installationId, installationId),
            inArray(githubInstallationObservations.installationHash, hashes)
          )
        );
    },

    async listRefreshTargetsByProviderSubjectHash(
      providerSubjectHash: string
    ): Promise<Array<{ ownerId: string; connectionId: string }>> {
      return database
        .select({ ownerId: workSourceConnections.ownerId, connectionId: workSourceConnections.id })
        .from(workSourceConnections)
        .where(
          and(
            eq(workSourceConnections.provider, "github"),
            eq(workSourceConnections.providerSubjectHash, providerSubjectHash)
          )
        );
    },

    async listRefreshTargetsByProviderSubjectHashes(
      providerSubjectHashes: readonly WorkSourceProviderIdentityHash[]
    ): Promise<Array<{ ownerId: string; connectionId: string }>> {
      const candidates = normalizeProviderIdentityHashes(providerSubjectHashes);
      return database
        .selectDistinct({
          ownerId: workSourceConnections.ownerId,
          connectionId: workSourceConnections.id
        })
        .from(workSourceConnections)
        .leftJoin(
          integrationProviderSubjects,
          and(
            eq(integrationProviderSubjects.ownerId, workSourceConnections.ownerId),
            eq(integrationProviderSubjects.id, workSourceConnections.providerSubjectId),
            eq(integrationProviderSubjects.provider, workSourceConnections.provider),
            eq(
              integrationProviderSubjects.providerInstance,
              sql<string>`coalesce(${workSourceConnections.providerInstance}, 'github.com')`
            )
          )
        )
        .where(
          and(
            eq(workSourceConnections.provider, "github"),
            sql`coalesce(${workSourceConnections.providerInstance}, 'github.com') = 'github.com'`,
            or(
              providerIdentityCandidateCondition(
                candidates,
                workSourceConnections.providerSubjectHash,
                workSourceConnections.providerSubjectKeyVersion
              ),
              providerIdentityCandidateCondition(
                candidates,
                integrationProviderSubjects.providerSubjectHash,
                integrationProviderSubjects.providerSubjectKeyVersion
              )
            )
          )
        );
    },

    async replaceInstallations(
      ownerId: string,
      connectionId: string,
      installations: readonly GithubInstallationInput[],
      now = new Date()
    ): Promise<void> {
      const installation = githubInstallationObservations;
      const observation = externalWorkItemObservations;
      await database.transaction(async (transaction) => {
        await beginOwnerProjectionUpdate(transaction as unknown as Database, ownerId);
        await transaction
          .update(githubInstallationObservations)
          .set({ status: "stale", updatedAt: now })
          .where(
            and(
              eq(installation.ownerId, ownerId),
              eq(installation.connectionId, connectionId),
              sql`${installation.status} <> 'stale'`,
              sql`${installation.installationHash} not in (
                select jsonb_array_elements_text(${JSON.stringify(installations.map(({ installationHash }) => installationHash))}::jsonb)
              )`
            )
          );
        for (const snapshot of installations) {
          await transaction
            .insert(githubInstallationObservations)
            .values({
              ownerId,
              connectionId,
              ...snapshot,
              status: snapshot.status ?? "healthy",
              lastConfirmedAt: now,
              createdAt: now,
              updatedAt: now
            })
            .onConflictDoUpdate({
              target: [
                githubInstallationObservations.ownerId,
                githubInstallationObservations.connectionId,
                githubInstallationObservations.installationHash
              ],
              set: {
                installationId: snapshot.installationId,
                accountLabel: snapshot.accountLabel,
                repositorySelection: snapshot.repositorySelection,
                repositoryCount: snapshot.repositoryCount,
                status: snapshot.status ?? "healthy",
                lastConfirmedAt: sql`greatest(${installation.lastConfirmedAt}, excluded.last_confirmed_at)`,
                updatedAt: now
              },
              setWhere: sql`
                (${installation.installationId}, ${installation.accountLabel},
                 ${installation.repositorySelection}, ${installation.repositoryCount},
                 ${installation.status})
                is distinct from
                (excluded.installation_id, excluded.account_label,
                 excluded.repository_selection, excluded.repository_count, excluded.status)
                or ${installation.lastConfirmedAt} is null
                or ${installation.lastConfirmedAt} < excluded.last_confirmed_at
              `
            });
        }
        await transaction
          .update(externalWorkItemObservations)
          .set({ stale: true, updatedAt: now })
          .where(
            and(
              eq(observation.ownerId, ownerId),
              eq(observation.connectionId, connectionId),
              eq(observation.stale, false),
              sql`not exists (
                select 1 from ${githubInstallationObservations} installation
                 where installation.owner_id = ${ownerId}
                   and installation.connection_id = ${connectionId}
                   and installation.installation_hash = ${externalWorkItemObservations.installationHash}
                   and installation.status = 'healthy'
              )`
            )
          );
        await acquireOwnerItemProjectionLocks(transaction as unknown as Database, ownerId);
        await refreshOwnerProjectionState(transaction as unknown as Database, ownerId, now);
      });
    },

    async listInstallationLinkRepairCandidates(
      ownerId: string,
      connectionId: string,
      installationHash: string,
      input: Readonly<{ limit: number; repositoryNodeIds: readonly string[] }>
    ): Promise<readonly GithubLinkedItemRepairCandidate[]> {
      const limit = z.number().int().min(1).max(100).parse(input.limit);
      const repositoryNodeIds = [
        ...new Set(z.array(z.string().min(1).max(256)).max(10_000).parse(input.repositoryNodeIds))
      ];
      if (repositoryNodeIds.length === 0) return [];
      const rows = await database
        .selectDistinct({
          itemId: externalWorkItems.id,
          identityRepairAttemptedAt: externalWorkItems.identityRepairAttemptedAt,
          repositoryNodeId: externalWorkItems.repositoryNodeId,
          itemNodeId: externalWorkItems.itemNodeId,
          itemKind: externalWorkItems.itemKind,
          itemNumber: externalWorkItems.itemNumber
        })
        .from(externalWorkItems)
        .innerJoin(
          taskExternalWorkLinks,
          and(
            eq(taskExternalWorkLinks.ownerId, externalWorkItems.ownerId),
            eq(taskExternalWorkLinks.itemId, externalWorkItems.id),
            sql`coalesce(${taskExternalWorkLinks.state}, 'active') = 'active'`
          )
        )
        .innerJoin(
          externalWorkItemObservations,
          and(
            eq(externalWorkItemObservations.ownerId, externalWorkItems.ownerId),
            eq(externalWorkItemObservations.itemId, externalWorkItems.id),
            eq(externalWorkItemObservations.connectionId, connectionId),
            eq(externalWorkItemObservations.installationHash, installationHash)
          )
        )
        .where(
          and(
            eq(externalWorkItems.ownerId, ownerId),
            eq(externalWorkItems.provider, "github"),
            inArray(externalWorkItems.repositoryNodeId, repositoryNodeIds),
            sql`not exists (
              select 1
                from external_work_items duplicate_item
               where duplicate_item.owner_id = ${externalWorkItems.ownerId}
                 and duplicate_item.id <> ${externalWorkItems.id}
                 and duplicate_item.provider = ${externalWorkItems.provider}
                 and coalesce(duplicate_item.provider_instance, 'github.com') =
                     coalesce(${externalWorkItems.providerInstance}, 'github.com')
                 and coalesce(duplicate_item.resource_type, duplicate_item.item_kind) =
                     coalesce(${externalWorkItems.resourceType}, ${externalWorkItems.itemKind})
                 and coalesce(duplicate_item.provider_resource_id, duplicate_item.item_node_id) =
                     coalesce(${externalWorkItems.providerResourceId}, ${externalWorkItems.itemNodeId})
            )`,
            or(
              isNull(externalWorkItems.providerInstance),
              isNull(externalWorkItems.resourceType),
              isNull(externalWorkItems.providerResourceId),
              isNull(taskExternalWorkLinks.providerInstance),
              isNull(taskExternalWorkLinks.resourceType),
              isNull(taskExternalWorkLinks.providerResourceId),
              isNull(taskExternalWorkLinks.sourceIdentityDigest),
              isNull(taskExternalWorkLinks.state),
              isNull(taskExternalWorkLinks.relationshipMode),
              isNull(taskExternalWorkLinks.directionPolicyVersion)
            )
          )
        )
        .orderBy(
          sql`${externalWorkItems.identityRepairAttemptedAt} asc nulls first`,
          asc(externalWorkItems.id)
        )
        .limit(limit);
      return rows.map(({ identityRepairAttemptedAt: _attemptedAt, ...candidate }) => candidate);
    },

    async replaceInstallationItems(
      ownerId: string,
      connectionId: string,
      installationHash: string,
      observations: readonly ExternalWorkObservationInput[],
      now = new Date(),
      repairAttemptedItemIds: readonly string[] = []
    ): Promise<void> {
      const observationTable = externalWorkItemObservations;
      const observationScope = and(
        eq(observationTable.ownerId, ownerId),
        eq(observationTable.connectionId, connectionId),
        eq(observationTable.installationHash, installationHash)
      );
      const confirmedObservations = normalizeConfirmedObservations(observations);
      const parsedRepairAttemptedItemIds = [
        ...new Set(z.array(z.uuid()).max(100).parse(repairAttemptedItemIds))
      ];
      await database.transaction(async (transaction) => {
        await beginOwnerProjectionUpdate(transaction as unknown as Database, ownerId);
        await validateConfirmedObservationDigests(
          transaction as unknown as Database,
          ownerId,
          confirmedObservations
        );
        const installation = githubInstallationObservations;
        const [activeInstallation] = await transaction
          .select({ installationHash: installation.installationHash })
          .from(installation)
          .where(
            and(
              eq(installation.ownerId, ownerId),
              eq(installation.connectionId, connectionId),
              eq(installation.installationHash, installationHash),
              eq(installation.status, "healthy")
            )
          )
          .for("share");
        if (!activeInstallation) {
          throw new WorkSourceConflictError("The GitHub installation is no longer available.");
        }
        // A deployed older refresher can already hold observation locks
        // before it tries to lock items. Keep that order during rollout.
        await transaction.execute(sql`
          select count(*) from (
            select ${observationTable.itemId}
              from ${observationTable}
             where ${observationScope}
             order by ${observationTable.itemId}
             for no key update
          ) locked_observations
        `);
        await acquireOwnerItemProjectionLocks(transaction as unknown as Database, ownerId);
        const retainedItemsByResourceId = new Map<string, RetainedExternalWorkItem[]>();
        const resourceIds = confirmedObservations.map(({ itemNodeId }) => itemNodeId);
        const retainedLookupBatchSize = 250;
        for (let offset = 0; offset < resourceIds.length; offset += retainedLookupBatchSize) {
          const resourceIdBatch = resourceIds.slice(offset, offset + retainedLookupBatchSize);
          const retainedItems = await transaction
            .select({
              id: externalWorkItems.id,
              providerInstance: externalWorkItems.providerInstance,
              resourceType: externalWorkItems.resourceType,
              providerResourceId: externalWorkItems.providerResourceId,
              itemNodeId: externalWorkItems.itemNodeId,
              itemKind: externalWorkItems.itemKind,
              repositoryOwner: externalWorkItems.repositoryOwner,
              repositoryName: externalWorkItems.repositoryName,
              itemNumber: externalWorkItems.itemNumber,
              title: externalWorkItems.title,
              lifecycleState: externalWorkItems.lifecycleState,
              externalUrl: externalWorkItems.externalUrl,
              lastConfirmedAt: externalWorkItems.lastConfirmedAt,
              stale: externalWorkItems.stale,
              providerUpdatedAt: externalWorkItems.providerUpdatedAt
            })
            .from(externalWorkItems)
            .where(
              and(
                eq(externalWorkItems.ownerId, ownerId),
                eq(externalWorkItems.provider, "github"),
                sql`coalesce(${externalWorkItems.providerInstance}, 'github.com') = 'github.com'`,
                or(
                  inArray(externalWorkItems.itemNodeId, resourceIdBatch),
                  inArray(
                    sql<string>`coalesce(${externalWorkItems.providerResourceId}, ${externalWorkItems.itemNodeId})`,
                    resourceIdBatch
                  )
                )
              )
            )
            .orderBy(asc(externalWorkItems.id));
          const requestedResourceIds = new Set(resourceIdBatch);
          for (const retainedItem of retainedItems) {
            const matchingResourceIds = new Set([
              retainedItem.itemNodeId,
              retainedItem.providerResourceId ?? retainedItem.itemNodeId
            ]);
            for (const resourceId of matchingResourceIds) {
              if (!requestedResourceIds.has(resourceId)) continue;
              const matches = retainedItemsByResourceId.get(resourceId) ?? [];
              matches.push(retainedItem);
              retainedItemsByResourceId.set(resourceId, matches);
            }
          }
        }
        if (parsedRepairAttemptedItemIds.length > 0) {
          await transaction
            .update(externalWorkItems)
            .set({ identityRepairAttemptedAt: now })
            .where(
              and(
                eq(externalWorkItems.ownerId, ownerId),
                inArray(externalWorkItems.id, parsedRepairAttemptedItemIds)
              )
            );
        }
        const confirmationOnlyItemIds: string[] = [];
        const confirmedIdentities: ConfirmedSourceIdentity[] = [];
        const confirmedObservationRows: Array<typeof externalWorkItemObservations.$inferInsert> =
          [];
        for (const observation of confirmedObservations) {
          const retainedItems = retainedItemsByResourceId.get(observation.itemNodeId) ?? [];
          if (retainedItems.length > 1) {
            throw new WorkSourceConflictError(
              sourceIdentityMismatchMessage,
              "source_identity_mismatch"
            );
          }
          const [retainedItem] = retainedItems;
          if (
            retainedItem &&
            ((retainedItem.providerInstance !== null &&
              retainedItem.providerInstance !== "github.com") ||
              (retainedItem.resourceType ?? retainedItem.itemKind) !== observation.itemKind ||
              (retainedItem.providerResourceId ?? retainedItem.itemNodeId) !==
                observation.itemNodeId)
          ) {
            throw new WorkSourceConflictError(
              sourceIdentityMismatchMessage,
              "source_identity_mismatch"
            );
          }
          const identity = {
            providerInstance: "github.com" as const,
            resourceType: observation.itemKind,
            providerResourceId: observation.itemNodeId
          };
          const snapshot = {
            repositoryOwner: observation.repositoryOwner,
            repositoryName: observation.repositoryName,
            itemNumber: observation.itemNumber,
            title: observation.title,
            lifecycleState: observation.lifecycleState,
            externalUrl: observation.externalUrl,
            providerUpdatedAt: observation.providerUpdatedAt
          };
          let itemId: string;
          if (retainedItem) {
            itemId = retainedItem.id;
            // Keep the legacy repository node stable across a repository move.
            // Compare all mutable fields because GitHub may return metadata
            // changes at the same provider timestamp.
            const snapshotChanged =
              observation.providerUpdatedAt >= retainedItem.providerUpdatedAt &&
              (observation.providerUpdatedAt > retainedItem.providerUpdatedAt ||
                snapshot.repositoryOwner !== retainedItem.repositoryOwner ||
                snapshot.repositoryName !== retainedItem.repositoryName ||
                snapshot.itemNumber !== retainedItem.itemNumber ||
                snapshot.title !== retainedItem.title ||
                snapshot.lifecycleState !== retainedItem.lifecycleState ||
                snapshot.externalUrl !== retainedItem.externalUrl);
            const identityChanged =
              retainedItem.providerInstance === null ||
              retainedItem.resourceType === null ||
              retainedItem.providerResourceId === null;
            const projectionChanged = snapshotChanged || identityChanged || retainedItem.stale;
            const confirmationAdvanced = now > retainedItem.lastConfirmedAt;
            if (projectionChanged) {
              await transaction
                .update(externalWorkItems)
                .set({
                  ...(identityChanged ? identity : {}),
                  ...(snapshotChanged ? snapshot : {}),
                  stale: retainedItem.stale ? false : undefined,
                  lastConfirmedAt: confirmationAdvanced ? now : undefined,
                  updatedAt: now
                })
                .where(
                  and(eq(externalWorkItems.ownerId, ownerId), eq(externalWorkItems.id, itemId))
                );
            } else if (confirmationAdvanced) {
              confirmationOnlyItemIds.push(itemId);
            }
          } else {
            const [item] = await transaction
              .insert(externalWorkItems)
              .values({
                ...identity,
                ...snapshot,
                ownerId,
                provider: "github",
                repositoryNodeId: observation.repositoryNodeId,
                itemNodeId: observation.itemNodeId,
                itemKind: observation.itemKind,
                lastConfirmedAt: now,
                createdAt: now,
                updatedAt: now
              })
              .returning({ id: externalWorkItems.id });
            if (!item) throw new WorkSourceConflictError("A GitHub work item was not saved.");
            itemId = item.id;
          }
          confirmedIdentities.push({
            itemId,
            provider: "github",
            providerInstance: "github.com",
            resourceType: observation.itemKind,
            providerResourceId: observation.itemNodeId,
            sourceIdentityDigest: observation.sourceIdentityDigest
          });
          confirmedObservationRows.push({
            ownerId,
            itemId,
            connectionId,
            installationHash,
            relationship: observation.relationship,
            lastConfirmedAt: now,
            stale: false,
            createdAt: now,
            updatedAt: now
          });
        }
        // Keep exact confirmation times for retention and the available-work
        // contracts. Most rows need only this batched timestamp update.
        if (confirmationOnlyItemIds.length > 0) {
          await transaction
            .update(externalWorkItems)
            .set({ lastConfirmedAt: now })
            .where(
              and(
                eq(externalWorkItems.ownerId, ownerId),
                sql`${externalWorkItems.id} in (
                  select item_id::uuid
                    from jsonb_array_elements_text(${JSON.stringify(confirmationOnlyItemIds)}::jsonb) as confirmed(item_id)
                )`
              )
            );
        }
        const observationWriteBatchSize = 250;
        for (
          let offset = 0;
          offset < confirmedObservationRows.length;
          offset += observationWriteBatchSize
        ) {
          await transaction
            .insert(externalWorkItemObservations)
            .values(confirmedObservationRows.slice(offset, offset + observationWriteBatchSize))
            .onConflictDoUpdate({
              target: [
                externalWorkItemObservations.ownerId,
                externalWorkItemObservations.itemId,
                externalWorkItemObservations.connectionId,
                externalWorkItemObservations.installationHash
              ],
              set: {
                relationship: sql`excluded.relationship`,
                lastConfirmedAt: sql`greatest(${observationTable.lastConfirmedAt}, excluded.last_confirmed_at)`,
                stale: false,
                updatedAt: sql`case
                  when ${observationTable.stale} or ${observationTable.relationship} is distinct from excluded.relationship
                  then excluded.updated_at else ${observationTable.updatedAt} end`
              },
              setWhere: sql`
                ${observationTable.stale} or ${observationTable.relationship} is distinct from excluded.relationship
                or ${observationTable.lastConfirmedAt} < excluded.last_confirmed_at
              `
            });
        }
        await transaction
          .update(observationTable)
          .set({ stale: true, updatedAt: now })
          .where(
            and(
              observationScope,
              eq(observationTable.stale, false),
              sql`${observationTable.itemId} not in (
                select item_id::uuid
                  from jsonb_array_elements_text(${JSON.stringify(confirmedIdentities.map(({ itemId }) => itemId))}::jsonb) as confirmed(item_id)
              )`
            )
          );
        await refreshOwnerProjectionState(
          transaction as unknown as Database,
          ownerId,
          now,
          confirmedIdentities
        );
      });
    },

    async listAvailable(
      ownerId: string,
      input: Readonly<{
        query?: string;
        connectionId?: string;
        sourceOrganization?: string;
        sourceContainer?: string;
        itemKind?: "issue" | "pull_request" | "discussion";
        allowedItemKinds?: ReadonlyArray<"issue" | "pull_request" | "discussion">;
        lifecycleState?: "open" | "draft" | "closed" | "merged";
        relationship?: "none" | "assigned" | "review_requested" | "author";
        updatedAfter?: string;
        pageSize: number;
        cursor?: string;
      }>
    ): Promise<{
      items: AvailableWorkItemRow[];
      nextCursor: string | null;
      facets: {
        organizations: string[];
        repositories: Array<{ owner: string; name: string; sourceContainer: string }>;
      };
    }> {
      const cursor = decodeCursor(input.cursor);
      const availableItem = alias(externalWorkItems, "available_item");
      const availableItemId = sql<string>`${sql.identifier("available_item")}.${sql.identifier("id")}`;
      const availableItemProvider = sql<string>`${sql.identifier("available_item")}.${sql.identifier("provider")}`;
      const availableItemProviderUpdatedAt = sql<Date>`${sql.identifier("available_item")}.${sql.identifier("provider_updated_at")}`;
      const effectiveProviderInstance = sql<string>`coalesce(${availableItem.providerInstance}, 'github.com')`;
      const effectiveResourceType = sql<string>`coalesce(${availableItem.resourceType}, ${availableItem.itemKind})`;
      const effectiveProviderResourceId = sql<string>`coalesce(${availableItem.providerResourceId}, ${availableItem.itemNodeId})`;
      const observedItem = alias(externalWorkItems, "available_observed_item");
      const observedProviderInstance = sql<string>`coalesce(${observedItem.providerInstance}, 'github.com')`;
      const observedResourceType = sql<string>`coalesce(${observedItem.resourceType}, ${observedItem.itemKind})`;
      const observedProviderResourceId = sql<string>`coalesce(${observedItem.providerResourceId}, ${observedItem.itemNodeId})`;
      const observationSummary = database
        .select({
          provider: observedItem.provider,
          providerInstance: observedProviderInstance.as("provider_instance"),
          resourceType: observedResourceType.as("resource_type"),
          providerResourceId: observedProviderResourceId.as("provider_resource_id"),
          relationship: sql<AvailableWorkItemRow["relationship"]>`(
            array_agg(
              ${externalWorkItemObservations.relationship}
              order by case ${externalWorkItemObservations.relationship}
                when 'review_requested' then 0 when 'assigned' then 1
                when 'author' then 2 else 3 end,
                ${externalWorkItemObservations.lastConfirmedAt} desc
            )
          )[1]`.as("relationship"),
          accountLabels: sql<string[]>`coalesce(
            jsonb_agg(
              distinct ${githubInstallationObservations.accountLabel}
              order by ${githubInstallationObservations.accountLabel}
            ) filter (where ${githubInstallationObservations.status} = 'healthy'),
            '[]'::jsonb
          )`.as("account_labels"),
          connectionMatches: input.connectionId
            ? sql<boolean>`bool_or(${externalWorkItemObservations.connectionId} = ${input.connectionId})`.as(
                "connection_matches"
              )
            : sql<boolean>`true`.as("connection_matches")
        })
        .from(externalWorkItemObservations)
        .innerJoin(
          observedItem,
          and(
            eq(observedItem.ownerId, externalWorkItemObservations.ownerId),
            eq(observedItem.id, externalWorkItemObservations.itemId)
          )
        )
        .leftJoin(
          githubInstallationObservations,
          and(
            eq(githubInstallationObservations.ownerId, externalWorkItemObservations.ownerId),
            eq(
              githubInstallationObservations.connectionId,
              externalWorkItemObservations.connectionId
            ),
            eq(
              githubInstallationObservations.installationHash,
              externalWorkItemObservations.installationHash
            )
          )
        )
        .where(
          and(
            eq(externalWorkItemObservations.ownerId, ownerId),
            eq(externalWorkItemObservations.stale, false)
          )
        )
        .groupBy(
          observedItem.provider,
          observedProviderInstance,
          observedResourceType,
          observedProviderResourceId
        )
        .as("available_observation_summary");
      const summaryProviderInstance = sql<string>`${sql.identifier("available_observation_summary")}.${sql.identifier("provider_instance")}`;
      const summaryResourceType = sql<string>`${sql.identifier("available_observation_summary")}.${sql.identifier("resource_type")}`;
      const summaryProviderResourceId = sql<string>`${sql.identifier("available_observation_summary")}.${sql.identifier("provider_resource_id")}`;
      const summaryRelationship = sql<
        AvailableWorkItemRow["relationship"]
      >`${sql.identifier("available_observation_summary")}.${sql.identifier("relationship")}`;
      const summaryAccountLabels = sql<
        string[]
      >`${sql.identifier("available_observation_summary")}.${sql.identifier("account_labels")}`;
      const summaryConnectionMatches = sql<boolean>`${sql.identifier("available_observation_summary")}.${sql.identifier("connection_matches")}`;

      const linkedItem = alias(externalWorkItems, "available_linked_item");
      const linkedFromItem = database
        .selectDistinct({
          provider: linkedItem.provider,
          providerInstance: sql<string>`coalesce(${linkedItem.providerInstance}, 'github.com')`.as(
            "provider_instance"
          ),
          resourceType:
            sql<string>`coalesce(${linkedItem.resourceType}, ${linkedItem.itemKind})`.as(
              "resource_type"
            ),
          providerResourceId:
            sql<string>`coalesce(${linkedItem.providerResourceId}, ${linkedItem.itemNodeId})`.as(
              "provider_resource_id"
            )
        })
        .from(taskExternalWorkLinks)
        .innerJoin(
          linkedItem,
          and(
            eq(linkedItem.ownerId, taskExternalWorkLinks.ownerId),
            eq(linkedItem.id, taskExternalWorkLinks.itemId)
          )
        )
        .where(
          and(
            eq(taskExternalWorkLinks.ownerId, ownerId),
            sql`coalesce(${taskExternalWorkLinks.state}, 'active') = 'active'`
          )
        );
      const linkedFromRawIdentity = database
        .selectDistinct({
          provider: taskExternalWorkLinks.provider,
          providerInstance: sql<string>`${taskExternalWorkLinks.providerInstance}`.as(
            "provider_instance"
          ),
          resourceType: sql<string>`${taskExternalWorkLinks.resourceType}`.as("resource_type"),
          providerResourceId: sql<string>`${taskExternalWorkLinks.providerResourceId}`.as(
            "provider_resource_id"
          )
        })
        .from(taskExternalWorkLinks)
        .where(
          and(
            eq(taskExternalWorkLinks.ownerId, ownerId),
            sql`coalesce(${taskExternalWorkLinks.state}, 'active') = 'active'`,
            isNotNull(taskExternalWorkLinks.providerInstance),
            isNotNull(taskExternalWorkLinks.resourceType),
            isNotNull(taskExternalWorkLinks.providerResourceId)
          )
        );
      const linkedIdentities = union(linkedFromItem, linkedFromRawIdentity).as(
        "available_linked_identities"
      );
      const linkedProviderInstance = sql<string>`${sql.identifier("available_linked_identities")}.${sql.identifier("provider_instance")}`;
      const linkedResourceType = sql<string>`${sql.identifier("available_linked_identities")}.${sql.identifier("resource_type")}`;
      const linkedProviderResourceId = sql<string>`${sql.identifier("available_linked_identities")}.${sql.identifier("provider_resource_id")}`;
      const relationship = sql<
        AvailableWorkItemRow["relationship"]
      >`coalesce(${summaryRelationship}, 'none')`;
      const accountLabels = sql<string[]>`coalesce(${summaryAccountLabels}, '[]'::jsonb)`;
      const connectionMatches = input.connectionId
        ? sql<boolean>`coalesce(${summaryConnectionMatches}, false)`
        : sql<boolean>`true`;
      const linked = sql<boolean>`${linkedIdentities.provider} is not null`;
      const candidates = database
        .select({
          ...getTableColumns(availableItem),
          effectiveProviderInstance: effectiveProviderInstance.as("effective_provider_instance"),
          effectiveResourceType: effectiveResourceType.as("effective_resource_type"),
          effectiveProviderResourceId: effectiveProviderResourceId.as(
            "effective_provider_resource_id"
          ),
          relationship: relationship.as("relationship"),
          accountLabels: accountLabels.as("account_labels"),
          connectionMatches: connectionMatches.as("connection_matches"),
          linked: linked.as("linked"),
          identityRank: sql<number>`row_number() over (
              partition by ${availableItemProvider}, ${effectiveProviderInstance},
                           ${effectiveProviderResourceId}, ${effectiveResourceType}
              order by ${availableItemProviderUpdatedAt} desc, ${availableItemId} desc
            )`.as("identity_rank")
        })
        .from(availableItem)
        .leftJoin(
          observationSummary,
          and(
            eq(observationSummary.provider, availableItem.provider),
            eq(summaryProviderInstance, effectiveProviderInstance),
            eq(summaryResourceType, effectiveResourceType),
            eq(summaryProviderResourceId, effectiveProviderResourceId)
          )
        )
        .leftJoin(
          linkedIdentities,
          and(
            eq(linkedIdentities.provider, availableItem.provider),
            eq(linkedProviderInstance, effectiveProviderInstance),
            eq(linkedResourceType, effectiveResourceType),
            eq(linkedProviderResourceId, effectiveProviderResourceId)
          )
        )
        .where(and(eq(availableItem.ownerId, ownerId), eq(availableItem.stale, false)))
        .as("available_work_candidates");
      const filters: Array<SQL | undefined> = [
        eq(candidates.identityRank, 1),
        input.lifecycleState
          ? eq(candidates.lifecycleState, input.lifecycleState)
          : inArray(candidates.lifecycleState, ["open", "draft"]),
        input.itemKind ? eq(candidates.effectiveResourceType, input.itemKind) : undefined,
        input.allowedItemKinds && input.allowedItemKinds.length > 0
          ? inArray(candidates.effectiveResourceType, [...input.allowedItemKinds])
          : undefined,
        input.sourceOrganization
          ? eq(candidates.repositoryOwner, input.sourceOrganization)
          : undefined,
        input.sourceContainer
          ? eq(
              sql<string>`${candidates.repositoryOwner} || '/' || ${candidates.repositoryName}`,
              input.sourceContainer
            )
          : undefined,
        input.query
          ? or(
              sql<boolean>`position(lower(${input.query}) in lower(${candidates.title})) > 0`,
              sql<boolean>`position(lower(${input.query}) in lower(${candidates.repositoryOwner} || '/' || ${candidates.repositoryName})) > 0`,
              sql<boolean>`${candidates.itemNumber}::text = ${input.query}`
            )
          : undefined,
        input.connectionId ? eq(candidates.connectionMatches, true) : undefined,
        input.relationship ? eq(candidates.relationship, input.relationship) : undefined,
        input.updatedAfter
          ? gte(candidates.providerUpdatedAt, new Date(input.updatedAfter))
          : undefined,
        eq(candidates.linked, false),
        cursor
          ? or(
              lt(candidates.providerUpdatedAt, cursor.at),
              and(eq(candidates.providerUpdatedAt, cursor.at), lt(candidates.id, cursor.id))
            )
          : undefined
      ];
      const [rows, facetRows] = await Promise.all([
        database
          .select()
          .from(candidates)
          .where(and(...filters))
          .orderBy(desc(candidates.providerUpdatedAt), desc(candidates.id))
          .limit(input.pageSize + 1),
        database
          .selectDistinct({
            owner: candidates.repositoryOwner,
            name: candidates.repositoryName
          })
          .from(candidates)
          .where(
            and(
              eq(candidates.identityRank, 1),
              inArray(candidates.lifecycleState, ["open", "draft"]),
              eq(candidates.linked, false)
            )
          )
          .orderBy(asc(candidates.repositoryOwner), asc(candidates.repositoryName))
          .limit(1_000)
      ]);
      const page = rows
        .slice(0, input.pageSize)
        .map(
          ({
            identityRank: _identityRank,
            effectiveProviderInstance: _effectiveProviderInstance,
            effectiveResourceType: _effectiveResourceType,
            effectiveProviderResourceId: _effectiveProviderResourceId,
            connectionMatches: _connectionMatches,
            linked: _linked,
            ...row
          }) => row
        );
      return {
        items: page,
        facets: {
          organizations: [...new Set(facetRows.map(({ owner }) => owner))].slice(0, 250),
          repositories: facetRows.map(({ owner, name }) => ({
            owner,
            name,
            sourceContainer: `${owner}/${name}`
          }))
        },
        nextCursor:
          rows.length > input.pageSize && page.length > 0 ? encodeCursor(page.at(-1)!) : null
      };
    },

    async recordWebhookDelivery(
      input: {
        deliveryHash: string;
        event: string;
        action: string;
        outcome: "accepted" | "ignored";
        target?: GithubWebhookTarget;
        urgent: boolean;
      },
      now = new Date()
    ): Promise<{ recorded: boolean; queued: boolean; urgentTargets: GithubRefreshTarget[] }> {
      return database.transaction(async (transaction) => {
        const { deliveryHash, event, action, outcome, target, urgent } = input;
        const [inserted] = await transaction
          .insert(githubWebhookDeliveries)
          .values({
            deliveryHash,
            event,
            action,
            outcome,
            createdAt: now,
            expiresAt: new Date(now.getTime() + 30 * 24 * 60 * 60_000)
          })
          .onConflictDoNothing()
          .returning({ deliveryHash: githubWebhookDeliveries.deliveryHash });
        const urgentTargets: GithubRefreshTarget[] = [];
        if (!inserted || outcome !== "accepted" || !target) {
          return { recorded: Boolean(inserted), queued: false, urgentTargets };
        }

        const repository = createWorkSourceRepository(transaction as unknown as Database);
        const targets =
          target.kind === "installation"
            ? await repository.listRefreshTargetsByInstallationIdentity(target)
            : await repository.listRefreshTargetsByProviderSubjectHashes(target.subjectHashes);
        // Keep the lock order stable when multiple deliveries fan out to the
        // same set of connections. Store no per-item webhook payload data.
        targets.sort((left, right) => left.connectionId.localeCompare(right.connectionId));
        const connection = workSourceConnections;
        let queued = false;
        for (const candidate of targets) {
          const [updated] = await transaction
            .update(connection)
            .set({ webhookRefreshRequestedAt: now, webhookRefreshUrgent: urgent })
            .where(
              and(
                eq(connection.ownerId, candidate.ownerId),
                eq(connection.id, candidate.connectionId),
                eq(connection.provider, "github"),
                urgent
                  ? sql`${connection.webhookRefreshUrgent} is distinct from true`
                  : and(
                      isNull(connection.webhookRefreshRequestedAt),
                      inArray(connection.status, ["healthy", "syncing", "stale"])
                    )
              )
            )
            .returning({ id: connection.id });
          if (!updated) continue;
          queued = true;
          if (urgent && urgentTargets.length < 8) urgentTargets.push(candidate);
        }
        return { recorded: true, queued, urgentTargets };
      });
    },

    async maintenance(now = new Date()): Promise<{
      expiredDeliveries: number;
      expiredMutationReceipts: number;
      expiredUnlinkedItems: number;
    }> {
      const [deliveries, receipts, items] = await database.transaction(async (transaction) => {
        const deliveries = await transaction
          .delete(githubWebhookDeliveries)
          .where(lte(githubWebhookDeliveries.expiresAt, now))
          .returning({ id: githubWebhookDeliveries.deliveryHash });
        const receipts = await transaction
          .delete(workSourceMutationReceipts)
          .where(
            lte(workSourceMutationReceipts.createdAt, new Date(now.getTime() - 30 * 86_400_000))
          )
          .returning({ id: workSourceMutationReceipts.idempotencyKey });
        const itemCutoff = new Date(now.getTime() - 7 * 86_400_000);
        const itemResult = await transaction.execute(sql`
          with cleanup_candidates as materialized (
            select item.owner_id, item.id
              from ${externalWorkItems} item
             where item.last_confirmed_at <= ${itemCutoff}
               and not exists (
                 select 1 from ${taskExternalWorkLinks} link
                  where link.owner_id = item.owner_id
                    and link.item_id = item.id
               )
             order by item.last_confirmed_at, item.id
             for update skip locked
             limit 500
          )
          delete from ${externalWorkItems} item
                using cleanup_candidates candidate
           where item.owner_id = candidate.owner_id
             and item.id = candidate.id
             and item.last_confirmed_at <= ${itemCutoff}
             and not exists (
               select 1 from ${taskExternalWorkLinks} link
                where link.owner_id = item.owner_id
                  and link.item_id = item.id
             )
          returning item.id
        `);
        const items = queryResultRows<{ id: string }>(itemResult);
        await transaction.delete(integrationProviderSubjects).where(
          sql`not exists (
            select 1 from ${workSourceConnections} connection
             where connection.owner_id = ${integrationProviderSubjects.ownerId}
               and connection.provider_subject_id = ${integrationProviderSubjects.id}
          ) and not exists (
            select 1 from ${integrationConnections} connection
             where connection.owner_id = ${integrationProviderSubjects.ownerId}
               and connection.provider_subject_id = ${integrationProviderSubjects.id}
          )`
        );
        return [deliveries, receipts, items] as const;
      });
      return {
        expiredDeliveries: deliveries.length,
        expiredMutationReceipts: receipts.length,
        expiredUnlinkedItems: items.length
      };
    }
  };
}

export type WorkSourceRepository = ReturnType<typeof createWorkSourceRepository>;
