import { afterEach, describe, expect, it, vi } from "vitest";

import { installDbForTests, type Database } from "../src/client";
import { createPostgresTestHarness } from "../src/testing";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("PostgreSQL test harness safety", () => {
  it("keeps database injection unavailable outside local tests", () => {
    vi.stubEnv("NODE_ENV", "production");

    expect(() => installDbForTests({} as Database)).toThrow(
      "installDbForTests can only be called in a local test process."
    );
  });

  it("keeps database injection unavailable on a deployed Vercel environment", () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("VERCEL_ENV", "preview");

    expect(() => installDbForTests({} as Database)).toThrow(
      "installDbForTests can only be called in a local test process."
    );
  });

  it("requires an explicit integration guard before opening a pool", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("DATABASE_URL", "postgresql://postgres:postgres@localhost:5432/uredan_test");
    vi.stubEnv("UREDAN_RUN_DB_INTEGRATION", "0");

    await expect(createPostgresTestHarness()).rejects.toThrow(
      "Set UREDAN_RUN_DB_INTEGRATION=1 to enable PostgreSQL integration tests."
    );
  });

  it("rejects a non-test database name before opening a pool", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("DATABASE_URL", "postgresql://postgres:postgres@localhost:5432/uredan_production");
    vi.stubEnv("UREDAN_RUN_DB_INTEGRATION", "1");

    await expect(createPostgresTestHarness()).rejects.toThrow(
      "The integration database name must be explicitly test-scoped."
    );
  });

  it.each(["host=production.example", "database=uredan_production", "service=production"])(
    "rejects a connection routing override (%s) before opening a pool",
    async (query) => {
      vi.stubEnv("NODE_ENV", "test");
      vi.stubEnv(
        "DATABASE_URL",
        `postgresql://postgres:postgres@localhost:5432/uredan_test?${query}`
      );
      vi.stubEnv("UREDAN_RUN_DB_INTEGRATION", "1");

      await expect(createPostgresTestHarness()).rejects.toThrow(
        "may not override connection routing"
      );
    }
  );
});
