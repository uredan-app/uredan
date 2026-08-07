import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import manifest from "./manifest";

describe("app manifest", () => {
  it("defines a stable, packaging-ready standalone planner", () => {
    expect(manifest()).toMatchObject({
      id: "/",
      name: "Uredan daily planner",
      short_name: "Uredan",
      start_url: "/planner",
      scope: "/",
      display: "standalone",
      background_color: "#ffffff",
      theme_color: "#ffffff",
      lang: "en",
      prefer_related_applications: false,
      icons: [
        {
          src: "/icons/icon-192.png",
          sizes: "192x192",
          type: "image/png",
          purpose: "any"
        },
        {
          src: "/icons/icon-512.png",
          sizes: "512x512",
          type: "image/png",
          purpose: "any"
        },
        {
          src: "/icons/icon-maskable-192.png",
          sizes: "192x192",
          type: "image/png",
          purpose: "maskable"
        },
        {
          src: "/icons/icon-maskable-512.png",
          sizes: "512x512",
          type: "image/png",
          purpose: "maskable"
        }
      ]
    });
  });

  it.each([
    ["icons/icon-192.png", 192],
    ["icons/icon-512.png", 512],
    ["icons/icon-maskable-192.png", 192],
    ["icons/icon-maskable-512.png", 512],
    ["icons/apple-touch-icon.png", 180]
  ])("ships %s at its declared square size", async (relativePath, expectedSize) => {
    const png = await readFile(join(process.cwd(), "public", relativePath));

    expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(expectedSize);
    expect(png.readUInt32BE(20)).toBe(expectedSize);
  });
});
