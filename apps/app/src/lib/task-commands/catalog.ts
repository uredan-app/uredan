import type { PlannerReplicaEntityMutationInput } from "../planner-replica/task-operations";
import type { ProjectedEntityRecord } from "../planner-replica/entity-projection";
import {
  PLANNER_SYNC_SCHEMA_VERSION,
  SYNC_MUTATION_GATES,
  syncMutationKindsQueueable
} from "../planner-sync-protocol";
import {
  canNestListUnder,
  effectiveParentListId,
  walkListHierarchy,
  wouldCreateListCycle,
  type ListHierarchyNode
} from "../task-list-hierarchy";
import { TaskCommandNeedsConnectionError, type TaskCommandContext } from "./context";

/**
 * List commands for the Tasks sidebar (ADR 0055, Track B; offline catalog UX amendment of
 * 2026-12-13). Each saves its change on this device while the server advertises all four List
 * kinds and the replica holds the List snapshot; otherwise it returns `online` and the sidebar
 * keeps today's request, or it needs a connection offline. The sidebar keeps its forms, focus, toasts,
 * and Undo; Delete and custom icons stay online.
 */

/**
 * The List kinds the sidebar's edits use; they save on the device only all together. The sidebar
 * shows the replica's Lists while they save there, else the server's, so a create queued while it
 * shows the server's would be missing from it, and a later online edit could address a List the
 * server does not have yet. With a subset advertised, every List command keeps its online path.
 */
export const LIST_EDIT_KINDS = [
  "list-create",
  "list-update",
  "list-move",
  "list-set-archived"
] as const;

type ListEditKind = (typeof LIST_EDIT_KINDS)[number];

/** A List as the replica shows it: the server's row with this device's queued changes. */
export type CatalogList = {
  id: string;
  name: string;
  icon: string | null;
  colorToken: string | null;
  parentListId: string | null;
  sortKey: number;
  archivedAt: string | null;
  version: number;
  hasCustomIcon: boolean;
  createdAt: string;
  /** The List's latest revision, or null while its create is still queued. */
  revision: string | null;
  /** This device still holds a change to it. */
  pending: boolean;
};

export type ListCommandResult =
  /** The kinds are not advertised, or the List snapshot is not held: keep the online request. */
  | { route: "online" }
  /** Saved on this device: every List as the replica now shows it. */
  | { route: "outbox"; lists: CatalogList[] };

/** A change the server would refuse, refused before anything is saved. */
export class ListCommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ListCommandError";
  }
}

const ANCHORED_ORDER_STEP = 1024;
const MAX_LIST_NAME_LENGTH = 100;

/** The replica's Lists in the server's order: sort key, then creation, then ID. */
export function catalogLists(records: readonly ProjectedEntityRecord<"list">[]): CatalogList[] {
  return records
    .map(({ id, entity, revision, pending }) => ({
      id,
      name: entity.name,
      icon: entity.icon,
      colorToken: entity.colorToken,
      parentListId: entity.parentListId,
      sortKey: entity.sortKey,
      archivedAt: entity.archivedAt,
      version: entity.version,
      hasCustomIcon: entity.hasCustomIcon,
      createdAt: entity.createdAt,
      revision,
      pending
    }))
    .sort(listSortOrder);
}

/**
 * Whether the sidebar's List edits save on this device now: the server advertises every List
 * kind, and `lists` (the replica's Lists, null until it holds the snapshot) is loaded. While
 * true, the List edit controls stay enabled offline.
 */
export function listEditsSaveOnDevice(
  context: TaskCommandContext,
  lists: readonly unknown[] | null
): boolean {
  return lists !== null && listKindsQueueable(context);
}

/** Whether the server advertises every List edit kind, with each gate open. */
function listKindsQueueable(context: TaskCommandContext): boolean {
  return syncMutationKindsQueueable(
    LIST_EDIT_KINDS,
    context.replica.getSnapshot().syncFeatures,
    SYNC_MUTATION_GATES
  );
}

