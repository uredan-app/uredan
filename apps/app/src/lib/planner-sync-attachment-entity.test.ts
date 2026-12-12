import { describe, expect, it } from "vitest";

import {
  parseSyncEntityKindsHeader,
  SYNC_ENTITY_KINDS,
  syncEntityChangeSchema,
  syncEntitySnapshotPageSchema
} from "./planner-sync-protocol";
import { syncEntityChangeSchemaFor } from "./planner-sync-protocol/entity-sync";
import { enabledSyncEntityKinds, servedSyncEntityKinds } from "./planner-sync-server/entity-reads";

/**
 * The `attachment` entity kind (ADR 0056) on the wire: its strict payload, the deployment
 * switch that keeps it off by default, and the environment contract that accepts its token.
 */

const attachmentId = "a0000000-0000-4000-8000-00000000000a";
const taskId = "10000000-0000-4000-8000-000000000001";
const descriptor = {
  id: attachmentId,
  taskId,
  filename: "brief.pdf",
  contentType: "application/pdf",
  sizeBytes: 2048,
  createdAt: "2026-11-28T10:00:00.000Z"
};
const upsert = {
  kind: "entity-upsert",
  revision: "6",
  entityKind: "attachment",
  entityId: attachmentId,
  entity: descriptor
};

describe("the attachment entity kind", () => {
  it("parses a descriptor change and a snapshot page in a strict parse", () => {
    expect(syncEntityChangeSchema.parse(upsert)).toEqual(upsert);
    expect(
      syncEntityChangeSchema.parse({
        kind: "entity-delete",
        revision: "7",
        entityKind: "attachment",
        entityId: attachmentId
      })
    ).toMatchObject({ kind: "entity-delete", entityKind: "attachment" });
    const page = {
      entityKind: "attachment",
      revision: "5",
      entities: [{ entityId: attachmentId, revision: "4", entity: descriptor }],
      next: null
    };
    expect(syncEntitySnapshotPageSchema.parse(page)).toEqual(page);
  });

  it("refuses a storage pathname or an out-of-bounds size in a strict parse", () => {
    const withPathname = { ...upsert, entity: { ...descriptor, pathname: "task-attachments/x" } };
    expect(syncEntityChangeSchema.safeParse(withPathname).success).toBe(false);
    for (const sizeBytes of [0, 25 * 1024 * 1024 + 1]) {
      const sized = { ...upsert, entity: { ...descriptor, sizeBytes } };
      expect([sizeBytes, syncEntityChangeSchema.safeParse(sized).success]).toEqual([
        sizeBytes,
        false
      ]);
    }
    // A tolerant parse drops a field a newer server adds.
    expect(syncEntityChangeSchemaFor("tolerant").parse(withPathname)).toEqual(upsert);
  });

  it("is listed by the browser and served only while the deployment switches it on", () => {
    expect(SYNC_ENTITY_KINDS).toContain("attachment");
    expect(parseSyncEntityKindsHeader("list, attachment")).toEqual(["list", "attachment"]);
    expect(enabledSyncEntityKinds({})).not.toContain("attachment");
    expect(enabledSyncEntityKinds({ UREDAN_SYNC_ENTITY_KINDS: "attachment" })).toEqual([
      "attachment"
    ]);
    expect(servedSyncEntityKinds(3, ["attachment"], [])).toEqual([]);
    expect(servedSyncEntityKinds(3, ["attachment"], ["attachment"])).toEqual(["attachment"]);
    expect(servedSyncEntityKinds(2, ["attachment"], ["attachment"])).toEqual([]);
  });

  it("lists the same entity kinds as the environment contract", async () => {
    const contractPath = new URL(
      "../../../../scripts/check-environment-contract.mjs",
      import.meta.url
    ).href;
    const contract = (await import(/* @vite-ignore */ contractPath)) as {
      SYNC_ENTITY_KINDS: readonly string[];
    };
    expect([...contract.SYNC_ENTITY_KINDS]).toEqual([...SYNC_ENTITY_KINDS]);
  });
});
