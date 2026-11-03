import type * as BillingModule from "@uredan/billing";
import type * as BillingServerModule from "@uredan/billing/server";
import type * as CalendarIntegrationServiceModule from "@/lib/calendar-integration-service";
import type * as GmailIntegrationServiceModule from "@/lib/gmail-integration-service";
import type * as GithubWorkSourceServiceModule from "@/lib/github-work-source-service";
import type * as PlannerServerModule from "@/lib/planner-server";
import type * as RateLimitModule from "@/lib/rate-limit";
import type * as TaskAttachmentStorageModule from "@/lib/task-attachment-storage";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createPlannerSyncScopeToken } from "@/lib/planner-sync-scope";

const billingMocks = vi.hoisted(() => ({
  beginCalendarConnectionsForAccountDeletion: vi.fn(),
  cancelSubscriptionImmediately: vi.fn(),
  clearCalendarConnectionsForAccountDeletion: vi.fn(),
  constructStripeEvent: vi.fn(),
  createCheckoutSession: vi.fn(),
  createPortalSession: vi.fn(),
  deleteCurrentAuthUser: vi.fn(),
  enforceRateLimit: vi.fn(),
  finalizeTaskAttachmentAccountDeletion: vi.fn(),
  getAuthSession: vi.fn(),
  getReadablePlannerContext: vi.fn(),
  prepareTaskAttachmentAccountDeletion: vi.fn(),
  revokeCalendarConnectionsForAccountDeletion: vi.fn(),
  revokeGmailConnectionsForAccountDeletion: vi.fn(),
  revokeGithubConnectionsForAccountDeletion: vi.fn(),
  revokeLinearConnectionsForAccountDeletion: vi.fn(),
  revokeSlackBindingsForAccountDeletion: vi.fn(),
  retrieveSubscription: vi.fn()
}));

vi.mock("@uredan/auth/server", () => ({
  deleteCurrentAuthUser: billingMocks.deleteCurrentAuthUser,
  getAuthSession: billingMocks.getAuthSession
}));

vi.mock("@uredan/billing/server", async (importOriginal) => {
  const original = await importOriginal<typeof BillingServerModule>();
  return {
    ...original,
    cancelSubscriptionImmediately: billingMocks.cancelSubscriptionImmediately,
    createCheckoutSession: billingMocks.createCheckoutSession,
    createPortalSession: billingMocks.createPortalSession
  };
});

vi.mock("@uredan/billing", async (importOriginal) => {
  const original = await importOriginal<typeof BillingModule>();
  return {
    ...original,
    constructStripeEvent: billingMocks.constructStripeEvent,
    retrieveSubscription: billingMocks.retrieveSubscription
  };
});

vi.mock("@/lib/calendar-integration-service", async (importOriginal) => {
  const original = await importOriginal<typeof CalendarIntegrationServiceModule>();
  return {
    ...original,
    beginCalendarConnectionsForAccountDeletion:
      billingMocks.beginCalendarConnectionsForAccountDeletion,
    clearCalendarConnectionsForAccountDeletion:
      billingMocks.clearCalendarConnectionsForAccountDeletion,
    revokeCalendarConnectionsForAccountDeletion:
      billingMocks.revokeCalendarConnectionsForAccountDeletion
  };
});

vi.mock("@/lib/github-work-source-service", async (importOriginal) => {
  const original = await importOriginal<typeof GithubWorkSourceServiceModule>();
  return {
    ...original,
    revokeGithubConnectionsForAccountDeletion:
      billingMocks.revokeGithubConnectionsForAccountDeletion
  };
});

vi.mock("@/lib/gmail-integration-service", async (importOriginal) => {
  const original = await importOriginal<typeof GmailIntegrationServiceModule>();
  return {
    ...original,
    revokeGmailConnectionsForAccountDeletion: billingMocks.revokeGmailConnectionsForAccountDeletion
  };
});

vi.mock("@/lib/linear-integration-service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/linear-integration-service")>();
  return {
    ...original,
    revokeLinearConnectionsForAccountDeletion:
      billingMocks.revokeLinearConnectionsForAccountDeletion
  };
});

vi.mock("@/lib/slack-integration-service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/slack-integration-service")>();
  return {
    ...original,
    revokeSlackBindingsForAccountDeletion: billingMocks.revokeSlackBindingsForAccountDeletion
  };
});

