import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceManifestPath = path.join(
  repositoryRoot,
  "apps/app/integrations/gmail-addon/appsscript.json"
);

export function normalizeGmailAddonOrigin(value) {
  if (typeof value !== "string" || value.trim() !== value) {
    throw new Error("The Gmail add-on origin must be an exact HTTPS origin.");
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("The Gmail add-on origin must be an exact HTTPS origin.");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error("The Gmail add-on origin must be an exact HTTPS origin.");
  }
  return url.origin;
}

export function renderGmailAddonManifest(source, originValue) {
  const origin = normalizeGmailAddonOrigin(originValue);
  const manifest = structuredClone(source);
  manifest.urlFetchWhitelist = [`${origin}/`];
  manifest.addOns.common.logoUrl = `${origin}/icons/icon-192.png`;
  manifest.addOns.common.openLinkUrlPrefixes = [`${origin}/`];
  return manifest;
}

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  return index === -1 ? null : (process.argv[index + 1] ?? null);
}

async function main() {
  const origin = argumentValue("--origin");
  const output = argumentValue("--output");
  if (!origin || !output) {
    throw new Error(
      "Usage: pnpm gmail:addon:manifest --origin https://staged.example --output /absolute/path/appsscript.json"
    );
  }
  const source = JSON.parse(await readFile(sourceManifestPath, "utf8"));
  const rendered = renderGmailAddonManifest(source, origin);
  await writeFile(path.resolve(output), `${JSON.stringify(rendered, null, 2)}\n`, "utf8");
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main();
}
