import { createHmac } from "node:crypto";

import { PAST_DUE_GRACE_MS, resetStripeForTests } from "@uredan/billing";
import {
  checkoutSessionCompleted,
  invoiceEvent,
  SENSITIVE_STRIPE_FIXTURE_VALUES,
  signedStripeEvent,
  type StripeFixtureEvent,
  subscriptionEvent,
  TEST_STRIPE_PRICE_IDS,
  TEST_STRIPE_SECRET_KEY,
  TEST_STRIPE_WEBHOOK_SECRET,
  unixSeconds
} from "@uredan/billing/testing";
import { createProfileRepository, TRIAL_DURATION_MS } from "@uredan/db";
import { createPostgresTestHarness, type PostgresTestHarness } from "@uredan/db/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "@/lib/clock";
import { TEST_SESSION_HEADER, TEST_SESSION_SIGNATURE_HEADER } from "@/lib/runtime";

import { POST as createTask } from "../../task-system/tasks/route";
import { POST as receiveWebhook } from "./route";

const integrationEnabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = integrationEnabled ? describe.sequential : describe.skip;

const applicationOrigin = "https://app.uredan.test";
const authSecret = "billing-integration-auth-secret-at-least-32-characters";
const rateLimitSecret = "billing-integration-rate-limit-secret-at-least-32-chars";
const ownerId = "c3000000-0000-4000-8000-000000000001";
const otherOwnerId = "c3000000-0000-4000-8000-000000000002";
const customerId = "cus_route_lifecycle";
const subscriptionId = "sub_route_lifecycle";
const trialStartedAt = new Date("2026-11-03T12:00:00.000Z");
/** Every billing event below happens after the app trial has expired. */
const billingStart = new Date(trialStartedAt.getTime() + TRIAL_DURATION_MS + 8 * 3_600_000);
const hour = 3_600;
const day = 24 * hour;

let harness: PostgresTestHarness;
let mutationSequence = 0;
let consoleOutput: string[] = [];
let deliveredBodies: string[] = [];
let deliveredSignatures: string[] = [];

function at(offsetSeconds: number): Date {
  return new Date(billingStart.getTime() + offsetSeconds * 1000);
}

function reference(offset: number, id: string, owner: string | null = ownerId) {
  return {
    id,
    created: unixSeconds(at(offset)),
    customerId,
    subscriptionId,
    ...(owner ? { ownerId: owner } : {}),
    plan: "weekly_eur" as const
  };
}

function checkout(offset: number, id = `evt_checkout_${offset}`) {
  return checkoutSessionCompleted({ ...reference(offset, id), ownerId, plan: "weekly_eur" });
}

function subscription(
  type: Parameters<typeof subscriptionEvent>[0],
  offset: number,
  status: string,
  options: { cancelAtPeriodEnd?: boolean; id?: string } = {}
) {
  return subscriptionEvent(type, {
    ...reference(offset, options.id ?? `evt_${type}_${status}_${offset}`),
    status,
    cancelAtPeriodEnd: options.cancelAtPeriodEnd,
    priceId: TEST_STRIPE_PRICE_IDS.weekly_eur,
    currentPeriodEnd: unixSeconds(at(offset + 7 * day))
  });
}

function invoice(
  type: Parameters<typeof invoiceEvent>[0],
  offset: number,
  owner: string | null = ownerId
) {
  return invoiceEvent(type, {
    ...reference(offset, `evt_${type}_${offset}`, owner),
    priceId: TEST_STRIPE_PRICE_IDS.weekly_eur,
    periodEnd: unixSeconds(at(offset + 7 * day))
  });
}

async function deliver(
  fixture: StripeFixtureEvent,
  signature?: string
): Promise<{ status: number; body: Record<string, unknown> }> {
  // Stripe signs every delivery attempt afresh, including retries.
  const signed = signedStripeEvent(fixture);
  deliveredBodies.push(signed.body);
  deliveredSignatures.push(signed.signature);
  const response = await receiveWebhook(
    new Request(new URL("/api/billing/webhook", applicationOrigin), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "stripe-signature": signature ?? signed.signature
      },
      body: signed.body
    })
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

