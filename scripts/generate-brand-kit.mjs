import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import * as fontkit from "fontkit";
import sharp from "sharp";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

export const kitRoot = "packages/brand/assets/kit";
export const contactSheetPath = `${kitRoot}/uredan-kit-contact-sheet.png`;

// Every export is generated from `${kitRoot}/source/<name>.svg`. Sources keep
// live Figtree text for design tools; exports carry outlined text so they
// render identically without the font installed.
export const kitAssets = [
  { name: "uredan-mark-day", category: "logos", width: 512, height: 512 },
  { name: "uredan-mark-sunset", category: "logos", width: 512, height: 512 },
  { name: "uredan-lockup-day-on-light", category: "logos", width: 1280, height: 512 },
  { name: "uredan-lockup-day-on-dark", category: "logos", width: 1280, height: 512 },
  { name: "uredan-lockup-sunset-on-light", category: "logos", width: 1280, height: 512 },
  { name: "uredan-lockup-sunset-on-dark", category: "logos", width: 1280, height: 512 },
  { name: "uredan-avatar-day", category: "avatar", width: 512, height: 512 },
  { name: "uredan-banner-org-light", category: "banners", width: 1600, height: 400 },
  { name: "uredan-banner-org-dark", category: "banners", width: 1600, height: 400 },
  { name: "uredan-banner-claude-light", category: "banners", width: 1600, height: 400 },
  { name: "uredan-banner-claude-dark", category: "banners", width: 1600, height: 400 },
  { name: "uredan-banner-cursor-light", category: "banners", width: 1600, height: 400 },
  { name: "uredan-banner-cursor-dark", category: "banners", width: 1600, height: 400 },
  { name: "uredan-social-preview-dot-github", category: "social", width: 1280, height: 640 },
  { name: "uredan-social-preview-uredan", category: "social", width: 1280, height: 640 },
  {
    name: "uredan-social-preview-claude-plugin",
    category: "social",
    width: 1280,
    height: 640
  },
  {
    name: "uredan-social-preview-cursor-plugin",
    category: "social",
    width: 1280,
    height: 640
  }
];

export function kitPaths({ category, name }) {
  return {
    source: `${kitRoot}/source/${name}.svg`,
    svg: `${kitRoot}/${category}/${name}.svg`,
    png: `${kitRoot}/${category}/${name}.png`
  };
}

const fonts = new Map();

function figtree(weight) {
  if (!fonts.has(weight)) {
    const file = require.resolve(`@fontsource/figtree/files/figtree-latin-${weight}-normal.woff`);
    fonts.set(weight, fontkit.openSync(file));
  }
  return fonts.get(weight);
}

const pathCommands = {
  moveTo: "M",
  lineTo: "L",
  quadraticCurveTo: "Q",
  bezierCurveTo: "C",
  closePath: "Z"
};

function formatNumber(value) {
  return String(Number(value.toFixed(3)));
}

/**
 * Lays out one line of Figtree with its OpenType kerning, matching SVG text
 * placement: `x` is the pen origin, `y` the baseline, and `letterSpacing` is
 * added after every glyph in user units.
 */
export function layoutText(text, { size, weight, letterSpacing = 0, x = 0, y = 0 }) {
  const font = figtree(weight);
  const scale = size / font.unitsPerEm;
  const run = font.layout(text);
  const segments = [];
  const ink = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  let pen = x;

  run.glyphs.forEach((glyph, index) => {
    const position = run.positions[index];
    const originX = pen + position.xOffset * scale;
    const originY = y - position.yOffset * scale;

    for (const { command, args } of glyph.path.commands) {
      const points = [];
      for (let offset = 0; offset < args.length; offset += 2) {
        points.push(
          formatNumber(originX + args[offset] * scale),
          formatNumber(originY - args[offset + 1] * scale)
        );
      }
      segments.push(`${pathCommands[command]}${points.join(" ")}`);
    }

    const { minX, minY, maxX, maxY } = glyph.bbox;
    if (maxX > minX) {
      ink.minX = Math.min(ink.minX, originX + minX * scale);
      ink.maxX = Math.max(ink.maxX, originX + maxX * scale);
      ink.minY = Math.min(ink.minY, originY - maxY * scale);
      ink.maxY = Math.max(ink.maxY, originY - minY * scale);
    }
    pen += position.xAdvance * scale + letterSpacing;
  });

  return { d: segments.join(""), ink };
}

