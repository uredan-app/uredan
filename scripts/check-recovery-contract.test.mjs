import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  auditRecoveryIsolation,
  evaluateRecoveryIsolation,
  parseRecoveryContractArguments,
  parseRecoveryDrillLedger,
  readRecoveryEndpointDigests,
  RECOVERY_DRILL_VARIABLES,
  RecoveryContractError,
  validateRecoveryContractSources
} from "./check-recovery-contract.mjs";

const RECOVERY_URL = "postgresql://drill:secret@ep-recovery-42.us-east-2.aws.neon.tech/uredan";
const PRODUCTION_URL = "postgresql://app:secret@ep-production-7.us-east-2.aws.neon.tech/uredan";
const recoveryDigest = createHash("sha256")
  .update("ep-recovery-42.us-east-2.aws.neon.tech")
  .digest("hex");

const FACTS = [
  ["Neon project region", "One AWS US East region.", "`endpoint.regionLabel` in drill evidence."],
  ["Postgres version", "PostgreSQL 17.", "`postgres.majorVersion` in drill evidence."],
  ["Connection pooling", "Direct endpoint only.", "`endpoint.pooled` is `false`."],
  ["History retention", "At least seven days.", "Read from Neon during the drill."],
  ["Point-in-time recovery", "Any point in the window.", "The restore point column."],
  ["Recovery point objective", "Zero inside the window.", "Recorded per drill."],
  ["Recovery time objective", "Four hours.", "Recorded per drill."]
];

const LEDGER_HEADER = [
  "| Drill date | Restore point (UTC) | Evidence version | Evidence digest | Verdict | Teardown |",
  "| ---------- | ------------------- | ---------------- | --------------- | ------- | -------- |"
];

function ledgerRow({
  date = "2026-08-20",
  restorePoint = "2026-08-19T04:00:00Z",
  version = "1",
  digest = "a".repeat(64),
  verdict = "pass",
  teardown = "complete"
} = {}) {
  return `| ${date} | ${restorePoint} | ${version} | ${digest} | ${verdict} | ${teardown} |`;
}

function recoveryDocument({ facts = FACTS, ledgerRows = [], sections } = {}) {
  const factsTable = [
    "| Fact | Contract | Evidence |",
    "| ---- | -------- | -------- |",
    ...facts.map((row) => `| ${row.join(" | ")} |`)
  ];
  const body = sections ?? [
    "## Recovery facts",
    "",
    ...factsTable,
    "",
    "## Isolation",
    "",
    `Drill variables ${RECOVERY_DRILL_VARIABLES.join(" and ")} stay out of hosted scopes.`,
    "",
    "## Drill procedure",
    "",
    "## Drill ledger",
    "",
    ...LEDGER_HEADER,
    ...ledgerRows,
    "",
    "## Backup deletion limits",
    "",
    "## Secret rotation after a restore",
    "",
    "## Incident ownership",
    ""
  ];
  return ["# Data recovery", "", ...body].join("\n");
}

function fixture({
  ciMajor = "17",
  ciImage,
  document = recoveryDocument(),
  envExample = "DATABASE_URL=postgresql://postgres:postgres@localhost:5432/uredan\n",
  evidenceVersion = "1",
  postgresMajor = "17",
  deployment = "See [recovery](./recovery.md).",
  security = "See [docs/recovery.md](docs/recovery.md)."
} = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "uredan-recovery-"));
  mkdirSync(path.join(root, "docs"), { recursive: true });
  mkdirSync(path.join(root, "packages", "db", "scripts"), { recursive: true });
  mkdirSync(path.join(root, ".github", "workflows"), { recursive: true });
  writeFileSync(path.join(root, "docs", "recovery.md"), document);
  writeFileSync(path.join(root, "docs", "deployment.md"), deployment);
  writeFileSync(path.join(root, "SECURITY.md"), security);
  writeFileSync(path.join(root, ".env.example"), envExample);
  writeFileSync(
    path.join(root, "packages", "db", "scripts", "verify-recovery-drill.mjs"),
    [
      `export const RECOVERY_EVIDENCE_VERSION = ${evidenceVersion};`,
      `export const RECOVERY_POSTGRES_MAJOR_VERSION = ${postgresMajor};`,
      ""
    ].join("\n")
  );
  writeFileSync(
    path.join(root, ".github", "workflows", "ci.yml"),
    `jobs:\n  database:\n    services:\n      postgres:\n        image: ${ciImage ?? `postgres:${ciMajor}-alpine`}\n`
  );
  return root;
}

function hostedEntry(key, target, value) {
  return { key, target: Array.isArray(target) ? target : [target], type: "encrypted", value };
}

function isolationReport(entries) {
  return evaluateRecoveryIsolation({
    entries,
    project: "app",
    recoveryDigests: new Set([recoveryDigest])
  });
}

