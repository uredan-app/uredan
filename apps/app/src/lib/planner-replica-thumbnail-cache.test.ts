import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { describe, expect, it } from "vitest";

import { createPlannerReplica } from "./planner-replica";
import { ReplicaDatabase, TASK_ATTACHMENT_THUMBNAIL_CACHE_LIMIT } from "./planner-replica/storage";

const thumbnailDataUrl = "data:image/webp;base64,UklGRg==";

describe("planner replica task attachment thumbnails", () => {
  it("persists a bounded base64 thumbnail across reopen and isolates owners", async () => {
    const indexedDB = new IDBFactory();
    const databaseName = `thumbnail-cache-${crypto.randomUUID()}`;
    const first = createPlannerReplica({
      ownerId: "owner-one",
      mode: "mock",
      databaseName,
      indexedDB,
      IDBKeyRange
    });
    await first.initialize();
    await first.cacheTaskAttachmentThumbnail("attachment-one", thumbnailDataUrl);
    first.close();

    const reopened = createPlannerReplica({
      ownerId: "owner-one",
      mode: "mock",
      databaseName,
      indexedDB,
      IDBKeyRange,
      online: () => false
    });
    await reopened.initialize();
    await expect(reopened.loadTaskAttachmentThumbnail("attachment-one")).resolves.toBe(
      thumbnailDataUrl
    );

    const otherOwner = createPlannerReplica({
      ownerId: "owner-two",
      mode: "mock",
      databaseName,
      indexedDB,
      IDBKeyRange,
      online: () => false
    });
    await otherOwner.initialize();
    await expect(otherOwner.loadTaskAttachmentThumbnail("attachment-one")).resolves.toBeNull();
    otherOwner.close();

    await reopened.purge();
    reopened.close();
    const database = new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange);
    await database.open();
    await expect(
      database.attachmentThumbnails.where("ownerId").equals("owner-one").count()
    ).resolves.toBe(0);
    database.close();
    await indexedDB.deleteDatabase(databaseName);
  });

  it("rejects unbounded or non-raster data and evicts the oldest owner record", async () => {
    const indexedDB = new IDBFactory();
    const databaseName = `thumbnail-cache-limit-${crypto.randomUUID()}`;
    const replica = createPlannerReplica({
      ownerId: "owner-one",
      mode: "mock",
      databaseName,
      indexedDB,
      IDBKeyRange,
      now: () => new Date("2026-08-25T12:00:00.000Z")
    });
    await replica.initialize();
    await expect(
      replica.cacheTaskAttachmentThumbnail("invalid", "data:image/svg+xml;base64,PHN2Zy8+")
    ).rejects.toThrow("invalid");

    const database = new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange);
    await database.open();
    await database.attachmentThumbnails.bulkPut(
      Array.from({ length: TASK_ATTACHMENT_THUMBNAIL_CACHE_LIMIT }, (_, index) => ({
        ownerId: "owner-one",
        attachmentId: `attachment-${String(index).padStart(3, "0")}`,
        dataUrl: thumbnailDataUrl,
        cachedAt: new Date(Date.UTC(2026, 7, 24, 0, 0, index)).toISOString()
      }))
    );
    await replica.cacheTaskAttachmentThumbnail("attachment-new", thumbnailDataUrl);

    await expect(
      database.attachmentThumbnails.where("ownerId").equals("owner-one").count()
    ).resolves.toBe(TASK_ATTACHMENT_THUMBNAIL_CACHE_LIMIT);
    await expect(
      database.attachmentThumbnails.get(["owner-one", "attachment-000"])
    ).resolves.toBeUndefined();
    await expect(
      database.attachmentThumbnails.get(["owner-one", "attachment-new"])
    ).resolves.toEqual(expect.objectContaining({ dataUrl: thumbnailDataUrl }));

    database.close();
    replica.close();
    await indexedDB.deleteDatabase(databaseName);
  });
});
