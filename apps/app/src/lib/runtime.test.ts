import { createHmac } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import { TEST_NOW_HEADER } from "./clock";
import {
  getViewerSession,
  isMockAuthMode,
  TEST_SESSION_HEADER,
  TEST_SESSION_SIGNATURE_HEADER
} from "./runtime";

const secret = "uredan-test-session-secret-at-least-32-characters";
const userId = "01980000-0000-7000-8000-000000000001";

function signedSessionHeaders(
  overrides: Partial<{
    userId: string;
    email: string;
    name: string | null;
    sessionId: string;
    expiresAt: string | null;
  }> = {}
): Headers {
  const payload = Buffer.from(
    JSON.stringify({
      userId,
      email: "planner@example.test",
      name: "Test Planner",
      sessionId: "session-1",
      expiresAt: "2026-07-30T13:00:00.000Z",
      ...overrides
    })
  ).toString("base64url");
  const signature = createHmac("sha256", secret).update(payload).digest("hex");

  return new Headers({
    [TEST_SESSION_HEADER]: payload,
    [TEST_SESSION_SIGNATURE_HEADER]: signature,
    [TEST_NOW_HEADER]: "2026-07-30T12:00:00.000Z"
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("validated test sessions", () => {
  it("accepts a signed, unexpired session only in explicit test mode", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("UREDAN_AUTH_MODE", "test");
    vi.stubEnv("UREDAN_TEST_AUTH_SECRET", secret);

    expect(isMockAuthMode()).toBe(false);
    await expect(getViewerSession(signedSessionHeaders())).resolves.toEqual({
      user: {
        id: userId,
        email: "planner@example.test",
        name: "Test Planner",
        image: null,
        emailVerified: true
      },
      session: {
        id: "session-1",
        expiresAt: new Date("2026-07-30T13:00:00.000Z")
      }
    });
  });

  it("rejects tampered, malformed, and expired sessions", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("UREDAN_AUTH_MODE", "test");
    vi.stubEnv("UREDAN_TEST_AUTH_SECRET", secret);

    const tampered = signedSessionHeaders();
    tampered.set(TEST_SESSION_HEADER, `${tampered.get(TEST_SESSION_HEADER)}x`);

    await expect(getViewerSession(tampered)).resolves.toBeNull();
    await expect(
      getViewerSession(signedSessionHeaders({ userId: "not-a-uuid" }))
    ).resolves.toBeNull();
    await expect(
      getViewerSession(
        signedSessionHeaders({
          expiresAt: "2026-07-30T12:00:00.000Z"
        })
      )
    ).resolves.toBeNull();
  });

  it("cannot be activated outside a test process", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("UREDAN_AUTH_MODE", "test");
    vi.stubEnv("UREDAN_TEST_AUTH_SECRET", secret);

    expect(() => isMockAuthMode()).toThrow(
      "UREDAN_AUTH_MODE=test is only allowed in a test process."
    );
    await expect(getViewerSession(signedSessionHeaders())).rejects.toThrow(
      "UREDAN_AUTH_MODE=test is only allowed in a test process."
    );
  });

  it("cannot be activated in a deployed Vercel environment", () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("UREDAN_AUTH_MODE", "test");
    vi.stubEnv("UREDAN_TEST_AUTH_SECRET", secret);

    expect(() => isMockAuthMode()).toThrow(
      "UREDAN_AUTH_MODE=test is only allowed in a test process."
    );
  });
});
