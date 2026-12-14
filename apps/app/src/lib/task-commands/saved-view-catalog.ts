import type { ProjectedEntityRecord } from "../planner-replica/entity-projection";
import type { PlannerReplicaEntityMutationInput } from "../planner-replica/task-operations";
import {
  PLANNER_SYNC_SCHEMA_VERSION,
  SYNC_MUTATION_GATES,
  syncMutationKindsQueueable
} from "../planner-sync-protocol";
import {
  listSortOrder,
  normalizedLabelName,
  provisionalListSortKey,
  type OrderAnchors
} from "../planner-sync-protocol/anchored-order";
import { savedViewMove, savedViewNameTaken } from "../planner-sync-protocol/saved-view-retry";
import { TaskCommandNeedsConnectionError, type TaskCommandContext } from "./context";

/**
 * Saved-view commands for Tasks' **Save view**, **Rename saved view**, **Move up**, **Move down**,
 * **Archive saved view** with its Undo, and **Restore** (ADR 0055, Track B step B3; offline catalog
 * UX amendment "saved-view edits"). Each saves its change on this device while the server
 * advertises all four saved-view kinds and the replica holds the saved-view snapshot; otherwise
 * it returns `online` and Tasks keeps today's request, or it needs a connection offline.
 */

/**
 * The saved-view kinds Tasks' edits use; they save on the device only all together, for the
 * reason `LABEL_EDIT_KINDS` gives: Tasks shows the replica's views only while they do.
 */
export const SAVED_VIEW_EDIT_KINDS = [
  "saved-view-create",
  "saved-view-update",
  "saved-view-move",
  "saved-view-set-archived"
] as const;

type SavedViewEditKind = (typeof SAVED_VIEW_EDIT_KINDS)[number];

/** A saved view as the replica shows it: the server's row with this device's queued changes. */
export type CatalogSavedView = {
  id: string;
  name: string;
  normalizedName: string;
  definition: Record<string, unknown>;
  sortKey: number;
  archivedAt: string | null;
  version: number;
  createdAt: string;
  /** The view's latest revision, or null while its create is still queued. */
  revision: string | null;
  /** This device still holds a change to it. */
  pending: boolean;
};

export type SavedViewCommandResult =
  /** The kinds are not advertised, or the snapshot is not held: keep the online request. */
  | { route: "online" }
  /** Saved on this device: every saved view as the replica now shows it. */
  | { route: "outbox"; views: CatalogSavedView[] };

/** A change the server would refuse, refused before anything is saved. */
export class SavedViewCommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SavedViewCommandError";
  }
}

const MAX_SAVED_VIEW_NAME_LENGTH = 100;
const SAVED_VIEW_LIMIT = 100;

/**
 * The replica's saved views in the server's order: the active ones, then the archived ones, each
 * by key, then creation time, then ID.
 */
export function catalogSavedViews(
  records: readonly ProjectedEntityRecord<"saved-view">[]
): CatalogSavedView[] {
  return records
    .map(({ id, entity, revision, pending }) => ({
      id,
      name: entity.name,
      normalizedName: normalizedLabelName(entity.name),
      definition: entity.definition,
      sortKey: entity.sortKey,
      archivedAt: entity.archivedAt,
      version: entity.version,
      createdAt: entity.createdAt,
      revision,
      pending
    }))
    .sort(
      (left, right) =>
        Number(left.archivedAt !== null) - Number(right.archivedAt !== null) ||
        listSortOrder(left, right)
    );
}

/**
 * Whether Tasks' saved-view edits save on this device now: the server advertises every
 * saved-view kind, and `views` (the replica's views, null until it holds the snapshot) is loaded.
 * While true, the saved-view controls stay enabled offline.
 */
export function savedViewEditsSaveOnDevice(
  context: TaskCommandContext,
  views: readonly unknown[] | null
): boolean {
  return views !== null && savedViewKindsQueueable(context);
}

function savedViewKindsQueueable(context: TaskCommandContext): boolean {
  return syncMutationKindsQueueable(
    SAVED_VIEW_EDIT_KINDS,
    context.replica.getSnapshot().syncFeatures,
    SYNC_MUTATION_GATES
  );
}

/**
 * **Save view**: a view with the ID Tasks generated, after the last active view, as the server
 * places it. Its definition is the current filters; the server checks the Lists and labels they
 * name, and a queued view waits behind a create of one that needs attention.
 */
export async function createSavedViewCommand(
  context: TaskCommandContext,
  input: { id: string; name: string; definition: Record<string, unknown> }
): Promise<SavedViewCommandResult> {
  const route = await savedViewRoute(context, "saved-view-create");
  if (route.route === "online") return route;
  const name = savedViewName(input.name);
  unusedName(route.views, name, input.id);
  if (route.views.length >= SAVED_VIEW_LIMIT) {
    throw new SavedViewCommandError("At most 100 saved views can be active or archived.");
  }
  const last = route.views.filter(({ archivedAt }) => archivedAt === null).at(-1);
  return await save(context, {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    entityKind: "saved-view",
    entityId: input.id,
    baseRevision: null,
    kind: "saved-view-create",
    view: {
      name,
      definition: input.definition,
      sortKey: provisionalListSortKey(last?.sortKey, undefined)
    }
  });
}

