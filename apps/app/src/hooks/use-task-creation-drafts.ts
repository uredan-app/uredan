"use client";

import {
  loadPlannerReplicaTaskCreationDrafts,
  savePlannerReplicaTaskCreationDraft,
  type PlannerReplicaTaskCreationDraftRecord
} from "@/lib/planner-replica";
import {
  EMPTY_QUICK_ADD_VALUE,
  EMPTY_TASK_COMPOSER_DRAFT,
  TASK_TITLE_MAX_LENGTH,
  type QuickAddDraftOperation,
  type QuickAddValue,
  type TaskComposerDraftOperation,
  type TaskComposerDraftValue
} from "@uredan/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";

const operationKeysSchema = z
  .object({
    createMutationId: z.string().min(1).max(200),
    labelAssignmentIdempotencyKey: z.string().min(1).max(200)
  })
  .strict();

const operationSchema = z
  .object({
    fingerprint: z.string().max(20_000),
    keys: operationKeysSchema
  })
  .strict();

const prioritySchema = z.enum(["none", "low", "medium", "high"]);
const optionalDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable();

const contextualValueSchema = z
  .object({
    title: z.string().max(TASK_TITLE_MAX_LENGTH),
    priority: prioritySchema,
    plannedMinutes: z.number().int().min(1).max(1_440).nullable(),
    listId: z.string().max(200).nullable(),
    dueDate: optionalDateSchema,
    labelIds: z.array(z.string().max(200)).max(100)
  })
  .strict();

const quickAddValueSchema = contextualValueSchema
  .omit({ dueDate: true })
  .extend({
    plannedDestination: z.string().max(200).nullable(),
    dueDate: optionalDateSchema,
    dueTime: z
      .string()
      .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
      .nullable()
  })
  .strict();

const contextualRecordSchema = z
  .object({
    kind: z.literal("contextual"),
    value: contextualValueSchema,
    operation: operationSchema.nullable(),
    updatedAt: z.string().datetime()
  })
  .strict();

const quickAddRecordSchema = z
  .object({
    kind: z.literal("quick_add"),
    value: quickAddValueSchema,
    operation: operationSchema.nullable(),
    updatedAt: z.string().datetime()
  })
  .strict();

type ContextualDraftRecord = z.output<typeof contextualRecordSchema>;
type QuickAddDraftRecord = z.output<typeof quickAddRecordSchema>;
type TaskCreationDraftRecord = ContextualDraftRecord | QuickAddDraftRecord;

export const QUICK_ADD_TASK_DRAFT_KEY = "quick-add";

export function contextualTaskDraftKey(destinationId: string): string {
  return `contextual:${destinationId}`;
}

function parsedRecords(
  records: Record<string, PlannerReplicaTaskCreationDraftRecord>
): Record<string, TaskCreationDraftRecord> {
  const parsed: Record<string, TaskCreationDraftRecord> = {};
  for (const [key, record] of Object.entries(records)) {
    const result =
      record.kind === "contextual"
        ? contextualRecordSchema.safeParse(record)
        : quickAddRecordSchema.safeParse(record);
    if (result.success) parsed[key] = result.data;
  }
  return parsed;
}

function contextualDraftIsEmpty(value: TaskComposerDraftValue): boolean {
  return (
    value.title.trim().length === 0 &&
    value.priority === "none" &&
    value.plannedMinutes === null &&
    value.listId === null &&
    value.dueDate === null &&
    value.labelIds.length === 0
  );
}

function quickAddDraftIsEmpty(value: QuickAddValue): boolean {
  return (
    value.title.trim().length === 0 &&
    value.listId === null &&
    value.plannedDestination === null &&
    value.dueDate === null &&
    value.dueTime === null &&
    value.priority === "none" &&
    value.plannedMinutes === null &&
    value.labelIds.length === 0
  );
}

type UseTaskCreationDraftsOptions = {
  ownerId: string | null;
  sessionBinding: string | null;
  enabled: boolean;
};

const STORAGE_ERROR =
  "This draft could not be saved on this device. Keep this page open or copy it before leaving.";

