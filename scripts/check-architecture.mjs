import { readFile, readdir } from "node:fs/promises";
import { extname, join, relative } from "node:path";
import process from "node:process";

const root = process.cwd();
const codeExtensions = new Set([".js", ".jsx", ".mjs", ".ts", ".tsx"]);
const ignoredDirectories = new Set([
  ".git",
  ".next",
  ".turbo",
  "coverage",
  "dist",
  "node_modules",
  "storybook-static"
]);
const violations = [];

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    if (ignoredDirectories.has(entry.name)) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(path)));
    else files.push(path);
  }

  return files;
}

const files = await walk(root);

for (const path of files) {
  const name = relative(root, path);

  if (name.endsWith("package.json") || name === "pnpm-lock.yaml") {
    const source = await readFile(path, "utf8");
    if (source.includes("@radix-ui/") || source.includes('"radix-ui"')) {
      violations.push(`${name}: Radix dependencies are forbidden; use Base UI.`);
    }
  }

  if (codeExtensions.has(extname(path))) {
    const source = await readFile(path, "utf8");
    if (/from\s+["'](?:@radix-ui\/|radix-ui["'])/.test(source)) {
      violations.push(`${name}: Radix imports are forbidden; use Base UI.`);
    }
  }
}

const uiDirectory = join(root, "packages", "ui", "src");
try {
  const uiFiles = (await walk(uiDirectory)).filter(
    (path) =>
      [".tsx", ".ts"].includes(extname(path)) &&
      !path.endsWith(".stories.tsx") &&
      !path.endsWith(".test.ts") &&
      !path.endsWith(".test.tsx") &&
      !path.endsWith("index.ts")
  );

  for (const path of uiFiles) {
    const story = path.replace(/\.(ts|tsx)$/, ".stories.tsx");
    if (!files.includes(story)) {
      violations.push(
        `${relative(root, path)}: shared UI source is missing ${relative(root, story)}.`
      );
    }
  }
} catch {
  // The UI package is introduced later in the design-system phase.
}

if (violations.length > 0) {
  console.error(violations.join("\n"));
  process.exit(1);
}

console.log("Architecture checks passed: Base UI only and shared stories are present.");