/** Creates a List at the end of its parent, with the ID the sidebar generated. */
export async function createListCommand(
  context: TaskCommandContext,
  input: {
    id: string;
    name: string;
    icon: string | null;
    colorToken: string | null;
    parentListId: string | null;
  }
): Promise<ListCommandResult> {
  const route = await listRoute(context, "list-create");
  if (route.route === "online") return route;
  const name = listName(input.name);
  if (input.parentListId !== null) usableParent(route.lists, input.id, input.parentListId);
  const siblings = activeChildren(route.lists, input.parentListId, input.id);
  return await save(context, [
    {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      entityKind: "list",
      entityId: input.id,
      baseRevision: null,
      kind: "list-create",
      list: {
        name,
        icon: input.icon,
        colorToken: input.colorToken,
        parentListId: input.parentListId,
        sortKey: (siblings.at(-1)?.sortKey ?? 0) + ANCHORED_ORDER_STEP
      }
    }
  ]);
}

/**
 * Edit List: the changed fields, each expecting the List's current value, and a parent change as
 * a move to the end of the new parent, as the online edit places it. Both save together.
 */
export async function editListCommand(
  context: TaskCommandContext,
  listId: string,
  next: {
    name: string;
    icon: string | null;
    colorToken: string | null;
    parentListId: string | null;
  }
): Promise<ListCommandResult> {
  const route = await listRoute(context, "list-update");
  if (route.route === "online") return route;
  const list = existingList(route.lists, listId);
  const name = listName(next.name);
  const moved = next.parentListId !== list.parentListId;
  if (moved && next.parentListId !== null) usableParent(route.lists, listId, next.parentListId);
  const values: Record<string, string | null> = {};
  const expected: Record<string, string | null> = {};
  for (const [field, value] of [
    ["name", name],
    ["icon", next.icon],
    ["colorToken", next.colorToken]
  ] as const) {
    if (list[field] === value) continue;
    values[field] = value;
    expected[field] = list[field];
  }
  const mutations: PlannerReplicaEntityMutationInput[] = [];
  const base = {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    entityKind: "list",
    entityId: listId,
    baseRevision: list.revision ?? "0"
  } as const;
  if (Object.keys(values).length > 0) {
    mutations.push({ ...base, kind: "list-update", values, expected });
  }
  if (moved) {
    const siblings = activeChildren(route.lists, next.parentListId, listId);
    mutations.push({
      ...base,
      kind: "list-move",
      parentListId: next.parentListId,
      previousParentListId: list.parentListId,
      afterId: null,
      beforeId: null,
      sortKey: (siblings.at(-1)?.sortKey ?? 0) + ANCHORED_ORDER_STEP,
      previousSortKey: list.sortKey
    });
  }
  return mutations.length === 0 ? route : await save(context, mutations);
}

/** Archive List, Restore, and the archive toast's Undo. */
export async function setListArchivedCommand(
  context: TaskCommandContext,
  listId: string,
  archived: boolean
): Promise<ListCommandResult> {
  const route = await listRoute(context, "list-set-archived");
  if (route.route === "online") return route;
  const list = existingList(route.lists, listId);
  if ((list.archivedAt !== null) === archived) return route;
  return await save(context, [
    {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      entityKind: "list",
      entityId: listId,
      baseRevision: list.revision ?? "0",
      kind: "list-set-archived",
      archived,
      previousArchived: !archived
    }
  ]);
}

/** One List's move between new neighbours, as a reorder of the sidebar moves it. */
export type ListMove = {
  listId: string;
  parentListId: string | null;
  afterId: string | null;
  beforeId: string | null;
};

/**
 * Moves one List after `afterId`, else before `beforeId`, under `parentListId`, as the server
 * places it. The provisional key shows it there on this device until the server's arrives.
 */