const entities = { amp: "&", apos: "'", gt: ">", lt: "<", quot: '"' };

function decodeEntities(value) {
  return value.replace(/&(#x[\da-f]+|#\d+|\w+);/giu, (match, entity) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
    }
    if (entity.startsWith("#")) return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
    if (entity in entities) return entities[entity];
    throw new Error(`Unsupported entity ${match}`);
  });
}

function parseAttributes(source) {
  const attributes = {};
  for (const [, name, value] of source.matchAll(/([\w:-]+)="([^"]*)"/gu)) {
    attributes[name] = value;
  }
  return attributes;
}

const textAttributes = new Set([
  "id",
  "x",
  "y",
  "fill",
  "font-family",
  "font-size",
  "font-weight",
  "letter-spacing"
]);

/**
 * Parses the deliberately small `<text>` subset used by kit sources: one
 * start-anchored line of Figtree 500 or 600 with numeric geometry.
 */
export function parseSourceText(svg) {
  return Array.from(svg.matchAll(/<text\b([^>]*)>([^<]*)<\/text>/gu), (match) => {
    const attributes = parseAttributes(match[1]);
    for (const name of Object.keys(attributes)) {
      if (!textAttributes.has(name)) throw new Error(`Unsupported text attribute ${name}`);
    }
    if (!attributes["font-family"]?.startsWith("Figtree")) {
      throw new Error("Kit source text must select Figtree first");
    }
    const weight = Number(attributes["font-weight"]);
    if (weight !== 500 && weight !== 600) throw new Error(`Unsupported font weight ${weight}`);
    return {
      element: match[0],
      id: attributes.id,
      fill: attributes.fill,
      text: decodeEntities(match[2]),
      x: Number(attributes.x),
      y: Number(attributes.y),
      size: Number(attributes["font-size"]),
      weight,
      letterSpacing: Number(attributes["letter-spacing"] ?? 0)
    };
  });
}

export function outlineSvg(source, sourcePath) {
  let svg = source.replace(/<!--[\s\S]*?-->\s*/gu, "");

  for (const text of parseSourceText(svg)) {
    const { d } = layoutText(text.text, text);
    const id = text.id ? ` id="${text.id}"` : "";
    svg = svg.replace(text.element, `<path${id} fill="${text.fill}" d="${d}"/>`);
  }

  if (/<text\b/u.test(svg)) throw new Error(`${sourcePath} contains unsupported text markup`);
  return svg.replace(
    /(<svg\b[^>]*>)/u,
    `$1\n  <!-- Generated from ${sourcePath} by pnpm brand:kit. Edit the source, not this file. -->`
  );
}

export async function renderPng(svg, { width, height }) {
  const intrinsicWidth = Number(/<svg\b[^>]*\bwidth="([\d.]+)"/u.exec(svg)?.[1]);
  if (!intrinsicWidth) throw new Error("Kit SVGs must declare an intrinsic width");

  return sharp(Buffer.from(svg), { density: (72 * width) / intrinsicWidth })
    .resize(width, height, { fit: "fill" })
    .png({ adaptiveFiltering: false, compressionLevel: 9, palette: false })
    .toBuffer();
}

export async function buildKitAsset(asset) {
  const paths = kitPaths(asset);
  const source = await readFile(resolve(repositoryRoot, paths.source), "utf8");
  const svg = outlineSvg(source, paths.source);
  return { paths, svg, png: await renderPng(svg, asset) };
}

// Contact sheet

const sheet = {
  width: 2400,
  margin: 96,
  gutter: 32,
  canvas: "#ffffff",
  panel: "#f5f5f4",
  border: "#e7e5e4",
  ink: "#0c0a09",
  muted: "#57534e",
  mutedOnDark: "#a8a29e",
  guide: "#a8a29e",
  stone50: "#fafaf9",
  stone900: "#1c1917",
  githubLight: "#ffffff",
  githubDark: "#0d1117"
};

function label(text, { x, y, size = 24, weight = 500, fill = sheet.muted }) {
  const { d } = layoutText(text, { size, weight, x, y });
  return `<path fill="${fill}" d="${d}"/>`;
}

