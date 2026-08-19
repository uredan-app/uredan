import { describe, expect, it, vi } from "vitest";

import {
  createAdvancedTaskPersistencePort,
  type AdvancedRepositories
} from "./advanced-task-persistence";

const ownerId = "11111111-1111-4111-8111-111111111111";
const listId = "22222222-2222-4222-8222-222222222222";
const pngBase64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=";

function harness() {
  const icon = {
    ownerId,
    listId,
    contentType: "image/png",
    contentBase64: pngBase64,
    byteSize: Buffer.from(pngBase64, "base64").byteLength,
    updatedAt: new Date("2026-08-19T12:00:00.000Z")
  };
  const setCustomIcon = vi.fn().mockResolvedValue({ listVersion: 3, icon });
  const repositories = {
    lists: {
      getById: vi.fn().mockResolvedValue({ id: listId, version: 2 }),
      getCustomIcon: vi.fn().mockResolvedValue(icon),
      setCustomIcon
    }
  } as unknown as AdvancedRepositories;
  return {
    port: createAdvancedTaskPersistencePort({ repositories }),
    icon,
    setCustomIcon
  };
}

describe("custom List icon persistence", () => {
  it("returns owner-scoped bytes with the current List version", async () => {
    const { port, icon } = harness();
    await expect(port.getCustomListIcon(ownerId, { listId })).resolves.toEqual({
      listId,
      listVersion: 2,
      icon: {
        contentType: "image/png",
        contentBase64: pngBase64,
        byteSize: icon.byteSize,
        updatedAt: "2026-08-19T12:00:00.000Z"
      }
    });
  });

  it("validates the real static image before storing it", async () => {
    const { port, icon, setCustomIcon } = harness();
    const input = {
      idempotencyKey: "set-custom-list-icon-0001",
      listId,
      expectedVersion: 2,
      icon: {
        contentType: "image/png" as const,
        contentBase64: pngBase64,
        byteSize: icon.byteSize
      }
    };

    await expect(port.setCustomListIcon(ownerId, input)).resolves.toMatchObject({
      listId,
      listVersion: 3,
      icon: { contentType: "image/png", byteSize: icon.byteSize }
    });
    expect(setCustomIcon).toHaveBeenCalledWith(ownerId, listId, input.icon, 2);
  });

  it("rejects mismatched or non-image bytes before the repository write", async () => {
    const { port, setCustomIcon } = harness();
    await expect(
      port.setCustomListIcon(ownerId, {
        idempotencyKey: "set-custom-list-icon-0002",
        listId,
        expectedVersion: 2,
        icon: {
          contentType: "image/png",
          contentBase64: Buffer.from("not an image").toString("base64"),
          byteSize: 12
        }
      })
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(setCustomIcon).not.toHaveBeenCalled();
  });
});
