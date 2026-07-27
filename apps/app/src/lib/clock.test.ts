import { afterEach, describe, expect, it, vi } from "vitest";

import { requestNow, TEST_NOW_HEADER } from "./clock";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("request clock", () => {
  it("uses a validated request instant in a test process", () => {
    vi.stubEnv("NODE_ENV", "test");
    const instant = "2026-07-30T12:34:56.789Z";

    expect(requestNow(new Headers({ [TEST_NOW_HEADER]: instant })).toISOString()).toBe(instant);
  });

  it("rejects a malformed test instant", () => {
    vi.stubEnv("NODE_ENV", "test");

    expect(() => requestNow(new Headers({ [TEST_NOW_HEADER]: "not-a-date" }))).toThrow(
      `${TEST_NOW_HEADER} must contain a valid ISO timestamp.`
    );
  });

  it("ignores the test header outside a test process", () => {
    vi.stubEnv("NODE_ENV", "production");

    expect(
      requestNow(new Headers({ [TEST_NOW_HEADER]: "2000-01-01T00:00:00.000Z" })).getUTCFullYear()
    ).not.toBe(2000);
  });

  it("keeps the override inert in a deployed Vercel environment", () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("VERCEL_ENV", "production");

    expect(
      requestNow(new Headers({ [TEST_NOW_HEADER]: "2000-01-01T00:00:00.000Z" })).getUTCFullYear()
    ).not.toBe(2000);
  });
});
