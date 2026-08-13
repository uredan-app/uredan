import { describe, expect, it, vi } from "vitest";

import { assignQuickAddLabels, assignQuickAddListLabels } from "./quick-add-labels";

const taskId = "11111111-1111-4111-8111-111111111111";
const firstLabelId = "22222222-2222-4222-8222-222222222222";
const secondLabelId = "33333333-3333-4333-8333-333333333333";
const idempotencyKey = "44444444-4444-4444-8444-444444444444";
const listId = "55555555-5555-4555-8555-555555555555";

describe("Quick Add label assignment", () => {
  it("keeps the follow-up idempotency key stable and canonicalizes label order", async () => {
    const request = vi.fn().mockResolvedValue(
      Response.json({
        taskId,
        taskVersion: 2,
        labels: []
      })
    );

    await assignQuickAddLabels(
      {
        taskId,
        expectedTaskVersion: 1,
        labelIds: [secondLabelId, firstLabelId],
        idempotencyKey
      },
      request
    );

    expect(request).toHaveBeenCalledWith(`/api/task-system/tasks/${taskId}/labels`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        idempotencyKey,
        expectedTaskVersion: 1,
        labelIds: [firstLabelId, secondLabelId]
      })
    });
  });

  it("assigns List-scoped labels through the scoped endpoint", async () => {
    const request = vi.fn().mockResolvedValue(
      Response.json({
        taskId,
        taskVersion: 2,
        labels: []
      })
    );

    await assignQuickAddListLabels(
      {
        taskId,
        expectedTaskVersion: 1,
        listId,
        labelIds: [secondLabelId, firstLabelId],
        idempotencyKey
      },
      request
    );

    expect(request).toHaveBeenCalledWith(`/api/task-system/tasks/${taskId}/list-labels`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        idempotencyKey,
        expectedTaskVersion: 1,
        listId,
        labelIds: [firstLabelId, secondLabelId]
      })
    });
  });
});
