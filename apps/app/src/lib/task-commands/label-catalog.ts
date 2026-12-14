import type { ProjectedEntityRecord } from "../planner-replica/entity-projection";
import type { PlannerReplicaEntityMutationInput } from "../planner-replica/task-operations";
import {
  PLANNER_SYNC_SCHEMA_VERSION,
  SYNC_MUTATION_GATES,
  syncMutationKindsQueueable
} from "../planner-sync-protocol";
import {
  anchoredIndex,
  labelAlreadyAt,
  labelMoveSortKeys,
  labelSortOrder,
  normalizedLabelName,
  type OrderAnchors
} from "../planner-sync-protocol/anchored-order";
import { TaskCommandNeedsConnectionError, type TaskCommandContext } from "./context";

/**
 * Label commands for the Tasks sidebar's Labels section and List-label manager (ADR 0055,
 * Track B; offline catalog UX amendment "label edits in the Tasks sidebar"). Each saves its change
 * on this device while the server advertises all four label kinds and the replica holds the label
 * snapshot; otherwise it returns `online` and the sidebar keeps today's request, or it needs a
 * connection offline. The sidebar keeps its forms, focus, toasts, and Undo; permanent deletion and
 * custom icons stay online. Task details' **Create and apply** uses `createLabelCommand` under the
 * same rule (amendment "Create and apply in task details").
 */

/**
 * The label kinds the sidebar's edits use; they save on the device only all together. The sidebar
 * shows the replica's labels while they save there, else the server's, so a create queued while
 * it shows the server's would be missing from it, and a later online edit could address a label
 * the server does not have yet. With a subset advertised, every label command keeps its online
 * path.
 */
export const LABEL_EDIT_KINDS = [
  "label-create",
  "label-update",
  "label-move",
  "label-set-archived"
] as const;

type LabelEditKind = (typeof LABEL_EDIT_KINDS)[number];

/** A label as the replica shows it: the server's row with this device's queued changes. */
export type CatalogLabel = {
  id: string;
  /** The label's List, or null for a global label. */
  listId: string | null;
  name: string;
  normalizedName: string;
  icon: string | null;
  colorToken: string;
  /** The label's key in its scope, or null while it has none and sorts by name. */
  sortKey: number | null;
  archivedAt: string | null;
  version: number;
  hasCustomIcon: boolean;
  createdAt: string;
  /** The label's latest revision, or null while its create is still queued. */
  revision: string | null;
  /** This device still holds a change to it. */
  pending: boolean;
};

export type LabelCommandResult =
  /** The kinds are not advertised, or the label snapshot is not held: keep the online request. */
  | { route: "online" }
  /** Saved on this device: every label as the replica now shows it. */
  | { route: "outbox"; labels: CatalogLabel[] };

/** A change the server would refuse, refused before anything is saved. */
export class LabelCommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LabelCommandError";
  }
}

const MAX_LABEL_NAME_LENGTH = 100;
const LABEL_LIMIT = 500;

/** The replica's labels, every scope, in the server's order: key, then name, then ID. */
export function catalogLabels(records: readonly ProjectedEntityRecord<"label">[]): CatalogLabel[] {
  return records
    .map(({ id, entity, revision, pending }) => ({
      id,
      listId: entity.listId,
      name: entity.name,
      normalizedName: entity.normalizedName,
      icon: entity.icon,
      colorToken: entity.colorToken,
      sortKey: entity.sortKey,
      archivedAt: entity.archivedAt,
      version: entity.version,
      hasCustomIcon: entity.hasCustomIcon,
      createdAt: entity.createdAt,
      revision,
      pending
    }))
    .sort(labelSortOrder);
}

/**
 * Whether the sidebar's label edits save on this device now: the server advertises every label
 * kind, and `labels` (the replica's labels, null until it holds the snapshot) is loaded. While
 * true, the label edit controls stay enabled offline.
 */
export function labelEditsSaveOnDevice(
  context: TaskCommandContext,
  labels: readonly unknown[] | null
): boolean {
  return labels !== null && labelKindsQueueable(context);
}

/** Whether the server advertises every label edit kind, with each gate open. */
function labelKindsQueueable(context: TaskCommandContext): boolean {
  return syncMutationKindsQueueable(
    LABEL_EDIT_KINDS,
    context.replica.getSnapshot().syncFeatures,
    SYNC_MUTATION_GATES
  );
}

/**
 * Creates a label with the ID the sidebar generated: global when `listId` is null, else in that
 * List. Like a create online, it has no key yet and sorts by name after the keyed labels.
 */
