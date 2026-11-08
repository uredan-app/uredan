import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { fetchProjectEnvironment } from "./check-environment-contract.mjs";

const repositoryRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

export const RECOVERY_DOCUMENT = "docs/recovery.md";
const DRILL_SCRIPT = "packages/db/scripts/verify-recovery-drill.mjs";

export const RECOVERY_DRILL_VARIABLES = Object.freeze([
  "UREDAN_RECOVERY_DATABASE_URL_UNPOOLED",
  "UREDAN_RECOVERY_AUTH_BASE_URL"
]);

export const REQUIRED_RECOVERY_SECTIONS = Object.freeze([
  "## Recovery facts",
  "## Isolation",
  "## Drill procedure",
  "## Drill ledger",
  "## Backup deletion limits",
  "## Secret rotation after a restore",
  "## Incident ownership"
]);

export const REQUIRED_RECOVERY_FACTS = Object.freeze([
  "Neon project region",
  "Postgres version",
  "Connection pooling",
  "History retention",
  "Point-in-time recovery",
  "Recovery point objective",
  "Recovery time objective"
]);

const LEDGER_COLUMNS = Object.freeze([
  { name: "Drill date", pattern: /^\d{4}-\d{2}-\d{2}$/ },
  { name: "Restore point (UTC)", pattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/ },
  { name: "Evidence version", pattern: /^\d{1,3}$/ },
  { name: "Evidence digest", pattern: /^[a-f0-9]{64}$/ },
  { name: "Verdict", pattern: /^(?:pass|fail)$/ },
  { name: "Teardown", pattern: /^(?:complete|pending)$/ }
]);

const URL_BEARING_VARIABLES = Object.freeze([
  "DATABASE_URL",
  "DATABASE_URL_UNPOOLED",
  "NEON_AUTH_BASE_URL"
]);

const PROJECT_ID_VARIABLES = Object.freeze({
  app: "VERCEL_APP_PROJECT_ID",
  web: "VERCEL_WEB_PROJECT_ID"
});

export class RecoveryContractError extends Error {
  constructor(message) {
    super(message);
    this.name = "RecoveryContractError";
  }
}

function readRepositoryFile(root, relativePath) {
  try {
    return readFileSync(path.join(root, relativePath), "utf8");
  } catch {
    throw new RecoveryContractError(`${relativePath} could not be read.`);
  }
}

function tableRows(lines, startIndex) {
  const rows = [];
  for (const line of lines.slice(startIndex)) {
    if (line.startsWith("#")) break;
    if (!line.startsWith("|")) continue;
    const cells = line
      .split("|")
      .slice(1, -1)
      .map((cell) => cell.trim());
    if (cells.every((cell) => /^:?-{2,}:?$/.test(cell))) continue;
    rows.push(cells);
  }
  return rows;
}

export function parseRecoveryFacts(markdown) {
  const lines = markdown.split("\n");
  const start = lines.indexOf("## Recovery facts");
  if (start === -1) return [];
  const rows = tableRows(lines, start + 1);
  return rows
    .slice(1)
    .map((cells) => ({ contract: cells[1] ?? "", evidence: cells[2] ?? "", fact: cells[0] ?? "" }));
}

export function parseRecoveryDrillLedger(markdown) {
  const lines = markdown.split("\n");
  const start = lines.indexOf("## Drill ledger");
  if (start === -1) return { header: [], rows: [] };
  const rows = tableRows(lines, start + 1);
  return { header: rows[0] ?? [], rows: rows.slice(1) };
}

function pinnedConstant(source, name) {
  const match = source.match(new RegExp(`^export const ${name} = (\\d{1,4});$`, "m"));
  return match ? Number(match[1]) : null;
}