/** **Rename saved view**: the new name, expecting the current one. The same name saves nothing. */
export async function renameSavedViewCommand(
  context: TaskCommandContext,
  viewId: string,
  nextName: string
): Promise<SavedViewCommandResult> {
  const route = await savedViewRoute(context, "saved-view-update");
  if (route.route === "online") return route;
  const view = existingView(route.views, viewId);
  const name = savedViewName(nextName);
  if (name === view.name) return route;
  unusedName(route.views, name, viewId);
  return await save(context, {
    ...viewBase(view),
    kind: "saved-view-update",
    values: { name },
    expected: { name: view.name }
  });
}

/**
 * **Move up** and **Move down**: the view to `targetIndex` among the active views, as one move
 * between its new neighbours there. Its provisional key shows it there until the server's
 * arrives.
 */
export async function reorderSavedViewCommand(
  context: TaskCommandContext,
  viewId: string,
  targetIndex: number
): Promise<SavedViewCommandResult> {
  const route = await savedViewRoute(context, "saved-view-move");
  if (route.route === "online") return route;
  const view = existingView(route.views, viewId);
  const others = route.views.filter(({ id, archivedAt }) => id !== view.id && archivedAt === null);
  const anchors: OrderAnchors = {
    afterId: others[targetIndex - 1]?.id ?? null,
    beforeId: others[targetIndex]?.id ?? null
  };
  const move = savedViewMove(route.views.map(retryView), retryView(view), anchors);
  if (!move) return route;
  return await save(context, {
    ...viewBase(view),
    kind: "saved-view-move",
    ...anchors,
    sortKey: move.sortKey,
    previousSortKey: view.sortKey
  });
}

/** **Archive saved view**, its Undo, and **Restore**. The state the view has saves nothing. */
export async function setSavedViewArchivedCommand(
  context: TaskCommandContext,
  viewId: string,
  archived: boolean
): Promise<SavedViewCommandResult> {
  const route = await savedViewRoute(context, "saved-view-set-archived");
  if (route.route === "online") return route;
  const view = existingView(route.views, viewId);
  if ((view.archivedAt !== null) === archived) return route;
  return await save(context, {
    ...viewBase(view),
    kind: "saved-view-set-archived",
    archived,
    previousArchived: !archived
  });
}

/**
 * A saved-view command as Tasks sends it online (`saved_views.apply`). Its version and count
 * checks do not apply here: each command above checks the view as this device shows it.
 */
export type TasksSavedViewCommand =
  | { kind: "create"; id: string; name: string; definition: object }
  | { kind: "rename"; viewId: string; name: string }
  | { kind: "reorder"; viewId: string; targetIndex: number }
  | { kind: "archive" | "restore"; viewId: string };

/** Runs one of Tasks' saved-view commands. */
export function tasksSavedViewCommand(
  context: TaskCommandContext,
  command: TasksSavedViewCommand
): Promise<SavedViewCommandResult> {
  switch (command.kind) {
    case "create":
      return createSavedViewCommand(context, {
        id: command.id,
        name: command.name,
        definition: command.definition as Record<string, unknown>
      });
    case "rename":
      return renameSavedViewCommand(context, command.viewId, command.name);
    case "reorder":
      return reorderSavedViewCommand(context, command.viewId, command.targetIndex);
    case "archive":
    case "restore":
      return setSavedViewArchivedCommand(context, command.viewId, command.kind === "archive");
  }
}

/** Saves the mutation, then reads every saved view as the replica shows it. */
async function save(
  context: TaskCommandContext,
  mutation: PlannerReplicaEntityMutationInput
): Promise<SavedViewCommandResult> {
  await context.replica.write((write) => write.appendEntity(mutation));
  const records = await context.replica.readProjectedEntities("saved-view");
  return { route: "outbox", views: records ? catalogSavedViews(records) : [] };
}

/**
 * Saves on the device when all four saved-view kinds are advertised, whichever one the command
 * writes, and the replica holds the saved-view snapshot; otherwise keeps the online request, or
 * needs a connection offline.
 */
async function savedViewRoute(
  context: TaskCommandContext,
  kind: SavedViewEditKind
): Promise<SavedViewCommandResult> {
  if (savedViewKindsQueueable(context)) {
    const views = await context.replica.readProjectedEntities("saved-view");
    if (views) return { route: "outbox", views: catalogSavedViews(views) };
  }
  if (context.online) return { route: "online" };
  throw new TaskCommandNeedsConnectionError(kind);
}

function viewBase(view: CatalogSavedView) {
  return {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    entityKind: "saved-view",
    entityId: view.id,
    baseRevision: view.revision ?? "0"
  } as const;
}

function retryView(view: CatalogSavedView) {
  return { ...view, archived: view.archivedAt !== null };
}

function savedViewName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_SAVED_VIEW_NAME_LENGTH) {
    throw new SavedViewCommandError("A saved view name must have 1 to 100 characters.");
  }
  return trimmed;
}

/** Names are unique across every view, archived ones included. */
function unusedName(views: readonly CatalogSavedView[], name: string, viewId: string): void {
  if (savedViewNameTaken(views, name, viewId)) {
    throw new SavedViewCommandError("A saved view with that name already exists.");
  }
}

function existingView(views: readonly CatalogSavedView[], viewId: string): CatalogSavedView {
  const view = views.find(({ id }) => id === viewId);
  if (!view) throw new SavedViewCommandError("The saved view was not found.");
  return view;
}