function sessionHeaders(owner: string, now: Date, extra: Record<string, string> = {}): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId: owner,
      email: `${owner.slice(0, 8)}@example.test`,
      name: null,
      sessionId: `session-${owner.slice(0, 8)}`,
      expiresAt: "2027-12-01T00:00:00.000Z"
    })
  ).toString("base64url");
  return new Headers({
    "content-type": "application/json",
    origin: applicationOrigin,
    [TEST_NOW_HEADER]: now.toISOString(),
    [TEST_SESSION_HEADER]: payload,
    [TEST_SESSION_SIGNATURE_HEADER]: createHmac("sha256", authSecret).update(payload).digest("hex"),
    ...extra
  });
}

/** Returns the status of a real task write, the server's write-access decision. */
async function writeStatus(
  now: Date,
  options: { owner?: string; path?: string; headers?: Record<string, string> } = {}
): Promise<number> {
  mutationSequence += 1;
  const response = await createTask(
    new Request(new URL(options.path ?? "/api/task-system/tasks", applicationOrigin), {
      method: "POST",
      headers: sessionHeaders(options.owner ?? ownerId, now, options.headers),
      body: JSON.stringify({
        mutationId: `40000000-0000-4000-8000-${mutationSequence.toString(16).padStart(12, "0")}`,
        title: `Entitlement probe ${mutationSequence}`,
        notes: null,
        plannedMinutes: null,
        priority: "none",
        listId: null,
        plannedDate: null,
        backlogWeekStart: null,
        dueDate: null,
        dueTime: null
      })
    })
  );
  return response.status;
}

async function ledger(): Promise<
  Array<{ eventId: string; state: string; lastError: string | null }>
> {
  return harness.queryRows(
    `select event_id as "eventId", state::text as state, last_error as "lastError"
       from billing_events
      order by created_at, event_id`
  );
}

async function storedSubscription(owner = ownerId) {
  const [row] = await harness.queryRows<{
    providerStatus: string;
    stripeSubscriptionId: string | null;
    cancelAtPeriodEnd: boolean;
    pastDueSince: Date | null;
  }>(
    `select provider_status as "providerStatus",
            stripe_subscription_id as "stripeSubscriptionId",
            cancel_at_period_end as "cancelAtPeriodEnd",
            past_due_since as "pastDueSince"
       from subscriptions
      where owner_id = $1`,
    [owner]
  );
  return row ?? null;
}

