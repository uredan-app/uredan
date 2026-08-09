import { createECDH } from "node:crypto";

import type * as DbModule from "@uredan/db";
import type * as PlannerServerModule from "@/lib/planner-server";
import type * as RateLimitModule from "@/lib/rate-limit";
import type * as RuntimeModule from "@/lib/runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";

const pushRouteMocks = vi.hoisted(() => ({
  listForOwner: vi.fn(),
  upsertForOwner: vi.fn(),
  deleteForOwner: vi.fn(),
  getViewerSession: vi.fn(),
  isMockAuthMode: vi.fn(),
  getReadablePlannerContext: vi.fn(),
  enforceRateLimit: vi.fn(),
  getWebPushAvailability: vi.fn()
}));

vi.mock("@uredan/db", async (importOriginal) => {
  const original = await importOriginal<typeof DbModule>();
  return {
    ...original,
    createPushSubscriptionRepository: () => ({
      listForOwner: pushRouteMocks.listForOwner,
      upsertForOwner: pushRouteMocks.upsertForOwner,
      deleteForOwner: pushRouteMocks.deleteForOwner
    })
  };
});

vi.mock("@/lib/runtime", async (importOriginal) => {
  const original = await importOriginal<typeof RuntimeModule>();
  return {
    ...original,
    getViewerSession: pushRouteMocks.getViewerSession,
    isMockAuthMode: pushRouteMocks.isMockAuthMode
  };
});

vi.mock("@/lib/planner-server", async (importOriginal) => {
  const original = await importOriginal<typeof PlannerServerModule>();
  return {
    ...original,
    getReadablePlannerContext: pushRouteMocks.getReadablePlannerContext
  };
});

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof RateLimitModule>();
  return {
    ...original,
    enforceRateLimit: pushRouteMocks.enforceRateLimit
  };
});

vi.mock("@/lib/web-push-config", () => ({
  getWebPushAvailability: pushRouteMocks.getWebPushAvailability
}));

import { PushSubscriptionOwnershipConflictError } from "@uredan/db";

import { DELETE, GET, POST, PUT } from "./route";

const ownerId = "11111111-1111-4111-8111-111111111111";
const routeUrl = "https://app.uredan.example/api/push-subscriptions";

function p256Key(privateByte: number): string {
  const key = createECDH("prime256v1");
  const privateKey = Buffer.alloc(32);
  privateKey[31] = privateByte;
  key.setPrivateKey(privateKey);
  return key.getPublicKey().toString("base64url");
}

function request(method: "DELETE" | "GET" | "POST" | "PUT", body?: unknown): Request {
  return new Request(routeUrl, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      origin: "https://app.uredan.example"
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

describe("push subscription route", () => {
  const configuredPublicKey = p256Key(7);

  beforeEach(() => {
    vi.clearAllMocks();
    pushRouteMocks.getViewerSession.mockResolvedValue({
      user: {
        id: ownerId,
        email: "owner@example.com",
        name: "Owner",
        image: null
      }
    });
    pushRouteMocks.isMockAuthMode.mockReturnValue(false);
    pushRouteMocks.getReadablePlannerContext.mockResolvedValue({
      entitlement: { canWrite: true }
    });
    pushRouteMocks.getWebPushAvailability.mockReturnValue({
      available: true,
      deliveryMode: "scheduled",
      configuration: {
        publicKey: configuredPublicKey,
        privateKey: "server-only-private-key",
        subject: "mailto:notifications@uredan.example"
      }
    });
    pushRouteMocks.upsertForOwner.mockResolvedValue({});
    pushRouteMocks.deleteForOwner.mockResolvedValue(true);
  });

  it("fails closed without exposing a public key when delivery is not completely configured", async () => {
    pushRouteMocks.getWebPushAvailability.mockReturnValue({ available: false });

    const response = await GET(request("GET"));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      available: false,
      subscribed: false,
      subscriptionCount: 0
    });
    expect(pushRouteMocks.listForOwner).not.toHaveBeenCalled();
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("derives ownership and injects the deployment VAPID key on subscription writes", async () => {
    const clientSuppliedPublicKey = p256Key(9);
    const endpoint = "https://updates.push.services.mozilla.com/wpush/example";

    const response = await PUT(
      request("PUT", {
        endpoint,
        keys: {
          p256dh: p256Key(11),
          auth: Buffer.alloc(16, 13).toString("base64url")
        },
        expirationTime: null,
        vapidPublicKey: clientSuppliedPublicKey,
        ownerId: "22222222-2222-4222-8222-222222222222"
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      available: true,
      deliveryMode: "scheduled",
      subscribed: true
    });
    expect(pushRouteMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId })
    );
    expect(pushRouteMocks.upsertForOwner).toHaveBeenCalledWith(ownerId, {
      endpoint,
      keys: {
        p256dh: p256Key(11),
        auth: Buffer.alloc(16, 13).toString("base64url")
      },
      expirationTime: null,
      vapidPublicKey: configuredPublicKey
    });
  });

  it("requires the browser's current keys and expiry to match before reporting it enabled", async () => {
    const endpoint = "https://updates.push.services.mozilla.com/wpush/example";
    const p256dh = p256Key(11);
    const auth = Buffer.alloc(16, 13).toString("base64url");
    const expirationTime = new Date("2099-08-01T08:00:00.000Z");
    pushRouteMocks.listForOwner.mockResolvedValue([
      {
        endpoint,
        p256dh,
        auth,
        vapidPublicKey: configuredPublicKey,
        expirationTime
      }
    ]);

    const current = await POST(
      request("POST", {
        endpoint,
        keys: { p256dh, auth },
        expirationTime: expirationTime.getTime()
      })
    );
    const rotated = await POST(
      request("POST", {
        endpoint,
        keys: { p256dh, auth: Buffer.alloc(16, 17).toString("base64url") },
        expirationTime: expirationTime.getTime()
      })
    );

    expect(current.status).toBe(200);
    await expect(current.json()).resolves.toEqual({
      available: true,
      deliveryMode: "scheduled",
      subscribed: true
    });
    expect(rotated.status).toBe(200);
    await expect(rotated.json()).resolves.toEqual({
      available: true,
      deliveryMode: "scheduled",
      subscribed: false
    });
  });

  it("does not let a browser move another owner's endpoint", async () => {
    pushRouteMocks.upsertForOwner.mockRejectedValue(new PushSubscriptionOwnershipConflictError());

    const response = await PUT(
      request("PUT", {
        endpoint: "https://updates.push.services.mozilla.com/wpush/already-owned",
        keys: {
          p256dh: p256Key(15),
          auth: Buffer.alloc(16, 17).toString("base64url")
        },
        expirationTime: null
      })
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: "This browser subscription belongs to another account."
    });
  });

  it("allows an authenticated browser to unsubscribe while the delivery kill switch is off", async () => {
    const endpoint = "https://updates.push.services.mozilla.com/wpush/disabled-deployment";
    pushRouteMocks.getWebPushAvailability.mockReturnValue({ available: false });

    const response = await DELETE(request("DELETE", { endpoint }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      available: false,
      subscribed: false,
      removed: true
    });
    expect(pushRouteMocks.deleteForOwner).toHaveBeenCalledWith(ownerId, endpoint);
    expect(pushRouteMocks.enforceRateLimit).not.toHaveBeenCalled();
  });
});
