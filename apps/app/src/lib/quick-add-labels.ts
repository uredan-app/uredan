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

export type QuickAddListLabelAssignmentResult = QuickAddLabelAssignmentResult;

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

export async function assignQuickAddListLabels(
  input: {
    taskId: string;
    expectedTaskVersion: number;
    listId: string;
    labelIds: readonly string[];
    idempotencyKey: string;
  },
  request: QuickAddLabelRequest = fetch
): Promise<QuickAddListLabelAssignmentResult> {
  const response = await request(
    `/api/task-system/tasks/${encodeURIComponent(input.taskId)}/list-labels`,
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        idempotencyKey: input.idempotencyKey,
        expectedTaskVersion: input.expectedTaskVersion,
        listId: input.listId,
        labelIds: [...input.labelIds].sort()
      })
    }
  );
  return readTaskSystemJson<QuickAddListLabelAssignmentResult>(
    response,
    "The task was created, but its List labels could not be applied."
  );
}
