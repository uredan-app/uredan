import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  application: {
    addAttachmentV2: vi.fn(),
    listAttachments: vi.fn(),
    removeAttachmentV2: vi.fn()
  },
  getReadableBrowserTaskApplication: vi.fn(),
  prepareBrowserTaskApplicationMutation: vi.fn()
}));

vi.mock("@/lib/task-application-server", () => ({
  getReadableBrowserTaskApplication: routeMocks.getReadableBrowserTaskApplication,
  prepareBrowserTaskApplicationMutation: routeMocks.prepareBrowserTaskApplicationMutation
}));

import { DELETE } from "./[attachmentId]/route";
import { GET, POST } from "./route";

const ownerId = "99999999-9999-4999-8999-999999999999";
const taskId = "11111111-1111-4111-8111-111111111111";
const attachmentId = "22222222-2222-4222-8222-222222222222";
const principal = { ownerId, source: "browser" as const, scopes: new Set<string>() };
const browser = { application: routeMocks.application, principal };
const attachment = {
  id: attachmentId,
  taskId,
  filename: "garden.jpg",
  contentType: "image/jpeg",
  sizeBytes: 2048,
  createdAt: "2026-08-08T12:00:00.000Z",
  taskTitle: "Review garden",
  taskCompleted: false,
  taskTrashed: false
};

describe("task attachment browser routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.getReadableBrowserTaskApplication.mockResolvedValue(browser);
    routeMocks.prepareBrowserTaskApplicationMutation.mockResolvedValue(browser);
    routeMocks.application.listAttachments.mockResolvedValue({
      attachments: [attachment],
      nextCursor: null,
      total: 1
    });
    routeMocks.application.addAttachmentV2.mockResolvedValue({
      attachment,
      previousTaskVersion: 3,
      taskVersion: 4
    });
    routeMocks.application.removeAttachmentV2.mockResolvedValue({
      attachmentId,
      removed: true,
      previousTaskVersion: 4,
      taskVersion: 5
    });
  });

  it("maps typed library filters and adds authenticated content URLs", async () => {
    const response = await GET(
      new Request(
        `https://app.uredan.example/api/task-attachments?category=photos&taskId=${taskId}&query=garden&cursor=next&limit=25`
      )
    );

    expect(response.status).toBe(200);
    expect(routeMocks.application.listAttachments).toHaveBeenCalledWith(principal, {
      category: "photos",
      taskId,
      query: "garden",
      cursor: "next",
      limit: 25
    });
    await expect(response.json()).resolves.toEqual({
      attachments: [
        {
          ...attachment,
          contentUrl: `/api/task-attachments/${attachmentId}/content`
        }
      ],
      nextCursor: null,
      total: 1
    });
  });

  it("delegates add and permanent remove through the shared application with the task version", async () => {
    const addInput = {
      attachmentId,
      taskId,
      source: { kind: "image_url", url: "https://images.example.test/garden.jpg" }
    };
    const addResponse = await POST(
      new Request("https://app.uredan.example/api/task-attachments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(addInput)
      })
    );
    expect(addResponse.status).toBe(201);
    expect(routeMocks.application.addAttachmentV2).toHaveBeenCalledWith(principal, addInput);
    await expect(addResponse.json()).resolves.toEqual({
      attachment: { ...attachment, contentUrl: `/api/task-attachments/${attachmentId}/content` },
      previousTaskVersion: 3,
      taskVersion: 4
    });

    const removeResponse = await DELETE(
      new Request(`https://app.uredan.example/api/task-attachments/${attachmentId}`, {
        method: "DELETE"
      }),
      { params: Promise.resolve({ attachmentId }) }
    );
    expect(removeResponse.status).toBe(200);
    expect(routeMocks.application.removeAttachmentV2).toHaveBeenCalledWith(principal, {
      attachmentId
    });
    await expect(removeResponse.json()).resolves.toEqual({
      attachmentId,
      removed: true,
      previousTaskVersion: 4,
      taskVersion: 5
    });
  });
});