export async function createLabelCommand(
  context: TaskCommandContext,
  input: {
    id: string;
    listId: string | null;
    name: string;
    icon: string | null;
    colorToken: string;
  }
): Promise<LabelCommandResult> {
  const route = await labelRoute(context, "label-create");
  if (route.route === "online") return route;
  const name = labelName(input.name);
  unusedName(route.labels, name, input.id);
  if (input.listId !== null) await usableList(context, input.listId);
  if (route.labels.filter(({ listId }) => listId === input.listId).length >= LABEL_LIMIT) {
    throw new LabelCommandError("At most 500 labels can be active or archived.");
  }
  return await save(context, [
    {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      entityKind: "label",
      entityId: input.id,
      baseRevision: null,
      kind: "label-create",
      label: {
        listId: input.listId,
        name,
        icon: input.icon,
        colorToken: input.colorToken
      }
    }
  ]);
}

/** The fields **Rename**, **Change color**, and **Change icon** each change. */
export type LabelEdit = { name: string } | { colorToken: string } | { icon: string | null };

/**
 * Rename, Change color, or Change icon: the changed field, expecting the label's current value.
 * A value the label already has saves nothing.
 */
export async function updateLabelCommand(
  context: TaskCommandContext,
  labelId: string,
  edit: LabelEdit
): Promise<LabelCommandResult> {
  const route = await labelRoute(context, "label-update");
  if (route.route === "online") return route;
  const label = existingLabel(route.labels, labelId);
  await usableScope(context, label);
  const values: Record<string, string | null> = {};
  const expected: Record<string, string | null> = {};
  if ("name" in edit) {
    const name = labelName(edit.name);
    if (name !== label.name) {
      unusedName(route.labels, name, labelId);
      values.name = name;
      expected.name = label.name;
    }
  } else if ("colorToken" in edit) {
    if (edit.colorToken !== label.colorToken) {
      values.colorToken = edit.colorToken;
      expected.colorToken = label.colorToken;
    }
  } else if (edit.icon !== label.icon) {
    values.icon = edit.icon;
    expected.icon = label.icon;
  }
  if (Object.keys(values).length === 0) return route;
  return await save(context, [{ ...labelBase(label), kind: "label-update", values, expected }]);
}

/** Archive, Restore, and the archive toast's Undo. */
export async function setLabelArchivedCommand(
  context: TaskCommandContext,
  labelId: string,
  archived: boolean
): Promise<LabelCommandResult> {
  const route = await labelRoute(context, "label-set-archived");
  if (route.route === "online") return route;
  const label = existingLabel(route.labels, labelId);
  await usableScope(context, label);
  if ((label.archivedAt !== null) === archived) return route;
  return await save(context, [
    { ...labelBase(label), kind: "label-set-archived", archived, previousArchived: !archived }
  ]);
}

/**
 * A label command as the Tasks sidebar's Labels section and List-label manager send it online
 * (`labels.apply` and `list_labels.apply`). Their version and count checks do not apply here:
 * each command below checks the label as this device shows it.
 */
export type SidebarLabelCommand =
  | { kind: "create"; id: string; name: string; colorToken: string; icon: string | null }
  | { kind: "rename"; labelId: string; name: string }
  | { kind: "set_color"; labelId: string; colorToken: string }
  | { kind: "set_icon"; labelId: string; icon: string | null }
  | { kind: "archive" | "restore"; labelId: string };

/** Runs a sidebar label command for the scope `listId` (null for a global label). */
export function sidebarLabelCommand(
  context: TaskCommandContext,
  listId: string | null,
  command: SidebarLabelCommand
): Promise<LabelCommandResult> {
  switch (command.kind) {
    case "create":
      return createLabelCommand(context, {
        id: command.id,
        listId,
        name: command.name,
        icon: command.icon,
        colorToken: command.colorToken
      });
    case "rename":
      return updateLabelCommand(context, command.labelId, { name: command.name });
    case "set_color":
      return updateLabelCommand(context, command.labelId, { colorToken: command.colorToken });
    case "set_icon":
      return updateLabelCommand(context, command.labelId, { icon: command.icon });
    case "archive":
    case "restore":
      return setLabelArchivedCommand(context, command.labelId, command.kind === "archive");
  }
}

/** One label's move between new neighbours in its scope, as a reorder of the sidebar moves it. */
export type LabelMove = OrderAnchors & { labelId: string };

/**
 * Moves one label after `afterId`, else before `beforeId`, in its scope, as the server places
 * it. Its key shows it there on this device until the server's arrives. When the move renumbers
 * its scope (a label has no key yet, or no integer midpoint fits), the replica keys the whole
 * scope as the server does.
 */