vi.mock("@/lib/planner-server", async (importOriginal) => {
  const original = await importOriginal<typeof PlannerServerModule>();
  return {
    ...original,
    getReadablePlannerContext: billingMocks.getReadablePlannerContext
  };
});

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const original = await importOriginal<typeof RateLimitModule>();
  return {
    ...original,
    enforceRateLimit: billingMocks.enforceRateLimit
  };
});

vi.mock("@/lib/task-attachment-storage", async (importOriginal) => {
  const original = await importOriginal<typeof TaskAttachmentStorageModule>();
  return {
    ...original,
    finalizeTaskAttachmentAccountDeletion: billingMocks.finalizeTaskAttachmentAccountDeletion,
    prepareTaskAttachmentAccountDeletion: billingMocks.prepareTaskAttachmentAccountDeletion
  };
});

import { DELETE as deleteAccount } from "../account/route";
import { GET as reconcileSubscriptions } from "../cron/reconcile-subscriptions/route";
import { POST as createCheckout } from "./checkout/route";
import { POST as openPortal } from "./portal/route";
import { POST as receiveWebhook } from "./webhook/route";

const previousEnvironment = {
  appUrl: process.env.NEXT_PUBLIC_APP_URL,
  authMode: process.env.UREDAN_AUTH_MODE,
  billingMode: process.env.UREDAN_BILLING_MODE,
  cronSecret: process.env.CRON_SECRET,
  mcpAuthMode: process.env.UREDAN_MCP_AUTH_MODE,
  mcpEnabled: process.env.UREDAN_MCP_ENABLED,
  rateLimitSecret: process.env.RATE_LIMIT_SECRET,
  vercelEnvironment: process.env.VERCEL_ENV
};

const sessionScopeSecret = "account-deletion-scope-secret-at-least-32-characters";

function accountDeletionRequest(ownerId = "user-1", sessionId = "session-1"): Request {
  return new Request("https://app.uredan.example/api/account", {
    method: "DELETE",
    headers: {
      "content-type": "application/json",
      origin: "https://app.uredan.example"
    },
    body: JSON.stringify({
      scopeToken: createPlannerSyncScopeToken(ownerId, sessionId, sessionScopeSecret)
    })
  });
}