function heading(text, x, y) {
  return label(text, { x, y, size: 32, weight: 600, fill: sheet.ink });
}

function tile(x, y, width, height, fill, border = sheet.border) {
  return `<rect x="${x + 1}" y="${y + 1}" width="${width - 2}" height="${height - 2}" rx="19" fill="${fill}" stroke="${border}" stroke-width="2"/>`;
}

function guide(x, y, width, height, stroke = sheet.guide) {
  return `<rect x="${x + 0.5}" y="${y + 0.5}" width="${width - 1}" height="${height - 1}" fill="none" stroke="${stroke}" stroke-dasharray="6 6"/>`;
}

async function resized(png, width, height) {
  return sharp(png).resize(width, height, { fit: "fill", kernel: "lanczos3" }).png().toBuffer();
}

async function cropped(png, size, radius) {
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${radius}"/></svg>`
  );
  return sharp(await resized(png, size, size))
    .composite([{ input: mask, blend: "dest-in" }])
    .png()
    .toBuffer();
}

function image(png, x, y, width, height) {
  return `<image x="${x}" y="${y}" width="${width}" height="${height}" href="data:image/png;base64,${png.toString("base64")}"/>`;
}

/**
 * Lays every export out at its review sizes: logo artboards with their clear
 * space outlined, avatar crops at GitHub sizes on light and dark chrome,
 * banners at README widths, and social previews with their safe space at full
 * and 320 px thumbnail widths.
 */