export function useTaskCreationDrafts({
  ownerId,
  sessionBinding,
  enabled
}: UseTaskCreationDraftsOptions) {
  const [records, setRecords] = useState<Record<string, TaskCreationDraftRecord>>({});
  const [storageError, setStorageError] = useState<string | null>(null);
  const recordsRef = useRef(records);
  const dirtyKeysRef = useRef(new Set<string>());
  const saveRevisionRef = useRef(0);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const identity = `${ownerId ?? "none"}:${sessionBinding ?? "offline"}`;
  const identityRef = useRef(identity);
  recordsRef.current = records;

  useEffect(() => {
    if (identityRef.current === identity) return;
    identityRef.current = identity;
    dirtyKeysRef.current.clear();
    recordsRef.current = {};
    setRecords({});
    setStorageError(null);
  }, [identity]);

  const persist = useCallback(
    (key: string, record: TaskCreationDraftRecord | null): Promise<void> => {
      if (!enabled || !ownerId) return Promise.resolve();
      const revision = ++saveRevisionRef.current;
      const save = saveQueueRef.current.then(() =>
        savePlannerReplicaTaskCreationDraft(ownerId, sessionBinding, key, record)
      );
      saveQueueRef.current = save.catch(() => undefined);
      void save.then(
        () => {
          if (saveRevisionRef.current === revision) setStorageError(null);
        },
        () => {
          if (saveRevisionRef.current === revision) setStorageError(STORAGE_ERROR);
        }
      );
      return save;
    },
    [enabled, ownerId, sessionBinding]
  );

  const updateRecord = useCallback(
    (key: string, record: TaskCreationDraftRecord | null) => {
      dirtyKeysRef.current.add(key);
      const next = { ...recordsRef.current };
      if (record === null) delete next[key];
      else next[key] = record;
      recordsRef.current = next;
      setRecords(next);
      void persist(key, record);
    },
    [persist]
  );

  useEffect(() => {
    if (!enabled || !ownerId) return;
    let cancelled = false;
    void loadPlannerReplicaTaskCreationDrafts(ownerId, sessionBinding)
      .then((stored) => {
        if (cancelled) return;
        const loaded = parsedRecords(stored);
        const merged = { ...loaded };
        for (const key of dirtyKeysRef.current) {
          const current = recordsRef.current[key];
          if (current) merged[key] = current;
          else delete merged[key];
        }
        recordsRef.current = merged;
        setRecords(merged);
        for (const key of dirtyKeysRef.current) {
          void persist(key, recordsRef.current[key] ?? null);
        }
      })
      .catch(() => {
        if (!cancelled) setStorageError(STORAGE_ERROR);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, identity, ownerId, persist, sessionBinding]);

  const contextualDraft = useCallback(
    (destinationId: string): ContextualDraftRecord => {
      const record = records[contextualTaskDraftKey(destinationId)];
      return record?.kind === "contextual"
        ? record
        : {
            kind: "contextual",
            value: EMPTY_TASK_COMPOSER_DRAFT,
            operation: null,
            updatedAt: new Date(0).toISOString()
          };
    },
    [records]
  );

  const setContextualDraft = useCallback(
    (destinationId: string, value: TaskComposerDraftValue) => {
      const key = contextualTaskDraftKey(destinationId);
      if (contextualDraftIsEmpty(value)) {
        updateRecord(key, null);
        return;
      }
      const current = recordsRef.current[key];
      updateRecord(key, {
        kind: "contextual",
        value,
        operation: current?.kind === "contextual" ? current.operation : null,
        updatedAt: new Date().toISOString()
      });
    },
    [updateRecord]
  );

  const setContextualOperation = useCallback(
    (destinationId: string, operation: TaskComposerDraftOperation | null) => {
      const key = contextualTaskDraftKey(destinationId);
      const current = recordsRef.current[key];
      if (current?.kind !== "contextual") return;
      updateRecord(key, { ...current, operation, updatedAt: new Date().toISOString() });
    },
    [updateRecord]
  );

  const quickAddDraft =
    records[QUICK_ADD_TASK_DRAFT_KEY]?.kind === "quick_add"
      ? records[QUICK_ADD_TASK_DRAFT_KEY]
      : ({
          kind: "quick_add",
          value: EMPTY_QUICK_ADD_VALUE,
          operation: null,
          updatedAt: new Date(0).toISOString()
        } satisfies QuickAddDraftRecord);

  const setQuickAddDraft = useCallback(
    (value: QuickAddValue) => {
      if (quickAddDraftIsEmpty(value)) {
        updateRecord(QUICK_ADD_TASK_DRAFT_KEY, null);
        return;
      }
      const current = recordsRef.current[QUICK_ADD_TASK_DRAFT_KEY];
      updateRecord(QUICK_ADD_TASK_DRAFT_KEY, {
        kind: "quick_add",
        value,
        operation: current?.kind === "quick_add" ? current.operation : null,
        updatedAt: new Date().toISOString()
      });
    },
    [updateRecord]
  );

  const setQuickAddOperation = useCallback(
    (operation: QuickAddDraftOperation | null) => {
      const current = recordsRef.current[QUICK_ADD_TASK_DRAFT_KEY];
      if (current?.kind !== "quick_add") return;
      updateRecord(QUICK_ADD_TASK_DRAFT_KEY, {
        ...current,
        operation,
        updatedAt: new Date().toISOString()
      });
    },
    [updateRecord]
  );

  return {
    contextualDraft,
    quickAddDraft,
    setContextualDraft,
    setContextualOperation,
    setQuickAddDraft,
    setQuickAddOperation,
    storageError
  };
}
