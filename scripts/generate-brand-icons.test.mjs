import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { brandIconOutputs, renderBrandIcon } from "./generate-brand-icons.mjs";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const gradientAssets = [
  "packages/brand/assets/masters/uredan-brand-master.svg",
  "packages/brand/assets/optimized/favicon.svg",
  "packages/brand/assets/optimized/uredan-app-icon-day.svg",
  "packages/brand/assets/optimized/uredan-app-icon-maskable-day.svg",
  "packages/brand/assets/optimized/uredan-lockup-day.svg",
  "packages/brand/assets/optimized/uredan-mark-dawn.svg",
  "packages/brand/assets/optimized/uredan-mark-day.svg",
  "packages/brand/assets/optimized/uredan-mark-night.svg",
  "packages/brand/assets/optimized/uredan-mark-sunset.svg",
  "packages/brand/assets/optimized/uredan-social-sunset.svg",
  "packages/brand/src/logo.tsx"
];

function visibleBounds(data, info) {
  const background = Array.from(data.subarray(0, Math.min(3, info.channels)));
  let minX = info.width;
  let minY = info.height;
  let maxX = -1;
  let maxY = -1;
  let maxDistance = 0;

  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      const offset = (y * info.width + x) * info.channels;
      const visible = background.some(
        (channel, index) => Math.abs(data[offset + index] - channel) > 3
      );

      if (!visible) continue;

      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      maxDistance = Math.max(
        maxDistance,
        Math.hypot(x + 0.5 - info.width / 2, y + 0.5 - info.height / 2)
      );
    }
  }

  return { minX, minY, maxX, maxY, maxDistance };
}

describe("generated brand icons", () => {
  it("covers every declared install size and purpose", () => {
    expect(
      brandIconOutputs.map(({ output, purpose, size }) => ({ output, purpose, size }))
    ).toEqual([
      { output: "apps/app/public/icons/icon-192.png", purpose: "any", size: 192 },
      { output: "apps/app/public/icons/icon-512.png", purpose: "any", size: 512 },
      {
        output: "apps/app/public/icons/icon-maskable-192.png",
        purpose: "maskable",
        size: 192
      },
      {
        output: "apps/app/public/icons/icon-maskable-512.png",
        purpose: "maskable",
        size: 512
      },
      {
        output: "apps/app/public/icons/apple-touch-icon.png",
        purpose: "apple-touch",
        size: 180
      }
    ]);
  });

  it.each(brandIconOutputs)("keeps $output synchronized with its SVG master", async (icon) => {
    const checkedIn = await readFile(resolve(repositoryRoot, icon.output));
    const expected = await renderBrandIcon(icon);
    const checkedInPixels = await sharp(checkedIn).raw().toBuffer();
    const expectedPixels = await sharp(expected).raw().toBuffer();
    let totalDifference = 0;
    let maximumDifference = 0;

    expect(checkedInPixels.length).toBe(expectedPixels.length);
    for (let index = 0; index < checkedInPixels.length; index += 1) {
      const difference = Math.abs(checkedInPixels[index] - expectedPixels[index]);
      totalDifference += difference;
      maximumDifference = Math.max(maximumDifference, difference);
    }

    expect(totalDifference / checkedInPixels.length).toBeLessThanOrEqual(1);
    expect(maximumDifference).toBeLessThanOrEqual(8);
  });

  it.each(brandIconOutputs)("keeps $output padded inside the maskable safe zone", async (icon) => {
    const { data, info } = await sharp(resolve(repositoryRoot, icon.output))
      .raw()
      .toBuffer({ resolveWithObject: true });
    const bounds = visibleBounds(data, info);
    const minimumPadding = Math.floor(icon.size * 0.2);

    expect(bounds.minX).toBeGreaterThanOrEqual(minimumPadding);
    expect(bounds.minY).toBeGreaterThanOrEqual(minimumPadding);
    expect(bounds.maxX).toBeLessThan(icon.size - minimumPadding);
    expect(bounds.maxY).toBeLessThan(icon.size - minimumPadding);
    expect(bounds.maxDistance).toBeLessThanOrEqual(icon.size * 0.4);
  });
});

describe("gradient logo assets", () => {
  it.each(gradientAssets)("keeps %s glow-free with a bounded shadow", async (relativePath) => {
    const svg = await readFile(resolve(repositoryRoot, relativePath), "utf8");

    expect(svg).not.toMatch(/radialGradient|highlight/i);
    expect(svg).toContain("<feDropShadow");
    expect(svg).toContain('filterUnits="userSpaceOnUse"');
  });

  it("uses the all-sky day gradient and padded app-icon geometry", async () => {
    const day = await readFile(
      resolve(repositoryRoot, "packages/brand/assets/optimized/uredan-mark-day.svg"),
      "utf8"
    );
    const appIcon = await readFile(
      resolve(repositoryRoot, "packages/brand/assets/optimized/uredan-app-icon-day.svg"),
      "utf8"
    );

    expect(day).toContain("#0284c7");
    expect(day).toContain("#38bdf8");
    expect(day).toContain("#bae6fd");
    expect(appIcon).toContain('circle cx="48" cy="48" r="26"');
  });
});
