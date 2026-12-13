import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { updateStatusCatalogV3, principal } = vi.hoisted(() => ({
  updateStatusCatalogV3: vi.fn(),
  principal: { ownerId: "11111111-1111-4111-8111-111111111111", source: "browser" }
}));

vi.mock("@/lib/task-server", () => ({
  advancedTaskSystemRouteError: vi.fn((error: Error) =>
    Response.json({ error: "version_conflict", message: error.message }, { status: 409 })
  ),
  getReadableAdvancedBrowserTaskApplication: vi.fn(),
  prepareAdvancedBrowserTaskApplicationMutation: vi.fn().mockResolvedValue({
    application: { updateStatusCatalogV3 },
    principal
  }),
  readAdvancedTaskJsonObject: vi.fn(async (request: Request) => request.json())
}));

import { PATCH } from "./route";

/**
 * The fields a route record may carry (`buildRouteTelemetryRecord`): this route annotates only its
 * owner, which the record holds as a keyed hash.
 */
const ROUTE_RECORD_FIELDS = [
  "durationMs",
  "environment",
  "errorCode",
  "event",
  "method",
  "outcome",
  "ownerHash",
  "redactedFieldCount",
  "region",
  "release",
  "requestId",
  "route",
  "status"
];

const SECRET = "telemetry-secret-value-with-enough-entropy";
const previousSecret = process.env.RATE_LIMIT_SECRET;
let logged: { mock: { calls: unknown[][] }; mockRestore: () => void }[] = [];

function records(): Record<string, unknown>[] {
  return logged.flatMap((spy) => spy.mock.calls.map((call) => call[1] as Record<string, unknown>));
}

const body = {
  listId: null,
  expectedVersion: 3,
  statuses: [{ id: "22222222-2222-4222-8222-222222222222", name: "Waiting on legal" }]
};

function patch(): Request {
  return new Request("https://app.uredan.test/api/task-system/statuses", {
    method: "PATCH",
    headers: { "content-type": "application/json", "x-request-id": "iad1::statuses-1" },
    body: JSON.stringify(body)
  });
}

beforeEach(() => {
  process.env.RATE_LIMIT_SECRET = SECRET;
  updateStatusCatalogV3.mockReset();
  logged = (["error", "warn", "info"] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => undefined)
  );
});

afterEach(() => {
  for (const spy of logged) spy.mockRestore();
  if (previousSecret === undefined) delete process.env.RATE_LIMIT_SECRET;
  else process.env.RATE_LIMIT_SECRET = previousSecret;
});

describe("PATCH /api/task-system/statuses", () => {
  it("saves through the canonical capability and records its status and duration", async () => {
    updateStatusCatalogV3.mockResolvedValue({ catalog: { version: 4 }, statuses: [] });

    const response = await PATCH(patch());

    expect(response.status).toBe(200);
    expect(updateStatusCatalogV3).toHaveBeenCalledWith(principal, body);
    await expect(response.json()).resolves.toEqual({ catalog: { version: 4 }, statuses: [] });
    expect(response.headers.get("x-request-id")).toBe("iad1::statuses-1");
    const [record] = records();
    expect(records()).toHaveLength(1);
    expect(record).toMatchObject({
      event: "route_request",
      requestId: "iad1::statuses-1",
      route: "/api/task-system/statuses",
      method: "PATCH",
      status: 200,
      outcome: "succeeded",
      errorCode: null,
      redactedFieldCount: 0
    });
    expect(record!.durationMs).toEqual(expect.any(Number));
    expect(Object.keys(record!).sort()).toEqual(ROUTE_RECORD_FIELDS);
  });

  it("records a refused save by its status alone", async () => {
    updateStatusCatalogV3.mockRejectedValue(new Error("Catalog 3 changed for Waiting on legal"));

    const response = await PATCH(patch());

    expect(response.status).toBe(409);
    const [record] = records();
    expect(records()).toHaveLength(1);
    expect(record).toMatchObject({
      route: "/api/task-system/statuses",
      method: "PATCH",
      status: 409,
      outcome: "rejected"
    });
    expect(Object.keys(record!).sort()).toEqual(ROUTE_RECORD_FIELDS);
  });

  it("never records the owner, the workflow, or an error message", async () => {
    updateStatusCatalogV3.mockResolvedValueOnce({ catalog: { version: 4 }, statuses: [] });
    await PATCH(patch());
    updateStatusCatalogV3.mockRejectedValueOnce(
      new Error("Catalog 3 changed for Waiting on legal")
    );
    await PATCH(patch());

    const serialized = JSON.stringify(records());
    expect(serialized).not.toContain(principal.ownerId);
    expect(serialized).not.toContain("Waiting on legal");
    expect(serialized).not.toContain("22222222-2222-4222-8222-222222222222");
    expect(records().map(({ ownerHash }) => ownerHash)).toEqual([
      expect.stringMatching(/^[a-f0-9]+$/),
      expect.stringMatching(/^[a-f0-9]+$/)
    ]);
  });
});
