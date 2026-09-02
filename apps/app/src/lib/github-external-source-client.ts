const GITHUB_UNLINK_COMMIT_DELAY_MS = 5_500;

export type ScheduledGithubExternalSourceUnlink = Readonly<{
  cancel: () => boolean;
}>;

export async function deleteGithubExternalSource(input: {
  taskId: string;
  linkId?: string;
  expectedLinkVersion: number;
  idempotencyKey: string;
  fetcher?: typeof fetch;
}): Promise<void> {
  const response = await (input.fetcher ?? fetch)(
    `/api/task-system/tasks/${encodeURIComponent(input.taskId)}/external-source`,
    {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(input.linkId ? { linkId: input.linkId } : {}),
        expectedLinkVersion: input.expectedLinkVersion,
        idempotencyKey: input.idempotencyKey
      })
    }
  );
  if (!response.ok) throw new Error("GitHub unlink failed");
}

export function scheduleGithubExternalSourceUnlink(input: {
  taskId: string;
  linkId?: string;
  expectedLinkVersion: number;
  idempotencyKey: string;
  mock?: boolean;
  delayMs?: number;
  fetcher?: typeof fetch;
  onCommitted?: () => void;
  onFailure: (error: unknown) => void;
}): ScheduledGithubExternalSourceUnlink {
  let cancellable = true;
  const timeout = setTimeout(() => {
    cancellable = false;
    const commit = input.mock
      ? Promise.resolve()
      : deleteGithubExternalSource({
          taskId: input.taskId,
          linkId: input.linkId,
          expectedLinkVersion: input.expectedLinkVersion,
          idempotencyKey: input.idempotencyKey,
          fetcher: input.fetcher
        });
    void commit.then(input.onCommitted).catch(input.onFailure);
  }, input.delayMs ?? GITHUB_UNLINK_COMMIT_DELAY_MS);

  return {
    cancel() {
      if (!cancellable) return false;
      cancellable = false;
      clearTimeout(timeout);
      return true;
    }
  };
}
