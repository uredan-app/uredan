import { readFile, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";
import { describe, expect, it } from "vitest";

import {
  buildKitAsset,
  contactSheetPath,
  kitAssets,
  kitPaths,
  kitRoot,
  layoutText,
  parseSourceText
} from "./generate-brand-kit.mjs";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tokens = JSON.parse(
  await readFile(resolve(repositoryRoot, "packages/brand/src/tokens.json"), "utf8")
);

const read = (path) => readFile(resolve(repositoryRoot, path), "utf8");
const withText = kitAssets.filter(({ name }) => !/mark|avatar/u.test(name));
const social = kitAssets.filter(({ category }) => category === "social");
const banners = kitAssets.filter(({ category }) => category === "banners");

function attributes(element) {
  return Object.fromEntries(
    Array.from(element.matchAll(/([\w:-]+)="([^"]*)"/gu), ([, name, value]) => [name, value])
  );
}

function elements(svg, tag) {
  return Array.from(svg.matchAll(new RegExp(`<${tag}\\b[^>]*>`, "gu")), ([element]) =>
    attributes(element)
  );
}

function parseMark(svg) {
  const circles = elements(svg, "circle");
  expect(circles).toHaveLength(1);
  const [circle] = circles;
  const gradientId = /^url\(#(.+)\)$/u.exec(circle.fill)[1];
  const filterId = /^url\(#(.+)\)$/u.exec(circle.filter)[1];
  const gradientSource = new RegExp(
    `<linearGradient\\b[^>]*id="${gradientId}"[^>]*>([\\s\\S]*?)</linearGradient>`,
    "u"
  ).exec(svg);
  const filterSource = new RegExp(
    `<filter\\b[^>]*id="${filterId}"[^>]*>([\\s\\S]*?)</filter>`,
    "u"
  ).exec(svg);

  return {
    circle: { ...circle, cx: Number(circle.cx), cy: Number(circle.cy), r: Number(circle.r) },
    gradient: attributes(gradientSource[0]),
    stops: elements(gradientSource[1], "stop").map((stop) => ({
      offset: Number(stop.offset ?? 0),
      color: stop["stop-color"]
    })),
    filter: attributes(filterSource[0]),
    shadows: elements(filterSource[1], "feDropShadow")
  };
}

function relativeLuminance(hex) {
  const channels = [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16) / 255);
  const [red, green, blue] = channels.map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(foreground, background) {
  const [lighter, darker] = [relativeLuminance(foreground), relativeLuminance(background)].sort(
    (a, b) => b - a
  );
  return (lighter + 0.05) / (darker + 0.05);
}

function rectangleToCircleDistance(box, circle) {
  const dx = Math.max(box.minX - circle.cx, 0, circle.cx - box.maxX);
  const dy = Math.max(box.minY - circle.cy, 0, circle.cy - box.maxY);
  return Math.hypot(dx, dy) - circle.r;
}

async function visibleBounds(path, background) {
  const { data, info } = await sharp(resolve(repositoryRoot, path))
    .raw()
    .toBuffer({ resolveWithObject: true });
  const bounds = { minX: info.width, minY: info.height, maxX: -1, maxY: -1, maxDistance: 0 };

  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      const offset = (y * info.width + x) * info.channels;
      const visible = background.some(
        (channel, index) => Math.abs(data[offset + index] - channel) > 3
      );
      if (!visible) continue;
      bounds.minX = Math.min(bounds.minX, x);
      bounds.minY = Math.min(bounds.minY, y);
      bounds.maxX = Math.max(bounds.maxX, x);
      bounds.maxY = Math.max(bounds.maxY, y);
      bounds.maxDistance = Math.max(
        bounds.maxDistance,
        Math.hypot(x + 0.5 - info.width / 2, y + 0.5 - info.height / 2)
      );
    }
  }
  return bounds;
}

function hexChannels(hex) {
  return [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16));
}

describe("brand kit outliner", () => {
  it("reproduces the master lockup wordmark metrics", () => {
    const { ink } = layoutText("uredan", {
      size: 42,
      weight: 600,
      letterSpacing: -1,
      x: 82,
      y: 45
    });

    expect(ink.minX).toBeCloseTo(84.142, 2);
    expect(ink.maxX).toBeCloseTo(207.452, 2);
    expect(ink.maxX).toBeLessThan(226);
  });

  it("rejects text markup the outliner cannot reproduce", () => {
    expect(() =>
      parseSourceText(
        '<text x="0" y="0" text-anchor="middle" fill="#000" font-family="Figtree" font-size="10" font-weight="600">uredan</text>'
      )
    ).toThrow(/text-anchor/u);
    expect(() =>
      parseSourceText(
        '<text x="0" y="0" fill="#000" font-family="Inter" font-size="10" font-weight="600">uredan</text>'
      )
    ).toThrow(/Figtree/u);
  });
});

