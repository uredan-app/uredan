import { beforeEach, describe, expect, it, vi } from "vitest";

const routeMocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  getBrowserCalendarApplication: vi.fn(),
  rolloutState: vi.fn()
}));

vi.mock("@/lib/calendar-application-server", () => ({
  getBrowserCalendarApplication: routeMocks.getBrowserCalendarApplication
}));

vi.mock("@/lib/calendar-integration-config", () => ({
  resolveCalendarIntegrationRolloutState: routeMocks.rolloutState
}));

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/rate-limit")>();
  return { ...original, enforceRateLimit: routeMocks.enforceRateLimit };
});

import { PATCH } from "./route";
import { POST } from "../task/route";

const eventId = "5a3990c9-0dd2-4522-9c0f-38f97a7b4f16";
const ownerId = "674025ac-5930-46d2-98e1-4fb9f6b61c8d";
const principal = { trusted: true };

function request(
  path: string,
  method: "PATCH" | "POST",
  body: unknown,
  origin = "https://app.uredan.test"
) {
  return new Request(`https://app.uredan.test${path}`, {
    method,
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify(body)
  });
}

describe("Planner calendar event actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeMocks.rolloutState.mockReturnValue({ enabled: true, available: true });
    routeMocks.enforceRateLimit.mockResolvedValue(undefined);
    routeMocks.getBrowserCalendarApplication.mockResolvedValue({
      application: {
        setPlannerVisibility: vi.fn(async () => ({
          eventId,
          plannerDisposition: "dismissed"
        })),
        createTask: vi.fn(async () => ({
          eventId,
          taskId: "44444444-4444-4444-8444-444444444444",
          plannerDisposition: "task_created"
        }))
      },
      ownerId,
      principal
    });
  });

  it("dismisses only the owner-scoped event through the application capability", async () => {
    const response = await PATCH(
      request(`/api/calendar/events/${eventId}/planner`, "PATCH", { visible: false }),
      { params: Promise.resolve({ eventId }) }
    );
    const runtime = await routeMocks.getBrowserCalendarApplication.mock.results[0]!.value;

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      eventId,
      plannerDisposition: "dismissed"
    });
    expect(runtime.application.setPlannerVisibility).toHaveBeenCalledWith(
      principal,
      expect.objectContaining({ eventId, visible: false, mutationId: expect.any(String) })
    );
  });

  it("creates a populated task through the application capability", async () => {
    const response = await POST(
      request(`/api/calendar/events/${eventId}/task`, "POST", {
        plannedDate: "2026-08-10"
      }),
      { params: Promise.resolve({ eventId }) }
    );
    const runtime = await routeMocks.getBrowserCalendarApplication.mock.results[0]!.value;

    expect(response.status).toBe(201);
    expect(runtime.application.createTask).toHaveBeenCalledWith(
      principal,
      expect.objectContaining({ eventId, plannedDate: "2026-08-10" })
    );
  });

  it("rejects cross-origin mutations before authentication", async () => {
    const response = await PATCH(
      request(
        `/api/calendar/events/${eventId}/planner`,
        "PATCH",
        { visible: false },
        "https://evil.example"
      ),
      { params: Promise.resolve({ eventId }) }
    );

    expect(response.status).toBe(403);
    expect(routeMocks.getBrowserCalendarApplication).not.toHaveBeenCalled();
  });
});