export async function moveListCommand(
  context: TaskCommandContext,
  move: ListMove
): Promise<ListCommandResult> {
  const route = await listRoute(context, "list-move");
  if (route.route === "online") return route;
  const list = existingList(route.lists, move.listId);
  if (move.parentListId !== null) usableParent(route.lists, move.listId, move.parentListId);
  const siblings = activeChildren(route.lists, move.parentListId, move.listId);
  const index = anchoredIndex(siblings, move);
  const previous = siblings[index - 1]?.sortKey;
  const next = siblings[index]?.sortKey;
  if (
    list.parentListId === move.parentListId &&
    (previous === undefined || previous < list.sortKey) &&
    (next === undefined || list.sortKey < next)
  ) {
    return route;
  }
  return await save(context, [
    {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      entityKind: "list",
      entityId: move.listId,
      baseRevision: list.revision ?? "0",
      kind: "list-move",
      parentListId: move.parentListId,
      previousParentListId: list.parentListId,
      afterId: move.afterId,
      beforeId: move.beforeId,
      sortKey:
        previous === undefined && next === undefined
          ? ANCHORED_ORDER_STEP
          : previous === undefined
            ? next! - ANCHORED_ORDER_STEP
            : next === undefined
              ? previous + ANCHORED_ORDER_STEP
              : previous + (next - previous) / 2,
      previousSortKey: list.sortKey
    }
  ]);
}

/**
 * The one List a sidebar reorder moves, with its new parent and neighbours, or null when the
 * reorder changes nothing or moves more than one List. Both orders hold the active Lists in
 * display order; a List whose parent is not among them shows at the top level. A reorder that
 * swaps two neighbours reads as either one moving, so `preferredListId`, the List the owner acted
 * on, is tried first.
 */
export function singleListMove(
  before: readonly ListHierarchyNode[],
  after: readonly ListHierarchyNode[],
  preferredListId: string | null = null
): ListMove | null {
  const old = listShape(before);
  const next = listShape(after);
  if (old.ordered.length !== next.ordered.length) return null;
  if (next.ordered.some(({ id }) => !old.parents.has(id))) return null;
  // Without the moved List, every parent keeps the same children in the same order.
  const sameWithout = (listId: string) => {
    const left = groupedChildren(old, listId);
    const right = groupedChildren(next, listId);
    return (
      left.size === right.size && [...left].every(([parentId, ids]) => right.get(parentId) === ids)
    );
  };
  const moved = (id: string) =>
    old.parents.get(id) !== next.parents.get(id) ||
    old.siblingIndex.get(id) !== next.siblingIndex.get(id);
  const candidates = next.ordered.map(({ id }) => id).filter(moved);
  if (preferredListId !== null && candidates.includes(preferredListId)) {
    candidates.unshift(preferredListId);
  }
  const listId = candidates.find(sameWithout);
  if (listId === undefined) return null;
  const parentListId = next.parents.get(listId) ?? null;
  // Only a List the server holds under the same parent can be a neighbour there, so a List shown
  // at the top level because its parent is archived is never one: the moved List lands beside the
  // nearest List that really is at the top level.
  const neighbours = next.ordered.filter(
    (list) =>
      list.id === listId ||
      (next.parents.get(list.id) === parentListId && list.parentListId === parentListId)
  );
  const index = neighbours.findIndex(({ id }) => id === listId);
  return {
    listId,
    parentListId,
    afterId: neighbours[index - 1]?.id ?? null,
    beforeId: neighbours[index + 1]?.id ?? null
  };
}

/** Display order, each List's shown parent, and its index among that parent's children. */
function listShape(lists: readonly ListHierarchyNode[]) {
  const ordered = walkListHierarchy(lists);
  const parents = new Map(ordered.map((list) => [list.id, effectiveParentListId(lists, list)]));
  const siblingIndex = new Map<string, number>();
  const counts = new Map<string | null, number>();
  for (const { id } of ordered) {
    const parentId = parents.get(id) ?? null;
    const index = counts.get(parentId) ?? 0;
    siblingIndex.set(id, index);
    counts.set(parentId, index + 1);
  }
  return { ordered, parents, siblingIndex };
}

