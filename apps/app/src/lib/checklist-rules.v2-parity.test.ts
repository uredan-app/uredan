/**
 * The client rules against the server's pure v2 domain function
 * `taskAdvancedChecklists.applyChecklistCommand`, which `checklists.apply_v2` applies to the rows.
 * Item-ID anchors read from v2's index give v2's order for every checklist, legacy rows included.
 * These began as the review repros of PR 794, where task-ID anchors diverged next to legacy rows,
 * replays duplicated rows, restore kept the old version, and titles were not trimmed.
 */
import { randomUUID } from "node:crypto";

import { taskAdvancedChecklists } from "@uredan/application";
import { describe, expect, it } from "vitest";

import {
  addChecklistItems,
  checklistAddViolation,
  checklistAnchorAt,
  removeChecklistItem,
  reorderChecklistItem,
  restoreChecklistItem,
  type ChecklistRuleItem
} from "./checklist-rules";

const key = () => `parity-${randomUUID()}`;

function linked(label: string): ChecklistRuleItem {
  const id = randomUUID();
  return { id, taskId: id, title: label, completed: false, version: 1 };
}
function legacy(label: string): ChecklistRuleItem {
  return { id: randomUUID(), taskId: null, title: label, completed: false, version: 1 };
}
const titles = (rows: readonly { title: string }[]) => rows.map(({ title }) => title);
const strip = (rows: readonly ChecklistRuleItem[]) =>
  rows.map(({ id, title, completed, version }) => ({ id, title, completed, version }));
const rowsOf = (rows: readonly ChecklistRuleItem[]) =>
  rows.map(({ id, title, completed, version }) => ({ id, title, completed, version }));

function serverOk(items: readonly ChecklistRuleItem[], command: Record<string, unknown>) {
  const result = taskAdvancedChecklists.applyChecklistCommand(strip(items), {
    idempotencyKey: key(),
    ...command
  });
  if (!result.ok) throw new Error(`server refused: ${result.error.message}`);
  return result.value;
}

/** v2's delete and then restore of `moving`, as the item rows. */
function serverRemoveAndRestore(items: readonly ChecklistRuleItem[], moving: ChecklistRuleItem) {
  const deleted = serverOk(items, { kind: "delete", itemId: moving.id, expectedVersion: 1 });
  return serverOk(
    deleted.items.map((row) => ({ ...row, taskId: null })),
    { kind: "restore", expectedItemCount: deleted.items.length, undo: deleted.undo }
  ).items;
}

describe("item-ID anchors keep v2's position next to legacy rows", () => {
  it("adds at the top of [legacy, a]", () => {
    const items = [legacy("L1"), linked("a")];
    const added = { itemId: randomUUID(), taskId: randomUUID(), title: "new" };
    const server = serverOk(items, {
      kind: "add_many",
      expectedItemCount: items.length,
      items: [{ id: added.itemId, title: "new" }],
      atIndex: 0
    });
    const client = addChecklistItems(items, [added], checklistAnchorAt(items, 0));
    expect(titles(client)).toEqual(["new", "L1", "a"]);
    expect(rowsOf(client)).toEqual(server.items);
  });

  it("removes and restores a in [a, legacy]", () => {
    const a = linked("a");
    const items = [a, legacy("L1")];
    const removal = removeChecklistItem(items, a.taskId!)!;
    const client = restoreChecklistItem(removal.items, removal.removed, removal.anchor);
    expect(titles(client)).toEqual(["a", "L1"]);
    expect(rowsOf(client)).toEqual(serverRemoveAndRestore(items, a));
  });

  it("reorders b to the top of [legacy, a, b]", () => {
    const b = linked("b");
    const items = [legacy("L1"), linked("a"), b];
    const server = serverOk(items, {
      kind: "reorder",
      itemId: b.id,
      expectedVersion: 1,
      targetIndex: 0
    });
    const rest = items.filter(({ id }) => id !== b.id);
    const client = reorderChecklistItem(items, b.taskId!, checklistAnchorAt(rest, 0))!;
    expect(titles(client)).toEqual(["b", "L1", "a"]);
    expect(rowsOf(client)).toEqual(server.items);
  });

  it("agrees with v2 on 3,000 random linked and mixed checklists", () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    const tally = { linkedRuns: 0, linkedDiverged: 0, mixedRuns: 0, mixedDiverged: 0 };
    for (let run = 0; run < 3000; run += 1) {
      const mixed = run % 2 === 1;
      const size = 1 + Math.floor(random() * 8);
      const items = Array.from({ length: size }, (_, index) =>
        mixed && random() < 0.4 ? legacy(`L${index}`) : linked(`t${index}`)
      );
      const op = Math.floor(random() * 3);
      let server: unknown;
      let client: unknown;
      if (op === 0) {
        const at = Math.floor(random() * (size + 1));
        const added = { itemId: randomUUID(), taskId: randomUUID(), title: "new" };
        server = serverOk(items, {
          kind: "add_many",
          expectedItemCount: size,
          items: [{ id: added.itemId, title: "new" }],
          atIndex: at
        }).items;
        client = rowsOf(addChecklistItems(items, [added], checklistAnchorAt(items, at)));
      } else {
        const candidates = items.filter(({ taskId }) => taskId !== null);
        if (candidates.length === 0) continue;
        const moving = candidates[Math.floor(random() * candidates.length)]!;
        if (op === 1) {
          const target = Math.floor(random() * size);
          server = serverOk(items, {
            kind: "reorder",
            itemId: moving.id,
            expectedVersion: 1,
            targetIndex: target
          }).items;
          const rest = items.filter(({ id }) => id !== moving.id);
          client = rowsOf(
            reorderChecklistItem(items, moving.taskId!, checklistAnchorAt(rest, target))!
          );
        } else {
          server = serverRemoveAndRestore(items, moving);
          const removal = removeChecklistItem(items, moving.taskId!)!;
          client = rowsOf(restoreChecklistItem(removal.items, removal.removed, removal.anchor));
        }
      }
      const diverged = JSON.stringify(server) !== JSON.stringify(client);
      if (mixed) {
        tally.mixedRuns += 1;
        if (diverged) tally.mixedDiverged += 1;
      } else {
        tally.linkedRuns += 1;
        if (diverged) tally.linkedDiverged += 1;
      }
    }
    expect(tally.linkedRuns + tally.mixedRuns).toBeGreaterThan(2500);
    expect(tally.mixedRuns).toBeGreaterThan(1000);
    expect(tally).toMatchObject({ linkedDiverged: 0, mixedDiverged: 0 });
  });
});

