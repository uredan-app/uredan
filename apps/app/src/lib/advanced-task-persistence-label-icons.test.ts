import { describe, expect, it, vi } from "vitest";

import {
  createAdvancedTaskPersistencePort,
  type AdvancedRepositories
} from "./advanced-task-persistence";

const ownerId = "11111111-1111-4111-8111-111111111111";
const labelId = "33333333-3333-4333-8333-333333333333";
const pngBase64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=";

function harness() {
  const icon = {
    ownerId,
    labelId,
    contentType: "image/png",
    contentBase64: pngBase64,
    byteSize: Buffer.from(pngBase64, "base64").byteLength,
    updatedAt: new Date("2026-08-20T12:00:00.000Z")
  };
  const setCustomIcon = vi.fn().mockResolvedValue({ labelVersion: 3, icon });
  const list = vi.fn().mockResolvedValue([
    {
      id: labelId,
      listId: null,
      name: "Deep work",
      normalizedName: "deep work",
      colorToken: "blue",
      icon: "brain",
      archivedAt: null,
      version: 2
    }
  ]);
  const repositories = {
    labels: {
      getById: vi.fn().mockResolvedValue({ id: labelId, version: 2 }),
      getCustomIcon: vi.fn().mockResolvedValue(icon),
      listCustomIconLabelIds: vi.fn().mockResolvedValue([labelId]),
      list,
      setCustomIcon
    }
  } as unknown as AdvancedRepositories;
  return {
    port: createAdvancedTaskPersistencePort({ repositories }),
    icon,
    setCustomIcon
  };
}

describe("custom label icon persistence", () => {
  it("returns owner-scoped bytes with the current label version", async () => {
    const { port, icon } = harness();
    await expect(port.getCustomLabelIcon(ownerId, { labelId })).resolves.toEqual({
      labelId,
      labelVersion: 2,
      icon: {
        contentType: "image/png",
        contentBase64: pngBase64,
        byteSize: icon.byteSize,
        updatedAt: "2026-08-20T12:00:00.000Z"
      }
    });
  });

  it("validates the real static image before storing it", async () => {
    const { port, icon, setCustomIcon } = harness();
    const input = {
      idempotencyKey: "set-custom-label-icon-0001",
      labelId,
      expectedVersion: 2,
      icon: {
        contentType: "image/png" as const,
        contentBase64: pngBase64,
        byteSize: icon.byteSize
      }
    };

    await expect(port.setCustomLabelIcon(ownerId, input)).resolves.toMatchObject({
      labelId,
      labelVersion: 3,
      icon: { contentType: "image/png", byteSize: icon.byteSize }
    });
    expect(setCustomIcon).toHaveBeenCalledWith(ownerId, labelId, input.icon, 2);
  });

  it("rejects mismatched or non-image bytes before the repository write", async () => {
    const { port, setCustomIcon } = harness();
    await expect(
      port.setCustomLabelIcon(ownerId, {
        idempotencyKey: "set-custom-label-icon-0002",
        labelId,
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

  it("reports stored-icon state on label reads so a caller can build the icon URL", async () => {
    const { port } = harness();
    await expect(port.listLabels(ownerId, { archived: false })).resolves.toMatchObject([
      { id: labelId, hasCustomIcon: true }
    ]);
  });
});
