import { writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { PRODUCTION_APP_ORIGIN, PRODUCTION_WEB_ORIGIN } from "./check-environment-contract.mjs";

const schemaUrl = "https://linear.app/.well-known/oauth-app-manifest.schema.json";
const setupUrl = "https://linear.app/settings/api/applications/new";
const callbackPath = "/api/integrations/linear/callback";
const environments = ["development", "preview", "production"];

export function renderLinearOAuthAppManifest(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => !["environment", "origin", "distribution"].includes(key))
  ) {
    throw new Error("Only environment, origin and distribution configure the OAuth application.");
  }
  const { environment, origin, distribution = "private" } = input;
  if (!environments.includes(environment) || !["private", "public"].includes(distribution)) {
    throw new Error(
      "Choose a development/preview/production environment and private/public distribution."
    );
  }
  const originError =
    environment === "production"
      ? "Use the exact pinned production application origin."
      : "Use an exact nonproduction application origin.";
  if (typeof origin !== "string") {
    throw new Error(originError);
  }
  let appUrl;
  try {
    appUrl = new URL(origin);
  } catch {
    throw new Error(originError);
  }
  const localHttp =
    environment === "development" && appUrl.protocol === "http:" && appUrl.hostname === "localhost";
  if (
    appUrl.origin !== origin ||
    appUrl.hostname.endsWith(".") ||
    appUrl.username ||
    appUrl.password ||
    (appUrl.protocol !== "https:" && !localHttp) ||
    (environment === "production"
      ? origin !== PRODUCTION_APP_ORIGIN
      : [new URL(PRODUCTION_APP_ORIGIN).hostname, new URL(PRODUCTION_WEB_ORIGIN).hostname].includes(
          appUrl.hostname
        )) ||
    (environment === "preview" && appUrl.hostname === "localhost")
  ) {
    throw new Error(originError);
  }
  return {
    $schema: schemaUrl,
    schemaVersion: "1.0.0",
    distribution,
    developer: { name: "Uredan" },
    oauth: {
      client_name:
        environment === "development"
          ? "Uredan Development"
          : environment === "preview"
            ? "Uredan Preview"
            : "Uredan Production Validation",
      client_uri: PRODUCTION_WEB_ORIGIN,
      redirect_uris: [new URL(callbackPath, origin).toString()],
      grant_types: ["authorization_code"]
    }
  };
}

export function renderLinearOAuthAppSetupUrl(options) {
  const url = new URL(setupUrl);
  url.searchParams.set("manifest", JSON.stringify(renderLinearOAuthAppManifest(options)));
  return url.toString();
}

function optionsFromArguments(args) {
  const options = {};
  const allowed = ["environment", "origin", "distribution", "output", "format"];
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index]?.slice(2);
    const value = args[index + 1];
    if (
      !args[index]?.startsWith("--") ||
      !allowed.includes(name) ||
      Object.hasOwn(options, name) ||
      !value ||
      value.startsWith("--")
    ) {
      throw new Error("Invalid manifest arguments. Each supported option needs one value.");
    }
    options[name] = value;
  }
  if (!options.environment || !options.origin || !options.output) {
    throw new Error(
      "Usage: pnpm linear:oauth:manifest --environment development|preview|production --origin <exact-origin> --output <new-file> [--distribution private|public] [--format json|setup-url]"
    );
  }
  if (options.format && !["json", "setup-url"].includes(options.format)) {
    throw new Error("Choose json or setup-url output.");
  }
  return options;
}

async function main() {
  const options = optionsFromArguments(process.argv.slice(2));
  const configuration = {
    environment: options.environment,
    origin: options.origin,
    ...(options.distribution ? { distribution: options.distribution } : {})
  };
  const output =
    options.format === "setup-url"
      ? renderLinearOAuthAppSetupUrl(configuration)
      : JSON.stringify(renderLinearOAuthAppManifest(configuration), null, 2);
  try {
    await writeFile(path.resolve(options.output), `${output}\n`, { encoding: "utf8", flag: "wx" });
  } catch {
    throw new Error("Manifest output could not be created. Choose a new writable file.");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    await main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
