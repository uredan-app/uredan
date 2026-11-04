import { expect, test } from "@playwright/test";

import { APP_URL, runsQualityReferenceChecks } from "./helpers";

const SKIP_REASON = "Runs once per browser engine across mobile and desktop references.";

test("serves liveness without any dependency and echoes the request ID", async ({
  request
}, testInfo) => {
  test.skip(!runsQualityReferenceChecks(testInfo), SKIP_REASON);

  const response = await request.get(`${APP_URL}/api/health/live`, {
    headers: { "x-request-id": "e2e-liveness-1" }
  });

  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toBe("no-store");
  expect(response.headers()["x-request-id"]).toBe("e2e-liveness-1");
  expect(await response.json()).toEqual({ status: "ok" });
});

test("reports bounded readiness without disclosing dependency detail", async ({
  request
}, testInfo) => {
  test.skip(!runsQualityReferenceChecks(testInfo), SKIP_REASON);

  const response = await request.get(`${APP_URL}/api/health/ready`);
  const body = await response.json();

  // The e2e stack runs with mock auth and no reachable database, so an
  // unavailable readiness answer is expected. Its bounded shape is the subject.
  expect([200, 503]).toContain(response.status());
  expect(response.headers()["cache-control"]).toBe("no-store");
  expect(Object.keys(body).sort()).toEqual(["checks", "status"]);
  expect(Object.keys(body.checks).sort()).toEqual(["auth", "database"]);
  expect(["ok", "skipped", "timeout", "unavailable"]).toContain(body.checks.database);
  expect(["ok", "skipped", "timeout", "unavailable"]).toContain(body.checks.auth);

  const serialized = JSON.stringify(body);
  for (const disclosure of ["postgres", "localhost", "neon", "Bearer", "@"]) {
    expect(serialized).not.toContain(disclosure);
  }
});

test("rejects an unauthenticated scheduled run without leaking its schedule", async ({
  request
}, testInfo) => {
  test.skip(!runsQualityReferenceChecks(testInfo), SKIP_REASON);

  for (const route of [
    "/api/cron/purge-import-previews",
    "/api/cron/purge-external-draft-commands",
    "/api/cron/purge-gmail-oauth-transactions",
    "/api/cron/purge-slack-oauth-transactions"
  ]) {
    const response = await request.get(`${APP_URL}${route}`);

    expect(response.status()).toBe(401);
    expect(response.headers()["cache-control"]).toBe("no-store");
    expect(response.headers()["x-request-id"]).toMatch(/.+/);
    expect(await response.json()).toEqual({ error: "Unauthorized." });
  }
});
