import type * as ApplicationServerModule from "@/lib/application-server";
import type * as RateLimitModule from "@/lib/rate-limit";
import type * as RuntimeModule from "@/lib/runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";

const weeklyReviewMocks = vi.hoisted(() => ({
  completeWeeklyReview: vi.fn(),
  enforceRateLimit: vi.fn(),
  getBrowserApplicationRuntime: vi.fn(),
  getViewerSession: vi.fn(),
  isMockAuthMode: vi.fn(),
  principal: { subject: "owner-1", transport: "browser" as const }
}));

vi.mock("@/lib/application-server", async (importOriginal) => {
  const original = await importOriginal<typeof ApplicationServerModule>();
  return {
    ...original,
    getBrowserApplicationRuntime: weeklyReviewMocks.getBrowserApplicationRuntime
  };
});

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof RateLimitModule>();
  return {
    ...original,
    enforceRateLimit: weeklyReviewMocks.enforceRateLimit
  };
});

vi.mock("@/lib/runtime", async (importOriginal) => {
  const original = await importOriginal<typeof RuntimeModule>();
  return {
    ...original,
    getViewerSession: weeklyReviewMocks.getViewerSession,
    isMockAuthMode: weeklyReviewMocks.isMockAuthMode
  };
});

import { POST } from "./route";

const routeUrl = "https://app.uredan.example/api/weekly-review";

function weeklyReviewRequest(
  body: unknown,
  origin = "https://app.uredan.example",
  url = routeUrl
): Request {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify(body)
  });
}

describe("weekly review completion route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    weeklyReviewMocks.isMockAuthMode.mockReturnValue(false);
    weeklyReviewMocks.getViewerSession.mockResolvedValue({
      user: {
        id: "owner-1",
        email: "owner@example.com",
        name: "Owner",
        image: null
      }
    });
    weeklyReviewMocks.getBrowserApplicationRuntime.mockResolvedValue({
      application: { completeWeeklyReview: weeklyReviewMocks.completeWeeklyReview },
      ownerId: "owner-1",
      principal: weeklyReviewMocks.principal
    });
    weeklyReviewMocks.completeWeeklyReview.mockResolvedValue({
      completedWeekStart: "2026-08-03"
    });
  });

  it("records the authenticated account completion through the application boundary", async () => {
    const response = await POST(weeklyReviewRequest({ reviewWeekStart: "2026-08-03" }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ completedWeekStart: "2026-08-03" });
    expect(weeklyReviewMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: "owner-1" })
    );
    expect(weeklyReviewMocks.completeWeeklyReview).toHaveBeenCalledWith(
      weeklyReviewMocks.principal,
      { reviewWeekStart: "2026-08-03" }
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("rejects invalid, foreign-origin, and unauthenticated requests before mutation", async () => {
    const invalid = await POST(weeklyReviewRequest({ reviewWeekStart: "2026-08-04" }));
    const foreign = await POST(
      weeklyReviewRequest({ reviewWeekStart: "2026-08-03" }, "https://attacker.example")
    );
    weeklyReviewMocks.getViewerSession.mockResolvedValueOnce(null);
    const unauthenticated = await POST(weeklyReviewRequest({ reviewWeekStart: "2026-08-03" }));

    expect(invalid.status).toBe(400);
    expect(foreign.status).toBe(403);
    expect(unauthenticated.status).toBe(401);
    expect(weeklyReviewMocks.completeWeeklyReview).not.toHaveBeenCalled();
  });

  it("keeps the deterministic mock adapter HttpOnly and development-safe", async () => {
    weeklyReviewMocks.isMockAuthMode.mockReturnValue(true);

    const response = await POST(
      weeklyReviewRequest(
        { reviewWeekStart: "2026-08-03" },
        "http://localhost:3000",
        "http://localhost:3000/api/weekly-review"
      )
    );
    const cookie = response.headers.get("set-cookie");

    expect(response.status).toBe(200);
    expect(cookie).toContain("uredan_mock_weekly_reviewed=2026-08-03");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).not.toContain("Secure");
    expect(weeklyReviewMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(weeklyReviewMocks.getBrowserApplicationRuntime).not.toHaveBeenCalled();
  });
});
