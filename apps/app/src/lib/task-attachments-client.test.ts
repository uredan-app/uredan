import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@vercel/blob/client", () => ({ upload: vi.fn() }));

import { attachDraftsToTask } from "./task-attachments-client";

const ownerId = "99999999-9999-4999-8999-999999999999";
const taskId = "11111111-1111-4111-8111-111111111111";
const firstId = "22222222-2222-4222-8222-222222222222";
const secondId = "33333333-3333-4333-8333-333333333333";

afterEach(() => vi.unstubAllGlobals());

describe("task attachment client batches", () => {
  it("returns successful attachments and only the failed drafts for a safe retry", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          {
            attachment: {
              id: firstId,
              taskId,
              taskTitle: "Review garden",
              taskCompleted: false,
              taskTrashed: false,
              filename: "first.jpg",
              contentType: "image/jpeg",
              sizeBytes: 3,
              createdAt: "2026-08-08T12:00:00.000Z",
              contentUrl: `/api/task-attachments/${firstId}/content`
            }
          },
          { status: 201 }
        )
      )
      .mockResolvedValueOnce(Response.json({ error: "Remote image failed." }, { status: 400 }));
    vi.stubGlobal("fetch", fetchMock);
    const first = {
      id: firstId,
      kind: "image_url" as const,
      url: "https://images.example.test/first.jpg"
    };
    const second = {
      id: secondId,
      kind: "image_url" as const,
      url: "https://images.example.test/second.jpg"
    };

    const result = await attachDraftsToTask(ownerId, taskId, [first, second]);

    expect(result.attachments).toEqual([expect.objectContaining({ id: firstId })]);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]).toMatchObject({ draft: second, error: expect.any(Error) });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