describePostgres("signed Stripe webhook lifecycle with disposable PostgreSQL", () => {
  beforeAll(async () => {
    vi.stubEnv("UREDAN_AUTH_MODE", "test");
    vi.stubEnv("UREDAN_BILLING_MODE", "live");
    vi.stubEnv("UREDAN_TEST_AUTH_SECRET", authSecret);
    vi.stubEnv("RATE_LIMIT_SECRET", rateLimitSecret);
    vi.stubEnv("STRIPE_SECRET_KEY", TEST_STRIPE_SECRET_KEY);
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", TEST_STRIPE_WEBHOOK_SECRET);
    vi.stubEnv("STRIPE_WEEKLY_PRICE_ID", TEST_STRIPE_PRICE_IDS.weekly_eur);
    vi.stubEnv("STRIPE_ANNUAL_PRICE_ID", TEST_STRIPE_PRICE_IDS.annual_eur);
    resetStripeForTests();
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

  beforeEach(async () => {
    vi.restoreAllMocks();
    await harness.reset();
    await harness.seedAuthUsers([ownerId, otherOwnerId]);
    const profiles = createProfileRepository();
    for (const userId of [ownerId, otherOwnerId]) {
      await profiles.ensureWithTrial({ userId, now: trialStartedAt });
    }
    consoleOutput = [];
    deliveredBodies = [];
    deliveredSignatures = [];
    for (const method of ["debug", "error", "info", "log", "warn"] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        consoleOutput.push(JSON.stringify(args));
      });
    }
  });

  afterEach(async () => {
    // Nothing a webhook carries beyond bounded identifiers may reach a log
    // line, a telemetry record, or the event ledger.
    const stored = await harness.queryRows<{ row: string }>(
      "select row_to_json(event)::text as row from billing_events as event"
    );
    const subscriptions = await harness.queryRows<{ row: string }>(
      "select row_to_json(subscription)::text as row from subscriptions as subscription"
    );
    const artifacts = [...consoleOutput, ...stored.map(({ row }) => row)];
    const forbidden = [
      TEST_STRIPE_WEBHOOK_SECRET,
      TEST_STRIPE_SECRET_KEY,
      customerId,
      subscriptionId,
      ownerId,
      ...Object.values(SENSITIVE_STRIPE_FIXTURE_VALUES),
      ...deliveredSignatures
    ];
    for (const artifact of artifacts) {
      for (const value of forbidden) expect(artifact).not.toContain(value);
      for (const body of deliveredBodies) expect(artifact).not.toContain(body);
    }
    for (const { row } of subscriptions) {
      for (const value of Object.values(SENSITIVE_STRIPE_FIXTURE_VALUES)) {
        expect(row).not.toContain(value);
      }
    }
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    if (harness) {
      try {
        await harness.reset();
      } finally {
        await harness.close();
      }
    }
    resetStripeForTests();
    vi.unstubAllEnvs();
  });

  it("grants and revokes write access only through signed subscription events", async () => {
    expect(await writeStatus(at(1))).toBe(403);

    expect(await deliver(checkout(0))).toEqual({
      status: 200,
      body: { received: true, outcome: "processed" }
    });
    // The Checkout success redirect, its query, and a cookie never grant access.
    expect(
      await writeStatus(at(1), {
        path: "/api/task-system/tasks?checkout=success&plan=annual_eur",
        headers: {
          cookie: "checkout=success",
          referer: `${applicationOrigin}/planner?checkout=success`
        }
      })
    ).toBe(403);
    expect(await storedSubscription()).toMatchObject({ providerStatus: "none" });

    await deliver(subscription("customer.subscription.created", 0, "active"));
    expect(await writeStatus(at(1))).toBe(201);
    expect(await writeStatus(at(1), { owner: otherOwnerId })).toBe(403);

    await deliver(
      subscription("customer.subscription.updated", 60, "active", { cancelAtPeriodEnd: true })
    );
    expect(await storedSubscription()).toMatchObject({ cancelAtPeriodEnd: true });
    expect(await writeStatus(at(61))).toBe(201);

    await deliver(
      subscription("customer.subscription.updated", 120, "active", { cancelAtPeriodEnd: false })
    );
    expect(await storedSubscription()).toMatchObject({ cancelAtPeriodEnd: false });

    const failedAt = hour;
    await deliver(invoice("invoice.payment_failed", failedAt));
    await deliver(subscription("customer.subscription.updated", failedAt, "past_due"));
    await deliver(invoice("invoice.payment_failed", failedAt + 48 * hour));
    expect(await storedSubscription()).toMatchObject({
      providerStatus: "past_due",
      pastDueSince: at(failedAt)
    });
    const graceEnd = at(failedAt).getTime() + PAST_DUE_GRACE_MS;
    expect(await writeStatus(new Date(graceEnd - 1))).toBe(201);
    expect(await writeStatus(new Date(graceEnd))).toBe(403);

    await deliver(invoice("invoice.payment_succeeded", 4 * day));
    expect(await storedSubscription()).toMatchObject({
      providerStatus: "active",
      pastDueSince: null
    });
    expect(await writeStatus(at(4 * day + 1))).toBe(201);

    await deliver(subscription("customer.subscription.updated", 5 * day, "unpaid"));
    expect(await writeStatus(at(5 * day + 1))).toBe(403);

    await deliver(invoice("invoice.payment_succeeded", 6 * day));
    expect(await writeStatus(at(6 * day + 1))).toBe(201);

    await deliver(subscription("customer.subscription.deleted", 7 * day, "canceled"));
    expect(await writeStatus(at(7 * day + 1))).toBe(403);

    await deliver(invoice("invoice.payment_succeeded", 7 * day + 60));
    expect(await storedSubscription()).toMatchObject({ providerStatus: "canceled" });
    expect(await writeStatus(at(7 * day + 61))).toBe(403);
    expect((await ledger()).every((event) => event.state === "processed")).toBe(true);
  });

  it("acknowledges duplicates and replays once and ignores out-of-order events", async () => {
    const created = subscription("customer.subscription.created", 0, "active", {
      id: "evt_replayed"
    });

    expect((await deliver(created)).body).toMatchObject({ outcome: "processed" });
    expect((await deliver(created)).body).toMatchObject({ outcome: "duplicate" });

    await deliver(subscription("customer.subscription.deleted", 120, "canceled"));
    const late = await deliver(subscription("customer.subscription.updated", 60, "active"));

    expect(late).toEqual({ status: 200, body: { received: true, outcome: "processed" } });
    expect(await storedSubscription()).toMatchObject({ providerStatus: "canceled" });
    expect(await writeStatus(at(121))).toBe(403);
    expect((await deliver(created)).body).toMatchObject({ outcome: "duplicate" });
    expect(await storedSubscription()).toMatchObject({ providerStatus: "canceled" });
  });

  it("settles concurrent Checkout and subscription deliveries on the paid state", async () => {
    await Promise.all([
      deliver(checkout(0)),
      deliver(subscription("customer.subscription.created", 0, "active")),
      deliver(invoice("invoice.payment_succeeded", 0))
    ]);

    expect(await storedSubscription()).toMatchObject({ providerStatus: "active" });
    expect(await writeStatus(at(1))).toBe(201);
  });

  it("fails an unknown-customer event for provider retry and processes the retry", async () => {
    const paid = invoice("invoice.payment_succeeded", 60, null);

    const first = await deliver(paid);
    expect(first.status).toBe(500);
    expect(await ledger()).toEqual([
      {
        eventId: paid.id,
        state: "failed",
        lastError: "The provider event does not resolve to a Uredan owner."
      }
    ]);
    expect(await storedSubscription()).toBeNull();
    expect(consoleOutput.join("\n")).toContain("owner_unresolved");

    await deliver(checkout(0));
    expect(await deliver(paid)).toEqual({
      status: 200,
      body: { received: true, outcome: "processed" }
    });
    expect(await storedSubscription()).toMatchObject({ providerStatus: "active" });
    expect(await writeStatus(at(61))).toBe(201);
    expect((await deliver(paid)).body).toMatchObject({ outcome: "duplicate" });
  });

  it("fails an unknown-price paid event closed and keeps it retryable", async () => {
    const unknownPrice = subscriptionEvent("customer.subscription.created", {
      id: "evt_unknown_price",
      created: unixSeconds(at(0)),
      customerId,
      subscriptionId,
      ownerId,
      status: "active",
      priceId: "price_not_in_uredan_catalog",
      currentPeriodEnd: unixSeconds(at(7 * day))
    });

    expect((await deliver(unknownPrice)).status).toBe(500);
    expect((await deliver(unknownPrice)).status).toBe(500);
    expect(await ledger()).toEqual([
      expect.objectContaining({ eventId: "evt_unknown_price", state: "failed" })
    ]);
    expect(await storedSubscription()).toBeNull();
    expect(await writeStatus(at(1))).toBe(403);
    expect(consoleOutput.join("\n")).toContain("plan_unresolved");
  });

  it("rejects an unsigned or forged delivery before touching the ledger", async () => {
    const forged = await deliver(
      subscription("customer.subscription.created", 0, "active"),
      `t=${unixSeconds(new Date())},v1=${"0".repeat(64)}`
    );

    expect(forged).toEqual({ status: 400, body: { error: "Invalid Stripe signature." } });
    expect(consoleOutput.join("\n")).toContain("invalid_signature");

    const unsigned = await receiveWebhook(
      new Request(new URL("/api/billing/webhook", applicationOrigin), {
        method: "POST",
        body: "{}"
      })
    );
    expect(unsigned.status).toBe(400);
    expect(await ledger()).toEqual([]);
    expect(await storedSubscription()).toBeNull();
  });
});