describe("recovery contract sources", () => {
  it.each([
    `postgres:17-alpine@sha256:${"a".repeat(64)}`,
    `public.ecr.aws/docker/library/postgres:17-alpine@sha256:${"a".repeat(64)}`
  ])("retains major-version validation for the pinned official image %s", (ciImage) => {
    expect(validateRecoveryContractSources(fixture({ ciImage })).violations).toEqual([]);
  });

  it.each([
    `public.ecr.aws/other/library/postgres:17-alpine@sha256:${"a".repeat(64)}`,
    `evil.public.ecr.aws/docker/library/postgres:17-alpine@sha256:${"a".repeat(64)}`,
    "public.ecr.aws/docker/library/postgres:17-alpine@sha256:invalid",
    `public.ecr.aws/docker/library/postgres:17-alpine@sha256:${"a".repeat(64)}-suffix`
  ])("rejects an unrecognized image or malformed pin %s", (ciImage) => {
    expect(validateRecoveryContractSources(fixture({ ciImage })).violations).toContain(
      "The CI workflow no longer pins a PostgreSQL service image major version."
    );
  });

  it("rejects a major-version mismatch on the official mirror", () => {
    const ciImage = `public.ecr.aws/docker/library/postgres:16-alpine@sha256:${"a".repeat(64)}`;
    expect(validateRecoveryContractSources(fixture({ ciImage })).violations).toContain(
      "The recovery contract requires PostgreSQL 17 but CI validates migrations against PostgreSQL 16."
    );
  });

  it("keeps the checked-in document, drill script, CI image, and ledger aligned", () => {
    const result = validateRecoveryContractSources();

    expect(result.violations).toEqual([]);
    expect(result.evidenceVersion).toBeGreaterThanOrEqual(1);
  });

  it("accepts a recorded drill and reports current evidence", () => {
    const root = fixture({ document: recoveryDocument({ ledgerRows: [ledgerRow()] }) });
    const result = validateRecoveryContractSources(root);

    expect(result.violations).toEqual([]);
    expect(result).toMatchObject({ drills: 1, proven: true, teardownPending: false });
  });

  it("reports an empty ledger as unproven without failing the check", () => {
    const result = validateRecoveryContractSources(fixture());

    expect(result.violations).toEqual([]);
    expect(result).toMatchObject({ drills: 0, proven: false });
  });

  it("records a failed setup without claiming database verification", () => {
    const root = fixture({
      document: recoveryDocument({ ledgerRows: [ledgerRow({ version: "0", verdict: "fail" })] })
    });

    expect(validateRecoveryContractSources(root)).toMatchObject({
      drills: 1,
      proven: false,
      teardownPending: false,
      violations: []
    });
  });

  it("refuses a passing receipt for a setup that never reached verification", () => {
    const root = fixture({
      document: recoveryDocument({ ledgerRows: [ledgerRow({ version: "0" })] })
    });

    expect(validateRecoveryContractSources(root).violations).toContain(
      "docs/recovery.md drill ledger row 1 uses setup-failure evidence version 0 with a non-failing verdict."
    );
  });

  it("reports pending teardown", () => {
    const root = fixture({
      document: recoveryDocument({ ledgerRows: [ledgerRow({ teardown: "pending" })] })
    });

    expect(validateRecoveryContractSources(root).teardownPending).toBe(true);
  });

  it("rejects anything but a date, restore point, version, digest, verdict, and teardown", () => {
    const root = fixture({
      document: recoveryDocument({
        ledgerRows: [
          ledgerRow({ digest: "restored 412 tasks for owner ada@example.test" }),
          ledgerRow({ date: "2026-08-21", verdict: "mostly fine", digest: "b".repeat(64) })
        ]
      })
    });

    expect(validateRecoveryContractSources(root).violations).toEqual([
      "docs/recovery.md drill ledger row 1 records an unusable Evidence digest; recovery evidence carries only dates, versions, digests, and verdicts.",
      "docs/recovery.md drill ledger row 2 records an unusable Verdict; recovery evidence carries only dates, versions, digests, and verdicts."
    ]);
  });

  it("rejects an evidence version the drill script cannot produce", () => {
    const root = fixture({
      document: recoveryDocument({ ledgerRows: [ledgerRow({ version: "2" })] })
    });

    expect(validateRecoveryContractSources(root).violations).toEqual([
      "docs/recovery.md drill ledger row 1 claims an evidence version the drill script cannot produce."
    ]);
  });

  it("rejects a repeated digest and an out-of-order drill", () => {
    const root = fixture({
      document: recoveryDocument({
        ledgerRows: [ledgerRow({ date: "2026-08-20" }), ledgerRow({ date: "2026-08-19" })]
      })
    });

    expect(validateRecoveryContractSources(root).violations).toEqual([
      "docs/recovery.md drill ledger row 2 repeats an earlier evidence digest.",
      "docs/recovery.md drill ledger row 2 is older than the row above it."
    ]);
  });

  it("requires every recovery fact exactly once with a contract and evidence", () => {
    const root = fixture({
      document: recoveryDocument({
        facts: [
          ...FACTS.filter((row) => row[0] !== "History retention"),
          ["Recovery time objective", "Four hours.", "Recorded per drill."],
          ["Connection pooling", "Direct endpoint only.", ""]
        ]
      })
    });
    const violations = validateRecoveryContractSources(root).violations;

    expect(violations).toContain(
      "docs/recovery.md must record the History retention fact exactly once in the recovery facts table."
    );
    expect(violations).toContain(
      "docs/recovery.md must record the Connection pooling fact exactly once in the recovery facts table."
    );
    expect(violations).toContain(
      "docs/recovery.md must record the Recovery time objective fact exactly once in the recovery facts table."
    );
  });

  it("requires a contract and evidence for a recorded fact", () => {
    const root = fixture({
      document: recoveryDocument({
        facts: FACTS.map((row) =>
          row[0] === "Recovery point objective" ? [row[0], row[1], ""] : row
        )
      })
    });

    expect(validateRecoveryContractSources(root).violations).toEqual([
      "docs/recovery.md leaves the Recovery point objective fact without a contract or evidence."
    ]);
  });

  it("requires every recovery section", () => {
    const root = fixture({
      document: recoveryDocument({ sections: ["## Recovery facts", ""] })
    });
    const violations = validateRecoveryContractSources(root).violations;

    expect(violations).toContain("docs/recovery.md is missing the ## Incident ownership section.");
    expect(violations).toContain("docs/recovery.md is missing the ## Drill ledger section.");
  });

  it("keeps the drill Postgres version, the document, and the CI service image in agreement", () => {
    expect(validateRecoveryContractSources(fixture({ ciMajor: "16" })).violations).toContain(
      "The recovery contract requires PostgreSQL 17 but CI validates migrations against PostgreSQL 16."
    );
    expect(validateRecoveryContractSources(fixture({ postgresMajor: "18" })).violations).toContain(
      "docs/recovery.md must record PostgreSQL 18 as the required recovery Postgres version."
    );
  });

  it("keeps drill variables out of .env.example and inside the document", () => {
    const root = fixture({
      envExample: "UREDAN_RECOVERY_DATABASE_URL_UNPOOLED=postgresql://localhost:5432/uredan\n",
      document: recoveryDocument({
        sections: [
          "## Recovery facts",
          "",
          "| Fact | Contract | Evidence |",
          "| ---- | -------- | -------- |",
          ...FACTS.map((row) => `| ${row.join(" | ")} |`),
          "",
          "## Isolation",
          "## Drill procedure",
          "## Drill ledger",
          "",
          ...LEDGER_HEADER,
          "",
          "## Backup deletion limits",
          "## Secret rotation after a restore",
          "## Incident ownership",
          ""
        ]
      })
    });
    const violations = validateRecoveryContractSources(root).violations;

    expect(violations).toContain(
      "UREDAN_RECOVERY_DATABASE_URL_UNPOOLED is a drill-time operator variable and must never be declared in .env.example or a hosted environment."
    );
    expect(violations).toContain(
      "docs/recovery.md must document the UREDAN_RECOVERY_AUTH_BASE_URL drill variable."
    );
  });

  it("requires the deployment guide and security policy to keep linking the contract", () => {
    const root = fixture({ deployment: "No link here.", security: "No link here." });

    expect(validateRecoveryContractSources(root).violations).toEqual([
      "docs/deployment.md must link the recovery contract in docs/recovery.md.",
      "SECURITY.md must link the recovery contract in docs/recovery.md."
    ]);
  });

  it("reads only dates, versions, digests, and verdicts out of the ledger", () => {
    const ledger = parseRecoveryDrillLedger(
      recoveryDocument({ ledgerRows: [ledgerRow(), ledgerRow({ date: "2026-11-02" })] })
    );

    expect(ledger.header).toEqual([
      "Drill date",
      "Restore point (UTC)",
      "Evidence version",
      "Evidence digest",
      "Verdict",
      "Teardown"
    ]);
    expect(ledger.rows).toHaveLength(2);
  });
});

