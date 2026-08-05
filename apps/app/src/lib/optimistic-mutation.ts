export type OptimisticMutationOptions<T> = {
  applyOptimistic: () => void;
  persist: () => T | Promise<T>;
  applyAuthoritative: (value: T) => void;
  rollback: () => void;
};

export async function runOptimisticMutation<T>({
  applyOptimistic,
  persist,
  applyAuthoritative,
  rollback
}: OptimisticMutationOptions<T>): Promise<T> {
  applyOptimistic();
  try {
    const value = await persist();
    applyAuthoritative(value);
    return value;
  } catch (error) {
    rollback();
    throw error;
  }
}
