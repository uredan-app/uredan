import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  assertSameOrigin: vi.fn(),
  create: vi.fn(),
  enforceRateLimit: vi.fn(),
  getRuntime: vi.fn()
}));

vi.mock("@/lib/external-draft-application-server", () => ({
  getBrowserExternalDraftApplication: routeMocks.getRuntime
}));
vi.mock("@/lib/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/http")>()),
  assertSameOrigin: routeMocks.assertSameOrigin
}));
vi.mock("@/lib/rate-limit", () => ({
  enforceRateLimit: routeMocks.enforceRateLimit,
  rateLimitPolicies: {
    externalDraftMutation: { name: "externalDraftMutation" },
    taskMutation: { name: "taskMutation" }
  }
}));
vi.mock("@/lib/route-telemetry", () => ({
  annotateRouteTelemetry: vi.fn(),
  annotateRouteTelemetryOwner: vi.fn(),
  withRouteTelemetry: (_options: unknown, handler: unknown) => handler
}));

import { POST } from "./route";

const taskId = "11111111-1111-4111-8111-111111111111";
const principal = { ownerId: "22222222-2222-4222-8222-222222222222" };

describe("external draft create route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.getRuntime.mockResolvedValue({
      ownerId: principal.ownerId,
      principal,
      application: { create: routeMocks.create }
    });
    routeMocks.create.mockResolvedValue({
      taskId,
      idempotencyKey: "55555555-5555-4555-8555-555555555555",
      status: "provider_acknowledged",
      receipt: {}
    });
  });

  it("requires explicit confirmation and dispatches the route-bound task", async () => {
    const requestBody = {
      taskId,
      taskVersion: 4,
      connectionId: "44444444-4444-4444-8444-444444444444",
      connectionGrantRevision: 2,
      association: { kind: "new_message" },
      fields: {
        to: ["person@example.com"],
        cc: [],
        bcc: [],
        subject: "Reviewed subject",
        body: "Reviewed body"
      },
      previewRevision: 1,
      previewDigest: "a".repeat(64),
      confirmed: true,
      idempotencyKey: "55555555-5555-4555-8555-555555555555"
    };
    const response = await POST(
      new Request(`http://localhost:3000/api/task-system/tasks/${taskId}/external-draft`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(requestBody)
      }),
      { params: Promise.resolve({ taskId }) }
    );

    expect(response.status).toBe(200);
    expect(routeMocks.create).toHaveBeenCalledWith(
      principal,
      expect.objectContaining({ taskId, confirmed: true })
    );
    expect(routeMocks.enforceRateLimit).toHaveBeenNthCalledWith(1, {
      request: expect.any(Request),
      policy: { name: "taskMutation" },
      ownerId: principal.ownerId
    });
    expect(routeMocks.enforceRateLimit).toHaveBeenNthCalledWith(2, {
      request: expect.any(Request),
      policy: { name: "externalDraftMutation" },
      ownerId: principal.ownerId
    });
  });

  it("accepts a schema-valid multibyte payload through the shared browser bound", async () => {
    const body = "😀".repeat(50_000);
    const response = await POST(
      new Request(`http://localhost:3000/api/task-system/tasks/${taskId}/external-draft`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          taskVersion: 4,
          connectionId: "44444444-4444-4444-8444-444444444444",
          connectionGrantRevision: 2,
          association: { kind: "new_message" },
          fields: {
            to: ["person@example.com"],
            cc: [],
            bcc: [],
            subject: "Reviewed subject",
            body
          },
          previewRevision: 1,
          previewDigest: "a".repeat(64),
          confirmed: true,
          idempotencyKey: "55555555-5555-4555-8555-555555555555"
        })
      }),
      { params: Promise.resolve({ taskId }) }
    );

    expect(response.status).toBe(200);
    expect(routeMocks.create).toHaveBeenCalledWith(
      principal,
      expect.objectContaining({ fields: expect.objectContaining({ body }) })
    );
  });

  it("does not dispatch an unconfirmed draft", async () => {
    const response = await POST(
      new Request(`http://localhost:3000/api/task-system/tasks/${taskId}/external-draft`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          taskVersion: 4,
          connectionId: "44444444-4444-4444-8444-444444444444",
          connectionGrantRevision: 2,
          association: { kind: "new_message" },
          fields: {
            to: ["person@example.com"],
            cc: [],
            bcc: [],
            subject: "Reviewed subject",
            body: "Reviewed body"
          },
          previewRevision: 1,
          previewDigest: "a".repeat(64),
          confirmed: false,
          idempotencyKey: "55555555-5555-4555-8555-555555555555"
        })
      }),
      { params: Promise.resolve({ taskId }) }
    );

    expect(response.status).toBe(400);
    expect(routeMocks.create).not.toHaveBeenCalled();
  });
});