export async function moveLabelCommand(
  context: TaskCommandContext,
  move: LabelMove
): Promise<LabelCommandResult> {
  const route = await labelRoute(context, "label-move");
  if (route.route === "online") return route;
  const label = existingLabel(route.labels, move.labelId);
  await usableScope(context, label);
  const siblings = route.labels.filter(
    (candidate) =>
      candidate.id !== label.id &&
      candidate.listId === label.listId &&
      candidate.archivedAt === null
  );
  const index = anchoredIndex(siblings, move);
  if (labelAlreadyAt({ ...label, archived: label.archivedAt !== null }, siblings, index)) {
    return route;
  }
  return await save(context, [
    {
      ...labelBase(label),
      kind: "label-move",
      afterId: move.afterId,
      beforeId: move.beforeId,
      sortKey: labelMoveSortKeys(siblings, label.id, index).get(label.id)!,
      previousSortKey: label.sortKey
    }
  ]);
}

/**
 * The one label a sidebar reorder moves, with its new neighbours, or null when the reorder
 * changes nothing or moves more than one label. Both orders hold a scope's active label IDs in
 * display order. A reorder that swaps two neighbours reads as either one moving, so
 * `preferredLabelId`, the label the owner acted on, is tried first.
 */
export function singleLabelMove(
  before: readonly string[],
  after: readonly string[],
  preferredLabelId: string | null = null
): LabelMove | null {
  if (before.length !== after.length || new Set([...before, ...after]).size !== before.length) {
    return null;
  }
  const without = (ids: readonly string[], labelId: string) =>
    ids.filter((id) => id !== labelId).join(" ");
  const candidates = after.filter((id, index) => before[index] !== id);
  if (preferredLabelId !== null && candidates.includes(preferredLabelId)) {
    candidates.unshift(preferredLabelId);
  }
  const labelId = candidates.find((id) => without(before, id) === without(after, id));
  if (labelId === undefined) return null;
  const index = after.indexOf(labelId);
  return {
    labelId,
    afterId: after[index - 1] ?? null,
    beforeId: after[index + 1] ?? null
  };
}

/** Saves the mutations in one write, then reads every label as the replica shows it. */
async function save(
  context: TaskCommandContext,
  mutations: readonly PlannerReplicaEntityMutationInput[]
): Promise<LabelCommandResult> {
  await context.replica.write(async (write) => {
    for (const mutation of mutations) await write.appendEntity(mutation);
  });
  const records = await context.replica.readProjectedEntities("label");
  return { route: "outbox", labels: records ? catalogLabels(records) : [] };
}

/**
 * Saves on the device when all four label kinds are advertised, whichever one the command writes,
 * and the replica holds the label snapshot; otherwise keeps the online request, or needs a
 * connection offline.
 */
async function labelRoute(
  context: TaskCommandContext,
  kind: LabelEditKind
): Promise<LabelCommandResult> {
  if (labelKindsQueueable(context)) {
    const labels = await context.replica.readProjectedEntities("label");
    if (labels) return { route: "outbox", labels: catalogLabels(labels) };
  }
  if (context.online) return { route: "online" };
  throw new TaskCommandNeedsConnectionError(kind);
}

function labelBase(label: CatalogLabel) {
  return {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    entityKind: "label",
    entityId: label.id,
    baseRevision: label.revision ?? "0"
  } as const;
}

function labelName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_LABEL_NAME_LENGTH) {
    throw new LabelCommandError("A label name must have 1 to 100 characters.");
  }
  return trimmed;
}

/** Names are unique across every scope, archived labels included. */
function unusedName(labels: readonly CatalogLabel[], name: string, labelId: string): void {
  const normalizedName = normalizedLabelName(name);
  if (labels.some((label) => label.id !== labelId && label.normalizedName === normalizedName)) {
    throw new LabelCommandError("A label with that name already exists.");
  }
}

function existingLabel(labels: readonly CatalogLabel[], labelId: string): CatalogLabel {
  const label = labels.find(({ id }) => id === labelId);
  if (!label) throw new LabelCommandError("The label was not found.");
  return label;
}

/** A List-scoped label's List must be active for every change, as on the server. */
async function usableScope(context: TaskCommandContext, label: CatalogLabel): Promise<void> {
  if (label.listId !== null) await usableList(context, label.listId);
}

/**
 * Refuses a List the server would, with its words, when the replica serves Lists. Without them,
 * the server checks it, and a refusal goes to Review.
 */
async function usableList(context: TaskCommandContext, listId: string): Promise<void> {
  const lists = await context.replica.readProjectedEntities("list");
  if (!lists) return;
  const list = lists.find(({ id }) => id === listId);
  if (!list) throw new LabelCommandError("The List was not found.");
  if (list.entity.archivedAt !== null) {
    throw new LabelCommandError("Restore the List before changing its labels.");
  }
}
