import { describe, expect, it } from "vitest";

import { isExpectedReminderDeliveryIndex } from "../scripts/prepare-reminder-delivery-index.mjs";

const expected = {
  index_schema: "public",
  table_schema: "public",
  table_name: "task_reminders",
  access_method: "btree",
  is_unique: false,
  is_valid: true,
  is_ready: true,
  predicate: null,
  columns: ["status", "resolved_at", "id"]
};

describe("reminder delivery index preparation", () => {
  it("accepts only the reviewed ADR 0025 index shape", () => {
    expect(isExpectedReminderDeliveryIndex(expected)).toBe(true);

    for (const changed of [
      { ...expected, table_name: "tasks" },
      { ...expected, access_method: "hash" },
      { ...expected, is_unique: true },
      { ...expected, predicate: "status = 'scheduled'" },
      { ...expected, columns: ["owner_id", ...expected.columns] }
    ]) {
      expect(isExpectedReminderDeliveryIndex(changed)).toBe(false);
    }
  });
});
