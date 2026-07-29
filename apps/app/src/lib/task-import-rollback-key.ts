export function resolveImportRollbackIdempotencyKey(input: {
  confirmEditedTasks: boolean;
  rollbackAttemptKey: string | null;
  probeKey: string;
  confirmedKey: string | null;
}): { idempotencyKey: string; confirmedKey: string | null } {
  if (input.rollbackAttemptKey) {
    return {
      idempotencyKey: input.rollbackAttemptKey,
      confirmedKey: input.confirmedKey
    };
  }
  if (!input.confirmEditedTasks) {
    return {
      idempotencyKey: input.probeKey,
      confirmedKey: input.confirmedKey
    };
  }

  if (!input.confirmedKey || input.confirmedKey === input.probeKey) {
    throw new Error("A confirmed import rollback requires its prepared idempotency key.");
  }
  return {
    idempotencyKey: input.confirmedKey,
    confirmedKey: input.confirmedKey
  };
}

export function createConfirmedImportRollbackIdempotencyKey(
  probeKey: string,
  createKey: () => string
): string {
  const confirmedKey = createKey();
  if (confirmedKey === probeKey) {
    throw new Error("A confirmed import rollback requires a distinct idempotency key.");
  }
  return confirmedKey;
}
