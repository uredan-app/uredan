import { ApplicationError, accountExportOutputSchemaV1 } from "@uredan/application";
import type * as AccountExportServerModule from "@/lib/account-export-server";
import type * as RuntimeModule from "@/lib/runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";

const exportMocks = vi.hoisted(() => ({
  createAccountExportApplicationRuntime: vi.fn(),
  enforceAccountExportLimit: vi.fn(),
  exportAccountData: vi.fn(),
  getViewerSession: vi.fn(),
  isMockAuthMode: vi.fn()
}));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/runtime", async (importOriginal) => {
  const original = await importOriginal<typeof RuntimeModule>();
  return {
    ...original,
    getViewerSession: exportMocks.getViewerSession,
    isMockAuthMode: exportMocks.isMockAuthMode
  };
});

vi.mock("@/lib/account-export-server", async (importOriginal) => {
  const original = await importOriginal<typeof AccountExportServerModule>();
  return {
    ...original,
    createAccountExportApplicationRuntime: exportMocks.createAccountExportApplicationRuntime,
    enforceAccountExportLimit: exportMocks.enforceAccountExportLimit
  };
});

import { mockAccountExport } from "@/lib/account-export-server";
import { GET } from "./route";

const ownerId = "b1000000-0000-4000-8000-000000000001";
const now = new Date("2026-11-03T09:30:00.000Z");
const document = {
  ...mockAccountExport(new Request("http://localhost:3000/api/account/export"), now),
  access: {
    canWrite: false,
    entitlementState: "read_only" as const,
    entitlementReason: "trial_expired" as const,
    expiresAt: "2026-10-04T08:00:00.000Z"
  }
};

function exportRequest(
  url = "http://localhost:3000/api/account/export",
  headers: Record<string, string> = { "sec-fetch-site": "same-origin" }
): Request {
  return new Request(url, { method: "GET", headers });
}

describe("GET /api/account/export", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    exportMocks.isMockAuthMode.mockReturnValue(false);
    exportMocks.getViewerSession.mockResolvedValue({
      user: { id: ownerId },
      session: { id: "session-1" }
    });
    exportMocks.enforceAccountExportLimit.mockResolvedValue(undefined);
    exportMocks.exportAccountData.mockResolvedValue(document);
    exportMocks.createAccountExportApplicationRuntime.mockReturnValue({
      exportAccountData: exportMocks.exportAccountData
    });
  });

  it("downloads the owner's versioned document without caching", async () => {
    const response = await GET(exportRequest());

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="uredan-export-2026-11-03.json"'
    );
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(accountExportOutputSchemaV1.parse(await response.json())).toEqual(document);
  });

  it("derives the owner only from the validated session and checks the shared budget first", async () => {
    await GET(exportRequest());

    expect(exportMocks.enforceAccountExportLimit).toHaveBeenCalledWith(
      expect.any(Request),
      ownerId
    );
    const [principal] = exportMocks.createAccountExportApplicationRuntime.mock.calls[0]!;
    expect(principal.ownerId).toBe(ownerId);
    expect(principal.transport).toBe("browser");
    expect(exportMocks.exportAccountData).toHaveBeenCalledWith(principal, {});
    expect(exportMocks.enforceAccountExportLimit.mock.invocationCallOrder[0]).toBeLessThan(
      exportMocks.exportAccountData.mock.invocationCallOrder[0]!
    );
  });

  it("exports a read-only owner whose trial or subscription has expired", async () => {
    const response = await GET(exportRequest());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.access).toMatchObject({ canWrite: false, entitlementState: "read_only" });
  });

  it("requires authentication", async () => {
    exportMocks.getViewerSession.mockResolvedValue(null);

    const response = await GET(exportRequest());

    expect(response.status).toBe(401);
    expect(exportMocks.createAccountExportApplicationRuntime).not.toHaveBeenCalled();
  });

  it("returns 429 with Retry-After when the export budget is spent", async () => {
    exportMocks.enforceAccountExportLimit.mockRejectedValue(
      new ApplicationError("RATE_LIMITED", "Too many account exports were requested.", {
        retryAfterSeconds: 1800
      })
    );

    const response = await GET(exportRequest());

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("1800");
    expect(exportMocks.exportAccountData).not.toHaveBeenCalled();
  });

  it("rejects cross-site fetches so other sites cannot spend the budget", async () => {
    const response = await GET(exportRequest(undefined, { "sec-fetch-site": "cross-site" }));

    expect(response.status).toBe(403);
    expect(exportMocks.getViewerSession).not.toHaveBeenCalled();
    expect(exportMocks.enforceAccountExportLimit).not.toHaveBeenCalled();
  });

  it("rejects query input, including an attempted owner override", async () => {
    const response = await GET(
      exportRequest(`http://localhost:3000/api/account/export?ownerId=${ownerId}`)
    );

    expect(response.status).toBe(400);
    expect(exportMocks.createAccountExportApplicationRuntime).not.toHaveBeenCalled();
  });

  it("reports an unavailable export without leaking internals", async () => {
    exportMocks.exportAccountData.mockRejectedValue(
      new ApplicationError("UNAVAILABLE", "The account export is temporarily unavailable.")
    );

    const response = await GET(exportRequest());

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "The export could not be prepared. Try again."
    });
  });

  it("serves a schema-valid empty document under mock auth without a database", async () => {
    exportMocks.isMockAuthMode.mockReturnValue(true);
    exportMocks.getViewerSession.mockResolvedValue({
      user: { id: "uredan-local-user" },
      session: { id: "mock-session" }
    });

    const response = await GET(
      exportRequest(undefined, {
        "sec-fetch-site": "same-origin",
        cookie: "uredan-timezone=Europe%2FZagreb"
      })
    );
    const body = accountExportOutputSchemaV1.parse(await response.json());

    expect(response.status).toBe(200);
    expect(body.tasks).toEqual([]);
    expect(exportMocks.enforceAccountExportLimit).not.toHaveBeenCalled();
    expect(exportMocks.createAccountExportApplicationRuntime).not.toHaveBeenCalled();
  });
});
