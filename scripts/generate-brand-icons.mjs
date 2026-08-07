import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const brandIconOutputs = [
  {
    source: "packages/brand/assets/optimized/uredan-app-icon-day.svg",
    output: "apps/app/public/icons/icon-192.png",
    size: 192,
    purpose: "any"
  },
  {
    source: "packages/brand/assets/optimized/uredan-app-icon-day.svg",
    output: "apps/app/public/icons/icon-512.png",
    size: 512,
    purpose: "any"
  },
  {
    source: "packages/brand/assets/optimized/uredan-app-icon-maskable-day.svg",
    output: "apps/app/public/icons/icon-maskable-192.png",
    size: 192,
    purpose: "maskable"
  },
  {
    source: "packages/brand/assets/optimized/uredan-app-icon-maskable-day.svg",
    output: "apps/app/public/icons/icon-maskable-512.png",
    size: 512,
    purpose: "maskable"
  },
  {
    source: "packages/brand/assets/optimized/uredan-app-icon-day.svg",
    output: "apps/app/public/icons/apple-touch-icon.png",
    size: 180,
    purpose: "apple-touch"
  }
];

export async function renderBrandIcon({ source, size }) {
  const svg = await readFile(resolve(repositoryRoot, source));

  return sharp(svg, { density: 384 })
    .resize(size, size, { fit: "fill" })
    .png({ adaptiveFiltering: false, compressionLevel: 9, palette: false })
    .toBuffer();
}

export async function generateBrandIcons() {
  for (const icon of brandIconOutputs) {
    const outputPath = resolve(repositoryRoot, icon.output);
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, await renderBrandIcon(icon));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await generateBrandIcons();
}
