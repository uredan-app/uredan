/**
 * Compare-and-set for a task field patch (ADR 0055). A client that edits a task's fields sends
 * the values it wants and, for each one, the value it last saw: its expected base. A field whose
 * current value is neither its base nor the wanted value changed elsewhere, so the patch is
 * refused as a conflict on those fields; a task that already has every wanted value needs no
 * write. Otherwise the patch is written through the existing task capabilities.
 *
 * The sync route's `patch` mutation compares through these. ADR 0055 keeps field-level
 * expected-value checks in the application rather than in a transport, and this comparison moved
 * here from the sync server during LF-38. It changes no capability contract.
 */

/** The task fields a patch may change other than its due date. */
export const TASK_FIELD_PATCH_FIELDS = [
  "title",
  "notes",
  "plannedMinutes",
  "plannedStartMinutes",
  "priority"
] as const;

export type TaskFieldPatchField = (typeof TASK_FIELD_PATCH_FIELDS)[number];

/** A patch's wanted or expected values for some of those fields. */
export type TaskFieldPatchValues = Partial<Record<TaskFieldPatchField, unknown>>;

/** A task's due date and time, or a due patch's wanted or expected pair. */
export type TaskDuePatchValues = { dueDate?: string | null; dueTime?: string | null };

/**
 * How a patch relates to the task as it is now: the fields that changed elsewhere, which refuse
 * the whole patch, and whether the task already has every value the patch wants.
 */
export type TaskFieldPatchComparison = {
  conflictingFields: string[];
  alreadyApplied: boolean;
};

/** Compare a patch of the task's own fields with their current values, field by field. */
export function compareTaskFieldPatch(
  current: Readonly<Record<TaskFieldPatchField, unknown>>,
  patch: { values: TaskFieldPatchValues; expected: TaskFieldPatchValues }
): TaskFieldPatchComparison {
  const changed = TASK_FIELD_PATCH_FIELDS.filter((field) =>
    Object.prototype.hasOwnProperty.call(patch.values, field)
  );
  return {
    conflictingFields: changed.filter(
      (field) => current[field] !== patch.expected[field] && current[field] !== patch.values[field]
    ),
    alreadyApplied: changed.every((field) => current[field] === patch.values[field])
  };
}

/**
 * Compare a due patch with the task's current due date and time. The pair changes together, so a
 * conflict names both fields. `current` is null when the task's due date cannot be read: then
 * nothing conflicts and nothing is applied yet, and the write decides.
 */
export function compareTaskDuePatch(
  current: { dueDate: string | null; dueTime: string | null } | null,
  patch: { values: TaskDuePatchValues; expected: TaskDuePatchValues }
): TaskFieldPatchComparison {
  if (!current) return { conflictingFields: [], alreadyApplied: false };
  const changedElsewhere =
    current.dueDate !== patch.expected.dueDate || current.dueTime !== patch.expected.dueTime;
  const alreadyApplied =
    current.dueDate === patch.values.dueDate && current.dueTime === patch.values.dueTime;
  return {
    conflictingFields: changedElsewhere && !alreadyApplied ? ["dueDate", "dueTime"] : [],
    alreadyApplied
  };
}