describe("disabled billing routes", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_APP_URL = "https://app.uredan.example";
    process.env.UREDAN_AUTH_MODE = "live";
    process.env.UREDAN_BILLING_MODE = "disabled";
    process.env.UREDAN_MCP_AUTH_MODE = "disabled";
    process.env.UREDAN_MCP_ENABLED = "false";
    process.env.CRON_SECRET = "test-cron-secret";
    process.env.RATE_LIMIT_SECRET = sessionScopeSecret;
    process.env.VERCEL_ENV = "production";
    billingMocks.enforceRateLimit.mockResolvedValue(undefined);
    billingMocks.beginCalendarConnectionsForAccountDeletion.mockResolvedValue({
      claimToken: "11111111-1111-4111-8111-111111111111",
      claimExpiresAt: new Date("2026-08-09T12:05:00.000Z"),
      startedAt: new Date("2026-08-09T12:00:00.000Z")
    });
    billingMocks.clearCalendarConnectionsForAccountDeletion.mockResolvedValue(true);
    billingMocks.prepareTaskAttachmentAccountDeletion.mockResolvedValue(undefined);
    billingMocks.finalizeTaskAttachmentAccountDeletion.mockResolvedValue(undefined);
    billingMocks.revokeCalendarConnectionsForAccountDeletion.mockResolvedValue({
      remoteUnconfirmed: 0
    });
    billingMocks.revokeGmailConnectionsForAccountDeletion.mockResolvedValue({
      remoteUnconfirmed: 0
    });
    billingMocks.revokeGithubConnectionsForAccountDeletion.mockResolvedValue({
      remoteUnconfirmed: 0
    });
    billingMocks.revokeLinearConnectionsForAccountDeletion.mockResolvedValue({
      remoteUnconfirmed: 0
    });
    billingMocks.getAuthSession.mockResolvedValue({
      user: {
        id: "user-1",
        email: "planner@example.com",
        name: "Planner"
      },
      session: { id: "session-1", expiresAt: null }
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("returns unavailable from Checkout without calling Stripe", async () => {
    const response = await createCheckout(
      new Request("https://app.uredan.example/api/billing/checkout", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://app.uredan.example"
        },
        body: JSON.stringify({ plan: "weekly_eur" })
      })
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: "Billing is not available yet. Please try again later."
    });
    expect(billingMocks.createCheckoutSession).not.toHaveBeenCalled();
  });

  it("returns unavailable from the portal without calling Stripe", async () => {
    const response = await openPortal(
      new Request("https://app.uredan.example/api/billing/portal", {
        method: "POST",
        headers: { origin: "https://app.uredan.example" }
      })
    );

    expect(response.status).toBe(503);
    expect(billingMocks.createPortalSession).not.toHaveBeenCalled();
  });

  it("rejects webhooks before constructing a Stripe event", async () => {
    const response = await receiveWebhook(
      new Request("https://app.uredan.example/api/billing/webhook", {
        method: "POST",
        body: "{}"
      })
    );

    expect(response.status).toBe(503);
    expect(billingMocks.constructStripeEvent).not.toHaveBeenCalled();
  });

  it("makes reconciliation an explicit no-op without retrieving subscriptions", async () => {
    const response = await reconcileSubscriptions(
      new Request("https://app.uredan.example/api/cron/reconcile-subscriptions", {
        headers: { authorization: "Bearer test-cron-secret" }
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      reconciled: 0,
      mode: "disabled"
    });
    expect(billingMocks.retrieveSubscription).not.toHaveBeenCalled();
  });

  it("stops account deletion instead of skipping an existing subscription cancellation", async () => {
    billingMocks.getReadablePlannerContext.mockResolvedValue({
      session: { user: { id: "user-1" } },
      subscription: { stripeSubscriptionId: "sub_existing" }
    });

    const response = await deleteAccount(accountDeletionRequest());

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error:
        "Account deletion is temporarily unavailable because the subscription cannot be canceled while billing is offline."
    });
    expect(billingMocks.cancelSubscriptionImmediately).not.toHaveBeenCalled();
    expect(billingMocks.deleteCurrentAuthUser).not.toHaveBeenCalled();
  });

  it("still deletes an account that has no renewable subscription", async () => {
    billingMocks.getReadablePlannerContext.mockResolvedValue({
      session: { user: { id: "user-1" } },
      subscription: null
    });

    const response = await deleteAccount(accountDeletionRequest());

    expect(response.status).toBe(204);
    expect(billingMocks.cancelSubscriptionImmediately).not.toHaveBeenCalled();
    expect(billingMocks.deleteCurrentAuthUser).toHaveBeenCalledOnce();
  });

  it("rejects an account deletion rendered for a different login session", async () => {
    billingMocks.getAuthSession.mockResolvedValue({
      user: {
        id: "user-2",
        email: "second-planner@example.com",
        name: "Second planner"
      },
      session: { id: "session-2", expiresAt: null }
    });

    const response = await deleteAccount(accountDeletionRequest("user-1", "session-1"));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: "The signed-in account changed. Reload before deleting it."
    });
    expect(billingMocks.enforceRateLimit).not.toHaveBeenCalled();
    expect(billingMocks.getReadablePlannerContext).not.toHaveBeenCalled();
    expect(billingMocks.cancelSubscriptionImmediately).not.toHaveBeenCalled();
    expect(billingMocks.deleteCurrentAuthUser).not.toHaveBeenCalled();
  });
});

afterEach(() => {
  setEnvironment("NEXT_PUBLIC_APP_URL", previousEnvironment.appUrl);
  setEnvironment("UREDAN_AUTH_MODE", previousEnvironment.authMode);
  setEnvironment("UREDAN_BILLING_MODE", previousEnvironment.billingMode);
  setEnvironment("UREDAN_MCP_AUTH_MODE", previousEnvironment.mcpAuthMode);
  setEnvironment("UREDAN_MCP_ENABLED", previousEnvironment.mcpEnabled);
  setEnvironment("CRON_SECRET", previousEnvironment.cronSecret);
  setEnvironment("RATE_LIMIT_SECRET", previousEnvironment.rateLimitSecret);
  setEnvironment("VERCEL_ENV", previousEnvironment.vercelEnvironment);
});

function setEnvironment(key: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}
