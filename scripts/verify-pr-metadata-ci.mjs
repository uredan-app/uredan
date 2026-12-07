import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { verifySuccessfulPullRequestCi } from "./release-production.mjs";

export async function verifyMetadataPullRequestCi(
  event,
  environment = process.env,
  request = globalThis.fetch,
  wait = (delayMs) => new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs)),
  attempts = 150
) {
  if (
    environment.GITHUB_EVENT_NAME !== "pull_request" ||
    event?.action !== "edited" ||
    event.changes?.base != null ||
    event.pull_request?.draft !== false
  ) {
    throw new Error("CI reuse is restricted to metadata-only edits of ready pull requests.");
  }
  const verificationEnvironment = { ...environment, RELEASE_SHA: environment.GITHUB_SHA };
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await verifySuccessfulPullRequestCi(
        event.pull_request,
        verificationEnvironment,
        request,
        wait
      );
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        console.log("Waiting for successful CI proof for this pull-request merge.");
        await wait(15_000);
      }
    }
  }
  throw new Error("Metadata-only edit has no successful matching CI proof.", { cause: lastError });
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    const event = JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH, "utf8"));
    await verifyMetadataPullRequestCi(event);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "CI proof verification failed.");
    process.exitCode = 1;
  }
}
