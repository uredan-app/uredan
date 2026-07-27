import type { Database } from "../src/client";
import type { Profile } from "../src/schema";
import { createProfileRepository } from "../src/repositories/profiles";
import { describe, expect, it, vi } from "vitest";

const existingProfile: Profile = {
  userId: "5e2a64a5-1753-4743-a879-8c08635347bd",
  timezone: "Europe/Zagreb",
  locale: "en",
  trialStartedAt: new Date("2026-07-27T08:00:00.000Z"),
  trialEndsAt: new Date("2026-07-30T08:00:00.000Z"),
  rolloverCheckpoint: "2026-07-27",
  createdAt: new Date("2026-07-27T08:00:00.000Z"),
  updatedAt: new Date("2026-07-27T08:00:00.000Z")
};

describe("profile preferences", () => {
  it("uses the requested timezone for an insert without overwriting an existing preference", async () => {
    let conflictSet: Record<string, unknown> | undefined;
    const onConflictDoUpdate = vi.fn((conflict: { set: Record<string, unknown> }) => {
      conflictSet = conflict.set;
      return Promise.resolve();
    });
    const values = vi.fn(() => ({ onConflictDoUpdate }));
    const database = {
      insert: vi.fn(() => ({ values })),
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn().mockResolvedValue([existingProfile])
          }))
        }))
      }))
    } as unknown as Database;

    await createProfileRepository(database).ensureWithTrial({
      userId: existingProfile.userId,
      timezone: "America/New_York",
      now: new Date("2026-07-28T08:00:00.000Z")
    });

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        timezone: "America/New_York"
      })
    );
    expect(conflictSet).toBeDefined();
    expect(conflictSet).not.toHaveProperty("timezone");
  });

  it("falls back to UTC when an untrusted bootstrap timezone is invalid", async () => {
    const values = vi.fn(() => ({
      onConflictDoUpdate: vi.fn().mockResolvedValue(undefined)
    }));
    const database = {
      insert: vi.fn(() => ({ values })),
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn().mockResolvedValue([{ ...existingProfile, timezone: "UTC" }])
          }))
        }))
      }))
    } as unknown as Database;

    await createProfileRepository(database).ensureWithTrial({
      userId: existingProfile.userId,
      timezone: "GMT"
    });

    expect(values).toHaveBeenCalledWith(expect.objectContaining({ timezone: "UTC" }));
  });

  it("updates a canonical timezone without changing the rollover checkpoint", async () => {
    const returning = vi
      .fn()
      .mockResolvedValue([{ ...existingProfile, timezone: "America/New_York" }]);
    const where = vi.fn(() => ({ returning }));
    let profileUpdate: Record<string, unknown> | undefined;
    const set = vi.fn((update: Record<string, unknown>) => {
      profileUpdate = update;
      return { where };
    });
    const database = {
      update: vi.fn(() => ({ set }))
    } as unknown as Database;

    const profile = await createProfileRepository(database).updatePreferences(
      existingProfile.userId,
      { timezone: "US/Eastern" }
    );

    expect(profileUpdate).toBeDefined();
    expect(profileUpdate?.timezone).toBe("America/New_York");
    expect(profileUpdate).not.toHaveProperty("rolloverCheckpoint");
    expect(profile.rolloverCheckpoint).toBe("2026-07-27");
  });
});