export function validateRecoveryContractSources(root = repositoryRoot) {
  const violations = [];
  const document = readRepositoryFile(root, RECOVERY_DOCUMENT);
  const drillScript = readRepositoryFile(root, DRILL_SCRIPT);

  for (const heading of REQUIRED_RECOVERY_SECTIONS) {
    if (!document.split("\n").includes(heading)) {
      violations.push(`${RECOVERY_DOCUMENT} is missing the ${heading} section.`);
    }
  }

  const facts = parseRecoveryFacts(document);
  for (const required of REQUIRED_RECOVERY_FACTS) {
    const matches = facts.filter((row) => row.fact === required);
    if (matches.length !== 1) {
      violations.push(
        `${RECOVERY_DOCUMENT} must record the ${required} fact exactly once in the recovery facts table.`
      );
      continue;
    }
    if (!matches[0].contract || !matches[0].evidence) {
      violations.push(
        `${RECOVERY_DOCUMENT} leaves the ${required} fact without a contract or evidence.`
      );
    }
  }

  const pinnedMajor = pinnedConstant(drillScript, "RECOVERY_POSTGRES_MAJOR_VERSION");
  const pinnedEvidenceVersion = pinnedConstant(drillScript, "RECOVERY_EVIDENCE_VERSION");
  if (pinnedMajor === null || pinnedEvidenceVersion === null) {
    violations.push(
      `${DRILL_SCRIPT} must export numeric RECOVERY_POSTGRES_MAJOR_VERSION and RECOVERY_EVIDENCE_VERSION constants.`
    );
  }

  if (pinnedMajor !== null) {
    const ciMajor = Number(
      readRepositoryFile(root, ".github/workflows/ci.yml").match(
        /^\s*image:\s*(?:public\.ecr\.aws\/docker\/library\/)?postgres:(\d{1,3})-alpine(?:@sha256:[a-f0-9]{64})?\s*$/m
      )?.[1] ?? Number.NaN
    );
    if (!Number.isInteger(ciMajor)) {
      violations.push("The CI workflow no longer pins a PostgreSQL service image major version.");
    } else if (ciMajor !== pinnedMajor) {
      violations.push(
        `The recovery contract requires PostgreSQL ${pinnedMajor} but CI validates migrations against PostgreSQL ${ciMajor}.`
      );
    }
    const documentedMajor = Number(
      facts.find((row) => row.fact === "Postgres version")?.contract.match(/\b(\d{1,3})\b/)?.[1] ??
        Number.NaN
    );
    if (documentedMajor !== pinnedMajor) {
      violations.push(
        `${RECOVERY_DOCUMENT} must record PostgreSQL ${pinnedMajor} as the required recovery Postgres version.`
      );
    }
  }

  const placeholders = readRepositoryFile(root, ".env.example");
  for (const name of RECOVERY_DRILL_VARIABLES) {
    if (new RegExp(`^${name}=`, "m").test(placeholders)) {
      violations.push(
        `${name} is a drill-time operator variable and must never be declared in .env.example or a hosted environment.`
      );
    }
    if (!document.includes(name)) {
      violations.push(`${RECOVERY_DOCUMENT} must document the ${name} drill variable.`);
    }
  }

  const ledger = parseRecoveryDrillLedger(document);
  const expectedHeader = LEDGER_COLUMNS.map((column) => column.name);
  if (ledger.header.join("|") !== expectedHeader.join("|")) {
    violations.push(
      `${RECOVERY_DOCUMENT} drill ledger must use the columns ${expectedHeader.join(", ")}.`
    );
  } else {
    const digests = new Set();
    let previousDate = "";
    for (const [index, cells] of ledger.rows.entries()) {
      const position = `drill ledger row ${index + 1}`;
      if (cells.length !== LEDGER_COLUMNS.length) {
        violations.push(`${RECOVERY_DOCUMENT} ${position} does not fill every ledger column.`);
        continue;
      }
      for (const [columnIndex, column] of LEDGER_COLUMNS.entries()) {
        if (!column.pattern.test(cells[columnIndex])) {
          violations.push(
            `${RECOVERY_DOCUMENT} ${position} records an unusable ${column.name}; recovery evidence carries only dates, versions, digests, and verdicts.`
          );
        }
      }
      if (Number(cells[2]) > (pinnedEvidenceVersion ?? 0)) {
        violations.push(
          `${RECOVERY_DOCUMENT} ${position} claims an evidence version the drill script cannot produce.`
        );
      }
      if (Number(cells[2]) === 0 && cells[4] !== "fail") {
        violations.push(
          `${RECOVERY_DOCUMENT} ${position} uses setup-failure evidence version 0 with a non-failing verdict.`
        );
      }
      if (digests.has(cells[3])) {
        violations.push(`${RECOVERY_DOCUMENT} ${position} repeats an earlier evidence digest.`);
      }
      digests.add(cells[3]);
      if (cells[0] < previousDate) {
        violations.push(`${RECOVERY_DOCUMENT} ${position} is older than the row above it.`);
      }
      previousDate = cells[0];
    }
  }

  for (const [source, needle] of [
    ["docs/deployment.md", "recovery.md"],
    ["SECURITY.md", "docs/recovery.md"]
  ]) {
    if (!readRepositoryFile(root, source).includes(needle)) {
      violations.push(`${source} must link the recovery contract in ${RECOVERY_DOCUMENT}.`);
    }
  }

  const current = ledger.rows.filter(
    (cells) => Number(cells[2]) === pinnedEvidenceVersion && cells[4] === "pass"
  );
  return {
    drills: ledger.rows.length,
    evidenceVersion: pinnedEvidenceVersion,
    proven: current.length > 0,
    teardownPending: ledger.rows.some((cells) => cells[5] === "pending"),
    violations
  };
}

function normalizedEndpointHost(hostname) {
  const labels = String(hostname).toLowerCase().split(".");
  labels[0] = labels[0].replace(/-pooler$/, "");
  return labels.join(".");
}

function hostDigest(value) {
  let hostname;
  try {
    hostname = new URL(value).hostname;
  } catch {
    return null;
  }
  if (!hostname) return null;
  return createHash("sha256").update(normalizedEndpointHost(hostname)).digest("hex");
}

