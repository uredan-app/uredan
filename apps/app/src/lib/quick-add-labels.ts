import { readTaskSystemJson } from "./task-system-request";

export type QuickAddLabelAssignmentResult = {
  taskId: string;
  taskVersion: number;
  labels: Array<{
    id: string;
    name: string;
    normalizedName: string;
    archived: boolean;
    version: number;
  }>;
};

type QuickAddLabelRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export async function assignQuickAddLabels(
  input: {
    taskId: string;
    expectedTaskVersion: number;
    labelIds: readonly string[];
    idempotencyKey: string;
  },
  request: QuickAddLabelRequest = fetch
): Promise<QuickAddLabelAssignmentResult> {
  const response = await request(
    `/api/task-system/tasks/${encodeURIComponent(input.taskId)}/labels`,
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        idempotencyKey: input.idempotencyKey,
        expectedTaskVersion: input.expectedTaskVersion,
        labelIds: [...input.labelIds].sort()
      })
    }
  );
  return readTaskSystemJson<QuickAddLabelAssignmentResult>(
    response,
    "The task was created, but its labels could not be applied."
  );
}