/** Each parent's children in order, without `without`, as one comparable string per parent. */
function groupedChildren(
  shape: ReturnType<typeof listShape>,
  without: string
): Map<string | null, string> {
  const groups = new Map<string | null, string[]>();
  for (const { id } of shape.ordered) {
    if (id === without) continue;
    const parentId = shape.parents.get(id) ?? null;
    groups.set(parentId, [...(groups.get(parentId) ?? []), id]);
  }
  return new Map([...groups].map(([parentId, ids]) => [parentId, ids.join(" ")]));
}

/** Saves the mutations in one write, then reads every List as the replica shows it. */
async function save(
  context: TaskCommandContext,
  mutations: readonly PlannerReplicaEntityMutationInput[]
): Promise<ListCommandResult> {
  await context.replica.write(async (write) => {
    for (const mutation of mutations) await write.appendEntity(mutation);
  });
  const records = await context.replica.readProjectedEntities("list");
  return { route: "outbox", lists: records ? catalogLists(records) : [] };
}

/**
 * Saves on the device when all four List kinds are advertised, whichever one the command writes,
 * and the replica holds the List snapshot; otherwise keeps the online request, or needs a
 * connection offline.
 */
async function listRoute(
  context: TaskCommandContext,
  kind: ListEditKind
): Promise<ListCommandResult> {
  if (listKindsQueueable(context)) {
    const lists = await context.replica.readProjectedEntities("list");
    if (lists) return { route: "outbox", lists: catalogLists(lists) };
  }
  if (context.online) return { route: "online" };
  throw new TaskCommandNeedsConnectionError(kind);
}

function listName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_LIST_NAME_LENGTH) {
    throw new ListCommandError("A List name must have 1 to 100 characters.");
  }
  return trimmed;
}

function existingList(lists: readonly CatalogList[], listId: string): CatalogList {
  const list = lists.find(({ id }) => id === listId);
  if (!list) throw new ListCommandError("The List was not found.");
  return list;
}

/**
 * Refuses a parent the server would, with its words: missing, archived, the List itself or one
 * of its sublists, or too deep for the moving List.
 */
function usableParent(lists: readonly CatalogList[], listId: string, parentListId: string): void {
  const parent = lists.find(({ id }) => id === parentListId);
  if (!parent) throw new ListCommandError("The parent List was not found.");
  if (parent.archivedAt !== null) throw new ListCommandError("The parent List is archived.");
  // The server checks the active Lists and the moving List itself.
  const nodes = lists.filter((list) => list.archivedAt === null || list.id === listId);
  if (wouldCreateListCycle(nodes, listId, parentListId)) {
    throw new ListCommandError("A List cannot be nested under itself or one of its sublists.");
  }
  if (!canNestListUnder(nodes, listId, parentListId)) {
    throw new ListCommandError("A List can be nested at most four levels deep.");
  }
}

function activeChildren(
  lists: readonly CatalogList[],
  parentListId: string | null,
  without: string
): CatalogList[] {
  return lists.filter(
    (list) => list.id !== without && list.archivedAt === null && list.parentListId === parentListId
  );
}

/** After `afterId` while it is a sibling, else before `beforeId`, else the start or the end. */
function anchoredIndex(
  siblings: readonly { id: string }[],
  anchors: { afterId: string | null; beforeId: string | null }
): number {
  if (anchors.afterId !== null) {
    const after = siblings.findIndex(({ id }) => id === anchors.afterId);
    if (after >= 0) return after + 1;
  }
  if (anchors.beforeId !== null) {
    const before = siblings.findIndex(({ id }) => id === anchors.beforeId);
    if (before >= 0) return before;
  }
  if (anchors.afterId === null && anchors.beforeId !== null) return 0;
  return siblings.length;
}

function listSortOrder(left: CatalogList, right: CatalogList): number {
  if (left.sortKey !== right.sortKey) return left.sortKey - right.sortKey;
  const created = Date.parse(left.createdAt) - Date.parse(right.createdAt);
  if (created !== 0) return created;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}