describe("recovery isolation audit", () => {
  it("accepts hosted endpoints that never reach the recovery project", () => {
    const report = isolationReport([
      hostedEntry("DATABASE_URL", "production", PRODUCTION_URL),
      hostedEntry(
        "DATABASE_URL_UNPOOLED",
        "preview",
        "postgresql://app:secret@ep-development-9.us-east-2.aws.neon.tech/uredan"
      ),
      hostedEntry("NEON_AUTH_BASE_URL", ["production"], "https://auth.uredan.example"),
      hostedEntry("CRON_SECRET", "production", "unrelated")
    ]);

    expect(report.violations).toEqual([]);
    expect(report.compared).toBe(3);
  });

  it("rejects a hosted variable that resolves to the recovery endpoint through the pooler", () => {
    const report = isolationReport([
      hostedEntry(
        "DATABASE_URL",
        "preview",
        "postgresql://app:secret@ep-recovery-42-pooler.us-east-2.aws.neon.tech/uredan"
      )
    ]);

    expect(report.violations).toEqual([
      "DATABASE_URL in preview resolves to the recovery endpoint used by the drill."
    ]);
    for (const violation of report.violations) {
      expect(violation).not.toContain("ep-recovery-42");
      expect(violation).not.toContain("secret");
    }
  });

  it("rejects any hosted drill credential by name", () => {
    const report = isolationReport([
      hostedEntry(
        "UREDAN_RECOVERY_DATABASE_URL_UNPOOLED",
        ["preview", "development"],
        PRODUCTION_URL
      )
    ]);

    expect(report.violations).toEqual([
      "UREDAN_RECOVERY_DATABASE_URL_UNPOOLED is attached to preview/development; recovery drill credentials must never live in a hosted environment."
    ]);
  });

  it("fails closed when a hosted database value cannot be read", () => {
    const report = isolationReport([
      { key: "DATABASE_URL", target: ["production"], type: "sensitive" },
      hostedEntry("DATABASE_URL_UNPOOLED", "preview", "not-a-url")
    ]);

    expect(report.violations).toEqual([
      "Recovery isolation could not be proven for DATABASE_URL in production, DATABASE_URL_UNPOOLED in preview; keep these entries readable by the audit."
    ]);
    expect(report.compared).toBe(0);
  });

  it("requires a recovery endpoint before auditing", () => {
    expect(() => readRecoveryEndpointDigests({})).toThrow(RecoveryContractError);
    expect(() =>
      readRecoveryEndpointDigests({ UREDAN_RECOVERY_DATABASE_URL_UNPOOLED: "not-a-url" })
    ).toThrow("UREDAN_RECOVERY_DATABASE_URL_UNPOOLED must be a valid URL with a host.");
    expect(
      readRecoveryEndpointDigests({
        UREDAN_RECOVERY_DATABASE_URL_UNPOOLED: RECOVERY_URL,
        UREDAN_RECOVERY_AUTH_BASE_URL: "https://recovery-auth.example"
      }).size
    ).toBe(2);
  });

  it("audits both Vercel projects without putting a token in the query", async () => {
    const requested = [];
    const request = async (url, init) => {
      requested.push({ authorization: init.headers.Authorization, url });
      return {
        ok: true,
        json: async () => ({
          envs: [hostedEntry("DATABASE_URL", "production", PRODUCTION_URL)],
          pagination: { next: null }
        })
      };
    };

    const reports = await auditRecoveryIsolation({
      environment: {
        UREDAN_RECOVERY_DATABASE_URL_UNPOOLED: RECOVERY_URL,
        VERCEL_APP_PROJECT_ID: "prj_app",
        VERCEL_ORG_ID: "team_uredan",
        VERCEL_TOKEN: "vercel-token",
        VERCEL_WEB_PROJECT_ID: "prj_web"
      },
      request
    });

    expect(reports.map((report) => report.project)).toEqual(["app", "web"]);
    expect(reports.flatMap((report) => report.violations)).toEqual([]);
    for (const call of requested) {
      expect(call.authorization).toBe("Bearer vercel-token");
      expect(call.url).not.toContain("vercel-token");
    }
  });

  it("requires credentials before reading a hosted inventory", async () => {
    await expect(
      auditRecoveryIsolation({
        environment: { UREDAN_RECOVERY_DATABASE_URL_UNPOOLED: RECOVERY_URL }
      })
    ).rejects.toThrow("VERCEL_TOKEN is required to audit recovery isolation.");
    await expect(
      auditRecoveryIsolation({
        environment: {
          UREDAN_RECOVERY_DATABASE_URL_UNPOOLED: RECOVERY_URL,
          VERCEL_TOKEN: "vercel-token"
        }
      })
    ).rejects.toThrow("VERCEL_APP_PROJECT_ID is required to audit recovery isolation.");
  });
});

describe("command line", () => {
  it("defaults to the offline source check", () => {
    expect(parseRecoveryContractArguments([])).toEqual({ mode: "sources" });
    expect(parseRecoveryContractArguments(["--hosted"])).toEqual({ mode: "hosted" });
    expect(() => parseRecoveryContractArguments(["--everything"])).toThrow(RecoveryContractError);
  });
});
