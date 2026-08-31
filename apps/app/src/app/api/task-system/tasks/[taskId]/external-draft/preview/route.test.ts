import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  assertSameOrigin: vi.fn(),
  enforceRateLimit: vi.fn(),
  preview: vi.fn(),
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
  rateLimitPolicies: { taskMutation: { name: "taskMutation" } }
}));
vi.mock("@/lib/route-telemetry", () => ({
  annotateRouteTelemetry: vi.fn(),
  annotateRouteTelemetryOwner: vi.fn(),
  withRouteTelemetry: (_options: unknown, handler: unknown) => handler
}));

import { POST } from "./route";

const taskId = "11111111-1111-4111-8111-111111111111";
const principal = { ownerId: "22222222-2222-4222-8222-222222222222" };

describe("external draft preview route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.getRuntime.mockResolvedValue({
      ownerId: principal.ownerId,
      principal,
      application: { preview: routeMocks.preview }
    });
    routeMocks.preview.mockResolvedValue({ provider: "gmail" });
  });

  it("binds the route task ID and returns an uncacheable preview", async () => {
    const response = await POST(
      new Request(`http://localhost:3000/api/task-system/tasks/${taskId}/external-draft/preview`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          taskId: "33333333-3333-4333-8333-333333333333",
          taskVersion: 4,
          connectionId: "44444444-4444-4444-8444-444444444444",
          association: { kind: "new_message" },
          fields: {
            to: ["person@example.com"],
            cc: [],
            bcc: [],
            subject: "Reviewed subject",
            body: "Reviewed body"
          }
        })
      }),
      { params: Promise.resolve({ taskId }) }
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(routeMocks.preview).toHaveBeenCalledWith(
      principal,
      expect.objectContaining({ taskId, association: { kind: "new_message" } })
    );
  });

  it("accepts the complete shared schema payload instead of a narrower byte subset", async () => {
    const body = "😀".repeat(50_000);
    const response = await POST(
      new Request(`http://localhost:3000/api/task-system/tasks/${taskId}/external-draft/preview`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          taskVersion: 4,
          connectionId: "44444444-4444-4444-8444-444444444444",
          association: { kind: "new_message" },
          fields: {
            to: ["person@example.com"],
            cc: [],
            bcc: [],
            subject: "Reviewed subject",
            body
          }
        })
      }),
      { params: Promise.resolve({ taskId }) }
    );

    expect(response.status).toBe(200);
    expect(routeMocks.preview).toHaveBeenCalledWith(
      principal,
      expect.objectContaining({ fields: expect.objectContaining({ body }) })
    );
  });

  it("rejects a non-JSON request before application dispatch", async () => {
    const response = await POST(
      new Request(`http://localhost:3000/api/task-system/tasks/${taskId}/external-draft/preview`, {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "not-json"
      }),
      { params: Promise.resolve({ taskId }) }
    );

    expect(response.status).toBe(400);
    expect(routeMocks.preview).not.toHaveBeenCalled();
  });

  it("maps malformed JSON to the bounded invalid-request response", async () => {
    const response = await POST(
      new Request(`http://localhost:3000/api/task-system/tasks/${taskId}/external-draft/preview`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{"
      }),
      { params: Promise.resolve({ taskId }) }
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "The request was not valid.",
      code: "invalid_request"
    });
    expect(routeMocks.preview).not.toHaveBeenCalled();
  });
});