describe("add and restore are idempotent under outbox replay", () => {
  it("re-applying an add over state that already holds it changes nothing", () => {
    const items = [linked("a")];
    const added = { itemId: randomUUID(), taskId: randomUUID(), title: "new" };
    const anchor = { afterItemId: null, beforeItemId: null };
    const once = addChecklistItems(items, [added], anchor);
    const twice = addChecklistItems(once, [added], anchor);
    expect(twice).toEqual(once);
    expect(twice.filter(({ id }) => id === added.itemId)).toHaveLength(1);
    // v2 refuses the repeat outright; v3 treats it as already applied.
    const server = taskAdvancedChecklists.applyChecklistCommand(strip(once), {
      kind: "add_many",
      idempotencyKey: key(),
      expectedItemCount: once.length,
      items: [{ id: added.itemId, title: "new" }]
    });
    expect(server.ok).toBe(false);
  });

  it("re-applying a restore changes nothing, and the restore advances the version as v2 does", () => {
    const a = linked("a");
    const items = [a, linked("b")];
    const removal = removeChecklistItem(items, a.taskId!)!;
    const once = restoreChecklistItem(removal.items, removal.removed, removal.anchor);
    const twice = restoreChecklistItem(once, removal.removed, removal.anchor);
    expect(twice).toEqual(once);
    expect(twice.filter(({ id }) => id === a.id)).toHaveLength(1);
    const server = serverRemoveAndRestore(items, a);
    expect(once.find(({ id }) => id === a.id)!.version).toBe(2);
    expect(server.find(({ id }) => id === a.id)!.version).toBe(2);
    expect(rowsOf(once)).toEqual(server);
  });
});

describe("titles are normalized as the server stores them", () => {
  it("trims whitespace", () => {
    const added = { itemId: randomUUID(), taskId: randomUUID(), title: "  padded  " };
    const client = addChecklistItems([], [added], { afterItemId: null, beforeItemId: null });
    const server = serverOk([], {
      kind: "add_many",
      expectedItemCount: 0,
      items: [{ id: added.itemId, title: added.title }]
    });
    expect(client[0]!.title).toBe("padded");
    expect(client[0]!.title).toBe(server.items[0]!.title);
  });

  it("refuses a title that is empty after trimming, as the server does", () => {
    for (const title of ["", "   ", " \n\t "]) {
      const added = { itemId: randomUUID(), taskId: randomUUID(), title };
      // v2's input schema refuses it (`trim().min(1)`) before applying the command.
      expect(() =>
        taskAdvancedChecklists.applyChecklistCommand([], {
          idempotencyKey: key(),
          kind: "add_many",
          expectedItemCount: 0,
          items: [{ id: added.itemId, title }]
        })
      ).toThrow(/too_small/);
      expect(checklistAddViolation({ parentTaskId: null, recurring: false }, [], [added])).toBe(
        "empty-title"
      );
    }
  });
});