export async function buildContactSheet(built) {
  const png = (name) => built.find((asset) => asset.name === name).png;
  const { gutter, margin } = sheet;
  const inner = sheet.width - margin * 2;
  const half = (inner - gutter) / 2;
  const parts = [];
  let y = margin;

  parts.push(
    label("Uredan identity kit", { x: margin, y: y + 56, size: 64, weight: 600, fill: sheet.ink })
  );
  parts.push(
    label(
      "Generated by pnpm brand:kit from packages/brand/assets/kit/source. Dashed lines mark artboards and safe space.",
      {
        x: margin,
        y: y + 108,
        size: 28
      }
    )
  );
  y += 200;

  parts.push(
    heading(
      "Logos: transparent artboards include one quarter of the mark diameter as clear space",
      margin,
      y
    )
  );
  y += 32;
  const third = (inner - gutter * 2) / 3;
  const logoTile = 616;
  for (const [index, surface] of [
    { fill: sheet.githubLight, suffix: "on-light", text: "White · on-light lockups", dark: false },
    { fill: sheet.stone50, suffix: "on-light", text: "Stone-50 · on-light lockups", dark: false },
    { fill: sheet.stone900, suffix: "on-dark", text: "Stone-900 · on-dark lockups", dark: true }
  ].entries()) {
    const x = margin + index * (third + gutter);
    const stroke = surface.dark ? "#57534e" : sheet.guide;
    parts.push(
      tile(x, y, third, logoTile, surface.fill, surface.dark ? surface.fill : sheet.border)
    );
    for (const [column, phase] of ["day", "sunset"].entries()) {
      const markX = x + 32 + column * 184;
      parts.push(
        image(await resized(png(`uredan-mark-${phase}`), 160, 160), markX, y + 32, 160, 160)
      );
      parts.push(guide(markX, y + 32, 160, 160, stroke));
    }
    for (const [row, phase] of ["day", "sunset"].entries()) {
      const lockupY = y + 208 + row * 176;
      parts.push(
        image(
          await resized(png(`uredan-lockup-${phase}-${surface.suffix}`), 400, 160),
          x + 32,
          lockupY,
          400,
          160
        )
      );
      parts.push(guide(x + 32, lockupY, 400, 160, stroke));
    }
    parts.push(
      label(surface.text, {
        x: x + 32,
        y: y + logoTile - 36,
        fill: surface.dark ? sheet.mutedOnDark : sheet.muted
      })
    );
  }
  y += logoTile + 80;

  parts.push(
    heading("Organization avatar: square, rounded, and circular crops on GitHub chrome", margin, y)
  );
  y += 32;
  const avatar = png("uredan-avatar-day");
  const avatarTile = 320;
  for (const [index, chrome] of [sheet.githubLight, sheet.githubDark].entries()) {
    const x = margin + index * (half + gutter);
    const dark = index === 1;
    parts.push(tile(x, y, half, avatarTile, chrome, dark ? chrome : sheet.border));
    let cursor = x + 32;
    for (const [size, radius] of [
      [200, 0],
      [200, 24],
      [200, 100],
      [48, 6],
      [40, 20],
      [20, 10]
    ]) {
      parts.push(
        image(await cropped(avatar, size, radius), cursor, y + 32 + (200 - size) / 2, size, size)
      );
      cursor += size + 32;
    }
    parts.push(
      label(
        `${dark ? "GitHub dark" : "GitHub light"} · square, rounded, circle at 200 px · 48, 40, 20 px`,
        {
          x: x + 32,
          y: y + avatarTile - 36,
          fill: dark ? sheet.mutedOnDark : sheet.muted
        }
      )
    );
  }
  y += avatarTile + 80;

  parts.push(
    heading(
      "README banners: 1600 × 400 at an 832 px desktop and 360 px mobile README width",
      margin,
      y
    )
  );
  y += 32;
  const bannerTile = 32 + 208 + 24 + 90 + 32;
  for (const target of ["org", "claude", "cursor"]) {
    for (const [index, mode] of ["light", "dark"].entries()) {
      const x = margin + index * (half + gutter);
      const dark = mode === "dark";
      const chrome = dark ? sheet.githubDark : sheet.githubLight;
      const banner = png(`uredan-banner-${target}-${mode}`);
      parts.push(tile(x, y, half, bannerTile, chrome, dark ? chrome : sheet.border));
      parts.push(image(await resized(banner, 832, 208), x + 32, y + 32, 832, 208));
      parts.push(image(await resized(banner, 360, 90), x + 32, y + 264, 360, 90));
      parts.push(
        label(`uredan-banner-${target}-${mode}`, {
          x: x + 424,
          y: y + 318,
          fill: dark ? sheet.mutedOnDark : sheet.muted
        })
      );
    }
    y += bannerTile + gutter;
  }
  y += 48;

  parts.push(
    heading(
      "Repository social previews: 1280 × 640 at 640 px with the 80 px safe space, and at 320 px",
      margin,
      y
    )
  );
  y += 32;
  const socialTile = 32 + 320 + 24 + 40;
  for (const [index, name] of [
    "uredan-social-preview-dot-github",
    "uredan-social-preview-uredan",
    "uredan-social-preview-claude-plugin",
    "uredan-social-preview-cursor-plugin"
  ].entries()) {
    const column = index % 2;
    const x = margin + column * (half + gutter);
    const rowY = y + Math.floor(index / 2) * (socialTile + gutter);
    parts.push(tile(x, rowY, half, socialTile, sheet.panel, sheet.panel));
    parts.push(image(await resized(png(name), 640, 320), x + 32, rowY + 32, 640, 320));
    parts.push(guide(x + 32 + 40, rowY + 32 + 40, 560, 240));
    parts.push(image(await resized(png(name), 320, 160), x + 704, rowY + 32, 320, 160));
    parts.push(label(name, { x: x + 32, y: rowY + socialTile - 28 }));
  }
  y += 2 * socialTile + gutter + margin;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheet.width}" height="${y}" viewBox="0 0 ${sheet.width} ${y}"><rect width="${sheet.width}" height="${y}" fill="${sheet.canvas}"/>${parts.join("")}</svg>`;
  return sharp(Buffer.from(svg), { density: 72, unlimited: true })
    .png({ compressionLevel: 9, palette: true, quality: 100 })
    .toBuffer();
}

export async function generateBrandKit() {
  const built = [];
  for (const asset of kitAssets) {
    const { paths, svg, png } = await buildKitAsset(asset);
    for (const [path, contents] of [
      [paths.svg, svg],
      [paths.png, png]
    ]) {
      const outputPath = resolve(repositoryRoot, path);
      await mkdir(dirname(outputPath), { recursive: true });
      await writeFile(outputPath, contents);
    }
    built.push({ ...asset, png });
  }
  await writeFile(resolve(repositoryRoot, contactSheetPath), await buildContactSheet(built));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await generateBrandKit();
}