describe("generated brand kit", () => {
  it("declares every GitHub export at its platform size", () => {
    for (const asset of kitAssets) {
      const expected = {
        avatar: [512, 512],
        banners: [1600, 400],
        social: [1280, 640]
      }[asset.category];
      if (expected) expect([asset.width, asset.height]).toEqual(expected);
    }
    expect(social).toHaveLength(4);
    expect(banners).toHaveLength(6);
  });

  it.each(kitAssets)("keeps $name synchronized with its editable source", async (asset) => {
    const { paths, svg, png } = await buildKitAsset(asset);
    const checkedInPixels = await sharp(resolve(repositoryRoot, paths.png)).raw().toBuffer();
    const expectedPixels = await sharp(png).raw().toBuffer();
    let totalDifference = 0;
    let maximumDifference = 0;

    expect(await read(paths.svg)).toBe(svg);
    expect(checkedInPixels.length).toBe(expectedPixels.length);
    for (let index = 0; index < checkedInPixels.length; index += 1) {
      const difference = Math.abs(checkedInPixels[index] - expectedPixels[index]);
      totalDifference += difference;
      maximumDifference = Math.max(maximumDifference, difference);
    }
    expect(totalDifference / checkedInPixels.length).toBeLessThanOrEqual(1);
    expect(maximumDifference).toBeLessThanOrEqual(8);
  });

  it.each(kitAssets)("ships $name at its declared size and under 1 MB", async (asset) => {
    const { png } = kitPaths(asset);
    const metadata = await sharp(resolve(repositoryRoot, png)).metadata();
    const { isOpaque } = await sharp(resolve(repositoryRoot, png)).stats();

    expect([metadata.format, metadata.width, metadata.height]).toEqual([
      "png",
      asset.width,
      asset.height
    ]);
    expect((await stat(resolve(repositoryRoot, png))).size).toBeLessThan(1_000_000);
    if (asset.category === "logos") expect(isOpaque).toBe(false);
    if (asset.category === "avatar" || asset.category === "social") expect(isOpaque).toBe(true);
  });

  it.each(withText)(
    "keeps live Figtree in the $name source and outlines its export",
    async (asset) => {
      const paths = kitPaths(asset);
      const texts = parseSourceText(await read(paths.source));
      const svg = await read(paths.svg);

      expect(texts.length).toBeGreaterThan(0);
      expect(texts.some((text) => text.weight === 600)).toBe(true);
      expect(svg).not.toMatch(/<text\b|font-family/u);
      expect(svg).toContain(`Generated from ${paths.source}`);
    }
  );

  it.each(kitAssets)(
    "keeps the master mark geometry and bounded shadow in $name",
    async (asset) => {
      const svg = await read(kitPaths(asset).svg);
      const { circle, gradient, stops, filter, shadows } = parseMark(svg);
      const scale = circle.r / 30;
      const phase = /day/u.test(asset.name) ? "day" : "sunset";

      expect(svg).not.toMatch(/radialGradient|highlight|glow/iu);
      expect(circle.stroke).toBeUndefined();
      expect(gradient.gradientUnits).toBe("userSpaceOnUse");
      expect(Number(gradient.x1)).toBeCloseTo(circle.cx - 24 * scale, 2);
      expect(Number(gradient.y1)).toBeCloseTo(circle.cy + 24 * scale, 2);
      expect(Number(gradient.x2)).toBeCloseTo(circle.cx + 24 * scale, 2);
      expect(Number(gradient.y2)).toBeCloseTo(circle.cy - 24 * scale, 2);
      expect(stops).toEqual(tokens.gradient[phase]);
      expect(filter.filterUnits).toBe("userSpaceOnUse");
      expect(Number(filter.x)).toBeCloseTo(circle.cx - 32 * scale, 2);
      expect(Number(filter.y)).toBeCloseTo(circle.cy - 32 * scale, 2);
      expect(Number(filter.width)).toBeCloseTo(64 * scale, 2);
      expect(Number(filter.height)).toBeCloseTo(64 * scale, 2);
      expect(shadows).toHaveLength(1);
      expect(shadows[0]).toMatchObject({
        dx: "0",
        "flood-color": "#0c0a09",
        "flood-opacity": ".18"
      });
      expect(Number(shadows[0].dy)).toBeCloseTo(0.5 * scale, 2);
      expect(Number(shadows[0].stdDeviation)).toBeCloseTo(0.5 * scale, 2);
    }
  );

  it("uses day for the avatar and sunset for banners and social artwork", async () => {
    for (const asset of kitAssets.filter(({ category }) => category !== "logos")) {
      const { stops } = parseMark(await read(kitPaths(asset).svg));
      const phase = asset.category === "avatar" ? "day" : "sunset";
      expect(stops).toEqual(tokens.gradient[phase]);
    }
  });

  it.each(kitAssets)("keeps one quarter of the mark diameter clear in $name", async (asset) => {
    const source = await read(kitPaths(asset).source);
    const { circle } = parseMark(source);
    const clearSpace = circle.r / 2;
    const artboard = { width: asset.width, height: asset.height };
    const intrinsicWidth = Number(/<svg\b[^>]*\bwidth="([\d.]+)"/u.exec(source)[1]);
    const toArtboard = asset.width / intrinsicWidth;

    expect(circle.cx - circle.r).toBeGreaterThanOrEqual(clearSpace);
    expect(circle.cy - circle.r).toBeGreaterThanOrEqual(clearSpace);
    expect(artboard.height / toArtboard - (circle.cy + circle.r)).toBeGreaterThanOrEqual(
      clearSpace
    );
    for (const text of parseSourceText(source)) {
      const { ink } = layoutText(text.text, text);
      expect(rectangleToCircleDistance(ink, circle)).toBeGreaterThanOrEqual(clearSpace);
      if (asset.category === "logos") {
        expect(artboard.width / toArtboard - ink.maxX).toBeGreaterThanOrEqual(clearSpace);
      }
    }
  });

  it.each(social)("keeps $name inside the 80 px safe space", async (asset) => {
    const background = hexChannels(tokens.color.light.surfaceSubtle);
    const bounds = await visibleBounds(kitPaths(asset).png, background);

    expect(bounds.minX).toBeGreaterThanOrEqual(80);
    expect(bounds.minY).toBeGreaterThanOrEqual(80);
    expect(bounds.maxX).toBeLessThan(asset.width - 80);
    expect(bounds.maxY).toBeLessThan(asset.height - 80);
  });

  it.each([...social, ...banners])(
    "keeps $name titles readable when scaled down",
    async (asset) => {
      const texts = parseSourceText(await read(kitPaths(asset).source));
      const previewWidth = asset.category === "social" ? 320 : 360;
      const scale = previewWidth / asset.width;

      for (const text of texts) {
        const minimum = text.weight === 600 ? (asset.category === "social" ? 24 : 18) : 12;
        expect(text.size * scale).toBeGreaterThanOrEqual(minimum);
      }
    }
  );

  it.each(withText)("meets WCAG AA normal-text contrast in $name", async (asset) => {
    const source = await read(kitPaths(asset).source);
    const background = elements(source, "rect").find((rect) => rect.id === "background")?.fill;
    const surfaces = background
      ? [background]
      : asset.name.endsWith("on-dark")
        ? [tokens.color.dark.canvas, "#0d1117"]
        : [tokens.color.light.canvas, tokens.color.light.surfaceSubtle];

    for (const text of parseSourceText(source)) {
      for (const surface of surfaces) {
        expect(contrast(text.fill, surface)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("pads the organization avatar for square and circular crops", async () => {
    const avatar = kitAssets.find(({ category }) => category === "avatar");
    const path = kitPaths(avatar).png;
    const background = hexChannels(tokens.color.light.surfaceSubtle);
    const bounds = await visibleBounds(path, background);
    const { circle } = parseMark(await read(kitPaths(avatar).svg));
    const { data } = await sharp(resolve(repositoryRoot, path))
      .extract({ left: 0, top: 0, width: 1, height: 1 })
      .raw()
      .toBuffer({ resolveWithObject: true });

    expect(Array.from(data.subarray(0, 3))).toEqual(background);
    expect(bounds.minX).toBeGreaterThanOrEqual(avatar.width * 0.2);
    expect(bounds.maxX).toBeLessThan(avatar.width * 0.8);
    expect(avatar.width / 2 - bounds.maxDistance).toBeGreaterThanOrEqual(circle.r / 2);
  });

  it("maps every export and the contact sheet in the kit README", async () => {
    const readme = await read(`${kitRoot}/README.md`);
    const sheet = await sharp(resolve(repositoryRoot, contactSheetPath)).metadata();

    expect(sheet.width).toBe(2400);
    for (const asset of kitAssets) {
      expect(readme).toContain(`${asset.category}/${asset.name}.png`);
      expect(readme).toContain(`${asset.category}/${asset.name}.svg`);
    }
  });
});