export function evaluateRecoveryIsolation({ entries, project, recoveryDigests }) {
  const violations = [];
  let compared = 0;
  const unreadable = [];

  for (const entry of entries) {
    const key = typeof entry?.key === "string" ? entry.key : "";
    const targets = Array.isArray(entry?.target) ? entry.target : [entry?.target].filter(Boolean);
    const scope = targets.length > 0 ? targets.join("/") : "no target";

    if (key.startsWith("UREDAN_RECOVERY_")) {
      violations.push(
        `${key} is attached to ${scope}; recovery drill credentials must never live in a hosted environment.`
      );
      continue;
    }
    if (!URL_BEARING_VARIABLES.includes(key)) continue;

    const value = typeof entry?.value === "string" ? entry.value : null;
    if (!value) {
      unreadable.push(`${key} in ${scope}`);
      continue;
    }
    const digest = hostDigest(value);
    if (!digest) {
      unreadable.push(`${key} in ${scope}`);
      continue;
    }
    compared += 1;
    if (recoveryDigests.has(digest)) {
      violations.push(`${key} in ${scope} resolves to the recovery endpoint used by the drill.`);
    }
  }

  if (unreadable.length > 0) {
    violations.push(
      `Recovery isolation could not be proven for ${unreadable.join(", ")}; keep these entries readable by the audit.`
    );
  }

  return { compared, project, unreadable, violations };
}

export function readRecoveryEndpointDigests(environment = process.env) {
  const digests = new Set();
  const configured = environment.UREDAN_RECOVERY_DATABASE_URL_UNPOOLED?.trim();
  if (!configured) {
    throw new RecoveryContractError(
      "UREDAN_RECOVERY_DATABASE_URL_UNPOOLED is required to audit recovery isolation."
    );
  }
  for (const name of RECOVERY_DRILL_VARIABLES) {
    const value = environment[name]?.trim();
    if (!value) continue;
    const digest = hostDigest(value);
    if (!digest) {
      throw new RecoveryContractError(`${name} must be a valid URL with a host.`);
    }
    digests.add(digest);
  }
  return digests;
}

export async function auditRecoveryIsolation({
  environment = process.env,
  projects = Object.keys(PROJECT_ID_VARIABLES),
  request = globalThis.fetch
} = {}) {
  const recoveryDigests = readRecoveryEndpointDigests(environment);
  const token = environment.VERCEL_TOKEN?.trim();
  if (!token) {
    throw new RecoveryContractError("VERCEL_TOKEN is required to audit recovery isolation.");
  }
  const teamId = environment.VERCEL_ORG_ID?.trim() ?? "";
  const reports = [];

  for (const project of projects) {
    const projectIdVariable = PROJECT_ID_VARIABLES[project];
    const projectId = environment[projectIdVariable]?.trim();
    if (!projectId) {
      throw new RecoveryContractError(
        `${projectIdVariable} is required to audit recovery isolation.`
      );
    }
    const entries = await fetchProjectEnvironment({
      decryptKeys: new Set(URL_BEARING_VARIABLES),
      projectId,
      request,
      teamId,
      token
    });
    reports.push(evaluateRecoveryIsolation({ entries, project, recoveryDigests }));
  }

  return reports;
}

export function parseRecoveryContractArguments(argv) {
  const options = { mode: "sources" };
  for (const argument of argv) {
    if (argument === "--sources") {
      options.mode = "sources";
      continue;
    }
    if (argument === "--hosted") {
      options.mode = "hosted";
      continue;
    }
    throw new RecoveryContractError(`Unsupported argument ${argument}.`);
  }
  return options;
}

async function run() {
  const options = parseRecoveryContractArguments(process.argv.slice(2));

  if (options.mode === "sources") {
    const result = validateRecoveryContractSources();
    if (result.violations.length > 0) {
      console.error(result.violations.join("\n"));
      process.exitCode = 1;
      return;
    }
    console.log(
      `Recovery contract sources aligned: evidence version ${result.evidenceVersion}, ` +
        `${result.drills} recorded drill${result.drills === 1 ? "" : "s"}, ` +
        `${result.proven ? "current evidence recorded" : "no current evidence recorded yet"}` +
        `${result.teardownPending ? ", teardown still pending" : ""}.`
    );
    return;
  }

  const reports = await auditRecoveryIsolation();
  const violations = reports.flatMap((report) =>
    report.violations.map((violation) => `${report.project}: ${violation}`)
  );
  if (violations.length > 0) {
    console.error(violations.join("\n"));
    process.exitCode = 1;
    return;
  }
  for (const report of reports) {
    console.log(`${report.project}: ${report.compared} hosted endpoints compared.`);
  }
  console.log(
    "Recovery data-plane isolation audit passed: no hosted database or Auth URL resolves to the recovery endpoint."
  );
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  run().catch((error) => {
    console.error(error instanceof Error ? error.message : "Unknown recovery contract error.");
    process.exitCode = 1;
  });
}
