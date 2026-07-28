import { afterEach, describe, expect, it, vi } from "vitest";

import { checkDatabaseHealth, installDbForTests, type Database } from "../src/client";
import migrationLedger from "../src/migration-ledger.json";

let restoreDatabase: (() => void) | undefined;

afterEach(() => {
  restoreDatabase?.();
  restoreDatabase = undefined;
});

describe("database health", () => {
  it("accepts the checked-in ledger as an exact prefix of later additive migrations", async () => {
    const execute = vi.fn().mockResolvedValue({
      rows: [
        ...migrationLedger.entries.map((entry) => ({
          createdAt: String(entry.createdAt),
          hash: entry.hash
        })),
        {
          createdAt: "1785340800000",
          hash: "future-additive-migration"
        }
      ]
    });
    restoreDatabase = installDbForTests({ execute } as unknown as Database);

    await expect(checkDatabaseHealth()).resolves.toBeUndefined();
  });

  it("rejects an incomplete or divergent migration ledger", async () => {
    const execute = vi.fn().mockResolvedValue({
      rows: [
        {
          createdAt: String(migrationLedger.entries[0].createdAt),
          hash: "different"
        }
      ]
    });
    restoreDatabase = installDbForTests({ execute } as unknown as Database);

    await expect(checkDatabaseHealth()).rejects.toThrow(
      "Database migration ledger does not match this application."
    );
  });
});
