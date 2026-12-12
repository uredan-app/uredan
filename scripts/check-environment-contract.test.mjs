import { createECDH } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  ALL_TARGETS,
  auditHostedEnvironments,
  EnvironmentContractError,
  evaluateEnvironmentInventory,
  parseEnvironmentContractArguments,
  readExamplePlaceholders,
  SYNC_MUTATION_SWITCH_KINDS,
  validateContractSources
} from "./check-environment-contract.mjs";

const placeholders = readExamplePlaceholders();

function vapidPair(seed) {
  const exchange = createECDH("prime256v1");
  exchange.setPrivateKey(Buffer.alloc(32, seed));
  return {
    publicKey: exchange.getPublicKey().toString("base64url"),
    privateKey: exchange.getPrivateKey().toString("base64url")
  };
}

const productionPush = vapidPair(11);
const previewPush = vapidPair(23);

function compliantApp() {
  return {
    shared: {
      NEXT_PUBLIC_APP_URL: "https://app.uredan.com",
      NEXT_PUBLIC_WEB_URL: "https://uredan.com",
      UREDAN_AUTH_MODE: "live",
      UREDAN_WEB_PUSH_ENABLED: "true",
      WEB_PUSH_VAPID_SUBJECT: "mailto:notifications@uredan.com"
    },
    production: {
      DATABASE_URL: "postgresql://app:production@production.neon.tech/uredan",
      DATABASE_URL_UNPOOLED: "postgresql://app:production@production-direct.neon.tech/uredan",
      NEON_AUTH_BASE_URL: "https://production.neonauth.example",
      UREDAN_ACCOUNT_DELETION_NEON_PROJECT_ID: "lively-firefly-04728120",
      UREDAN_ACCOUNT_DELETION_NEON_API_KEY: "production-project-scoped-deletion-key-000000",

      UREDAN_TASK_SUGGESTIONS_AI_GATEWAY_API_KEY: "ai_gateway_production_task_suggestions",
      NEON_AUTH_COOKIE_SECRET: "production-cookie-secret-000000000000",
      RATE_LIMIT_SECRET: "production-rate-limit-secret-0000000",
      CRON_SECRET: "production-cron-secret-000000000000000",
      BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_production_store",
      UREDAN_REMINDER_DELIVERY_SCHEDULED: "true",
      UREDAN_REMINDER_DELIVERY_MANUAL: "false",
      WEB_PUSH_VAPID_PUBLIC_KEY: productionPush.publicKey,
      WEB_PUSH_VAPID_PRIVATE_KEY: productionPush.privateKey
    },
    preview: {
      DATABASE_URL: "postgresql://app:preview@development.neon.tech/uredan",
      DATABASE_URL_UNPOOLED: "postgresql://app:preview@development-direct.neon.tech/uredan",
      NEON_AUTH_BASE_URL: "https://development.neonauth.example",
      UREDAN_ACCOUNT_DELETION_NEON_PROJECT_ID: "synthetic-project-00000000",
      UREDAN_ACCOUNT_DELETION_NEON_API_KEY: "nonproduction-project-scoped-deletion-key-0000",

      NEON_AUTH_COOKIE_SECRET: "preview-cookie-secret-00000000000000",
      RATE_LIMIT_SECRET: "preview-rate-limit-secret-00000000000",
      CRON_SECRET: "preview-cron-secret-0000000000000000000",
      BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_nonproduction_store",
      UREDAN_REMINDER_DELIVERY_SCHEDULED: "false",
      UREDAN_REMINDER_DELIVERY_MANUAL: "true",
      WEB_PUSH_VAPID_PUBLIC_KEY: previewPush.publicKey,
      WEB_PUSH_VAPID_PRIVATE_KEY: previewPush.privateKey
    }
  };
}

function entriesFrom({ shared = {}, production = {}, preview = {}, development = {} }) {
  const entries = [];
  const push = (target, values) => {
    for (const [key, value] of Object.entries(values)) {
      entries.push(
        typeof value === "object" && value !== null
          ? { key, target, type: "encrypted", ...value }
          : { key, target, type: "encrypted", value }
      );
    }
  };
  push([...ALL_TARGETS], shared);
  push(["production"], production);
  push(["preview"], preview);
  push(["development"], development);
  return entries;
}

function evaluateApp(inventory) {
  return evaluateEnvironmentInventory({
    project: "app",
    entries: entriesFrom(inventory),
    placeholders
  });
}

describe("hosted environment contract", () => {
  it("requires the Linear platform, isolated credentials, cohort and independent create gate", () => {
    const inventory = compliantApp();
    inventory.production.UREDAN_LINEAR_ISSUE_CREATE_ENABLED = "true";
    expect(evaluateApp(inventory).violations).toContain(
      "UREDAN_LINEAR_ENABLED must be true in production while issue creation is enabled."
    );
    inventory.production.UREDAN_LINEAR_ENABLED = "true";
    const violations = evaluateApp(inventory).violations;
    expect(violations).toContain(
      "UREDAN_WORK_SOURCES_ENABLED must be true in production while Linear is enabled."
    );
    for (const name of [
      "UREDAN_LINEAR_MODE",
      "UREDAN_LINEAR_ROLLOUT_OWNER_IDS",
      "LINEAR_OAUTH_CLIENT_ID",
      "LINEAR_OAUTH_CLIENT_SECRET",
      "UREDAN_LINEAR_CREDENTIAL_ACTIVE_KEY",
      "UREDAN_LINEAR_CREDENTIAL_KEYS",
      "UREDAN_LINEAR_IDENTITY_ACTIVE_KEY",
      "UREDAN_LINEAR_IDENTITY_KEYS"
    ])
      expect(violations).toContain(`${name} is required in production while Linear is enabled.`);
  });

  it("accepts a fully isolated production and preview configuration", () => {
    const report = evaluateApp(compliantApp());

    expect(report.violations).toEqual([]);
    expect(report.project).toBe("uredan-app");
    expect(report.distinctnessProofs).toBeGreaterThanOrEqual(8);
    expect(report.unverified).toEqual([]);
  });

  it("rejects production mock auth", () => {
    const inventory = compliantApp();
    inventory.shared.UREDAN_AUTH_MODE = undefined;
    delete inventory.shared.UREDAN_AUTH_MODE;
    inventory.production.UREDAN_AUTH_MODE = "mock";
    inventory.preview.UREDAN_AUTH_MODE = "live";

    expect(evaluateApp(inventory).violations).toEqual([
      "UREDAN_AUTH_MODE must not select a mock or test mode in production; deployed environments require a configured provider."
    ]);
  });
});

describe("secret isolation", () => {
  it("proves cookie and rate-limit secrets are distinct without disclosing them", () => {
    const inventory = compliantApp();
    inventory.preview.NEON_AUTH_COOKIE_SECRET = inventory.production.NEON_AUTH_COOKIE_SECRET;
    inventory.preview.RATE_LIMIT_SECRET = inventory.production.RATE_LIMIT_SECRET;
    const report = evaluateApp(inventory);

    expect(report.violations).toEqual([
      "NEON_AUTH_COOKIE_SECRET must use separate production and preview values on uredan-app.",
      "RATE_LIMIT_SECRET must use separate production and preview values on uredan-app."
    ]);
    for (const violation of report.violations) {
      expect(violation).not.toContain(inventory.production.NEON_AUTH_COOKIE_SECRET);
      expect(violation).not.toContain(inventory.production.RATE_LIMIT_SECRET);
    }
  });

  it("refuses to assume isolation when a required secret cannot be read", () => {
    const inventory = compliantApp();
    inventory.production.NEON_AUTH_COOKIE_SECRET = { type: "sensitive", value: undefined };

    expect(evaluateApp(inventory).violations).toEqual([
      "NEON_AUTH_COOKIE_SECRET cannot be proven distinct between production and preview; the audit requires a readable value in both."
    ]);
  });

  it("keeps account deletion credentials readable, distinct and scoped to pinned projects", () => {
    const inventory = compliantApp();
    inventory.preview.UREDAN_ACCOUNT_DELETION_NEON_API_KEY =
      inventory.production.UREDAN_ACCOUNT_DELETION_NEON_API_KEY;
    inventory.preview.UREDAN_ACCOUNT_DELETION_NEON_PROJECT_ID =
      inventory.production.UREDAN_ACCOUNT_DELETION_NEON_PROJECT_ID;
    const report = evaluateApp(inventory);
    expect(
      report.violations.some(
        (message) =>
          message.includes("UREDAN_ACCOUNT_DELETION_NEON_PROJECT_ID") && message.includes("preview")
      )
    ).toBe(true);
    expect(report.violations).toContain(
      "UREDAN_ACCOUNT_DELETION_NEON_API_KEY must use separate production and preview values on uredan-app."
    );
    expect(JSON.stringify(report)).not.toContain(
      inventory.production.UREDAN_ACCOUNT_DELETION_NEON_API_KEY
    );
    const unreadable = compliantApp();
    unreadable.production.UREDAN_ACCOUNT_DELETION_NEON_API_KEY = {
      type: "sensitive",
      value: undefined
    };
    expect(evaluateApp(unreadable).violations).toContain(
      "UREDAN_ACCOUNT_DELETION_NEON_API_KEY cannot be proven distinct between production and preview; the audit requires a readable value in both."
    );
  });

  it("rejects one entry shared between production and nonproduction targets", () => {
    const inventory = compliantApp();
    delete inventory.production.CRON_SECRET;
    delete inventory.preview.CRON_SECRET;
    inventory.shared.CRON_SECRET = "one-secret-reused-in-every-environment";

    expect(evaluateApp(inventory).violations).toEqual([
      "CRON_SECRET must not share one Vercel entry between Production and nonproduction targets.",
      "CRON_SECRET must use separate production and preview values on uredan-app.",
      "CRON_SECRET must use separate production and development values on uredan-app."
    ]);
  });

  it("rejects hosted reuse of a checked-in placeholder", () => {
    const inventory = compliantApp();
    inventory.production.UREDAN_WORK_SOURCES_CREDENTIAL_KEYS = placeholders.get(
      "UREDAN_WORK_SOURCES_CREDENTIAL_KEYS"
    );

    expect(evaluateApp(inventory).violations).toEqual([
      "UREDAN_WORK_SOURCES_CREDENTIAL_KEYS reuses the checked-in .env.example placeholder in production; replace it with an environment-specific value."
    ]);
  });

  it("never repeats a configured secret in its findings", () => {
    const inventory = compliantApp();
    inventory.production.DATABASE_URL = "postgres-not-a-url";
    inventory.production.GITHUB_APP_PRIVATE_KEY =
      "not-a-pem-private-key-value-000000000000000000000000000000";
    inventory.production.NEON_AUTH_COOKIE_SECRET = "short";
    const report = evaluateApp(inventory);

    expect(report.violations.length).toBeGreaterThan(0);
    for (const violation of report.violations) {
      expect(violation).not.toContain("postgres-not-a-url");
      expect(violation).not.toContain("not-a-pem-private-key-value");
      expect(violation).not.toContain("short");
    }
  });
});

describe("deployment target scoping", () => {
  it("accepts production without a configured Preview environment", () => {
    const { shared, production } = compliantApp();
    const report = evaluateApp({ production: { ...shared, ...production } });

    expect(report.violations).toEqual([]);
  });

  it("reports missing production database variables", () => {
    const inventory = compliantApp();
    delete inventory.production.DATABASE_URL;

    expect(evaluateApp(inventory).violations).toEqual([
      "DATABASE_URL is missing from the production environment of uredan-app."
    ]);
  });

  it("rejects contradictory duplicate entries and unknown variables", () => {
    const entries = entriesFrom(compliantApp());
    entries.push({
      key: "CRON_SECRET",
      target: ["production"],
      type: "encrypted",
      value: "second"
    });
    entries.push({
      key: "UREDAN_LEGACY_FLAG",
      target: ["production"],
      type: "plain",
      value: "true"
    });
    const report = evaluateEnvironmentInventory({ project: "app", entries, placeholders });

    expect(report.violations).toEqual([
      "CRON_SECRET has more than one production entry on uredan-app; remove the contradictory duplicate.",
      "UREDAN_LEGACY_FLAG is configured on uredan-app but is not part of the hosted environment contract."
    ]);
  });

  it("ignores branch-scoped Preview entries as deployment-time overrides", () => {
    const entries = entriesFrom(compliantApp());
    entries.push({
      key: "DATABASE_URL",
      target: ["preview"],
      type: "encrypted",
      gitBranch: "feat/example",
      value: "postgresql://app:branch@branch.neon.tech/uredan"
    });
    const report = evaluateEnvironmentInventory({ project: "app", entries, placeholders });

    expect(report.violations).toEqual([]);
    expect(report.branchScoped).toBe(1);
  });

  it("keeps server-only variables off the public website project", () => {
    const report = evaluateEnvironmentInventory({
      project: "web",
      entries: entriesFrom({
        shared: {
          NEXT_PUBLIC_APP_URL: "https://app.uredan.com",
          NEXT_PUBLIC_WEB_URL: "https://uredan.com"
        },
        production: { DATABASE_URL: "postgresql://app:production@production.neon.tech/uredan" }
      }),
      placeholders
    });

    expect(report.violations).toEqual([
      "DATABASE_URL is configured on uredan-web but is not part of the hosted environment contract."
    ]);
  });

  const neonStoreAliases = Object.freeze({
    POSTGRES_URL: "postgresql://alias:production-alias-password@production.neon.tech/uredan",
    POSTGRES_URL_NON_POOLING:
      "postgresql://alias:production-alias-password@production-direct.neon.tech/uredan",
    POSTGRES_URL_NO_SSL: "postgres://alias:production-alias-password@production.neon.tech/uredan",
    POSTGRES_PRISMA_URL:
      "postgres://alias:production-alias-password@production.neon.tech/uredan?pgbouncer=true",
    POSTGRES_HOST: "production.neon.tech",
    POSTGRES_USER: "alias",
    POSTGRES_PASSWORD: "production-alias-password",
    POSTGRES_DATABASE: "uredan",
    PGHOST: "production.neon.tech",
    PGHOST_UNPOOLED: "production-direct.neon.tech",
    PGUSER: "alias",
    PGPASSWORD: "production-alias-password",
    PGDATABASE: "uredan",
    NEON_PROJECT_ID: "production-project-00000000",
    NEON_DATA_API_URL: "https://production.data-api.neon.tech/uredan/rest/v1",
    NEON_AI_GATEWAY_BASE_URL: "https://production.ai-gateway.neon.tech/v1",
    NEON_AI_GATEWAY_TOKEN: "production-ai-gateway-token-0000000000",
    VITE_NEON_AUTH_URL: "https://production.neonauth.example/neondb/auth",
    AWS_ENDPOINT_URL_S3: "https://production.storage.example",
    AWS_REGION: "auto",
    AWS_ACCESS_KEY_ID: "production-access-key-id",
    AWS_SECRET_ACCESS_KEY: "production-secret-access-key-000000000000"
  });

  it("accepts the Neon store aliases as optional Production integration records", () => {
    const inventory = compliantApp();
    Object.assign(inventory.production, neonStoreAliases);

    expect(evaluateApp(inventory).violations).toEqual([]);
    expect(evaluateApp(compliantApp()).violations).toEqual([]);
  });

  it("keeps Neon store aliases environment-specific without disclosing credentials", () => {
    const shared = compliantApp();
    Object.assign(shared.production, neonStoreAliases);
    delete shared.production.POSTGRES_PASSWORD;
    shared.shared.POSTGRES_PASSWORD = neonStoreAliases.POSTGRES_PASSWORD;
    expect(evaluateApp(shared).violations).toEqual([
      "POSTGRES_PASSWORD must not share one Vercel entry between Production and nonproduction targets.",
      "POSTGRES_PASSWORD must use separate production and preview values on uredan-app.",
      "POSTGRES_PASSWORD must use separate production and development values on uredan-app."
    ]);

    const reused = compliantApp();
    Object.assign(reused.production, neonStoreAliases);
    reused.preview.PGPASSWORD = neonStoreAliases.PGPASSWORD;
    reused.preview.AWS_SECRET_ACCESS_KEY = neonStoreAliases.AWS_SECRET_ACCESS_KEY;
    const report = evaluateApp(reused);
    expect(report.violations).toEqual([
      "PGPASSWORD must use separate production and preview values on uredan-app.",
      "AWS_SECRET_ACCESS_KEY must use separate production and preview values on uredan-app."
    ]);
    expect(JSON.stringify(report)).not.toContain(neonStoreAliases.PGPASSWORD);
    expect(JSON.stringify(report)).not.toContain(neonStoreAliases.AWS_SECRET_ACCESS_KEY);
  });

  it("keeps Neon store aliases off the public website project", () => {
    const report = evaluateEnvironmentInventory({
      project: "web",
      entries: entriesFrom({
        shared: {
          NEXT_PUBLIC_APP_URL: "https://app.uredan.com",
          NEXT_PUBLIC_WEB_URL: "https://uredan.com"
        },
        production: { POSTGRES_URL: neonStoreAliases.POSTGRES_URL }
      }),
      placeholders
    });

    expect(report.violations).toEqual([
      "POSTGRES_URL is configured on uredan-web but is not part of the hosted environment contract."
    ]);
  });
});

describe("URL and mode formats", () => {
  it("pins the canonical production origins", () => {
    const inventory = compliantApp();
    delete inventory.shared.NEXT_PUBLIC_APP_URL;
    inventory.production.NEXT_PUBLIC_APP_URL = "https://app.uredan.com/planner?tab=today";
    inventory.preview.NEXT_PUBLIC_APP_URL = "http://preview.uredan.com";

    expect(evaluateApp(inventory).violations).toEqual([
      "NEXT_PUBLIC_APP_URL must be exactly https://app.uredan.com in production.",
      "NEXT_PUBLIC_APP_URL must be an absolute HTTPS origin without credentials, path, query, or fragment in production.",
      "NEXT_PUBLIC_APP_URL must be an absolute HTTPS origin without credentials, path, query, or fragment in preview."
    ]);
  });

  it("derives the MCP resource URL from the public application origin", () => {
    const inventory = compliantApp();
    inventory.shared.UREDAN_MCP_ENABLED = "false";
    inventory.production.UREDAN_MCP_RESOURCE_URL = "https://app.uredan.com/api/mcp";

    expect(evaluateApp(inventory).violations).toEqual([
      "UREDAN_MCP_RESOURCE_URL must be exactly the /mcp URL derived from NEXT_PUBLIC_APP_URL in production."
    ]);
  });

  it("requires a dedicated Gateway key for production suggestions without widening MCP", () => {
    const inventory = compliantApp();
    delete inventory.production.UREDAN_TASK_SUGGESTIONS_AI_GATEWAY_API_KEY;

    expect(evaluateApp(inventory).violations).toEqual([
      "UREDAN_TASK_SUGGESTIONS_AI_GATEWAY_API_KEY is missing from the production environment of uredan-app."
    ]);

    inventory.production.UREDAN_TASK_SUGGESTIONS_AI_GATEWAY_API_KEY =
      "ai_gateway_production_task_suggestions";

    expect(evaluateApp(inventory).violations).toEqual([]);
  });

  it("rejects production MCP without an explicit protected owner cohort", () => {
    const inventory = compliantApp();
    inventory.production.UREDAN_MCP_ENABLED = "true";
    inventory.production.UREDAN_MCP_AUTH_MODE = "workos";
    inventory.production.UREDAN_MCP_RESOURCE_URL = "https://app.uredan.com/mcp";
    inventory.production.WORKOS_API_KEY = "sk_protected_value";
    inventory.production.WORKOS_AUTHKIT_DOMAIN = "https://auth.uredan.com";
    inventory.production.WORKOS_MCP_INTROSPECTION_CLIENT_ID = "client_protected";
    inventory.production.WORKOS_MCP_INTROSPECTION_CLIENT_SECRET = "secret_protected";

    expect(evaluateApp(inventory).violations).toEqual([
      "Production MCP requires UREDAN_MCP_ROLLOUT_OWNER_IDS."
    ]);

    inventory.production.UREDAN_GOOGLE_CALENDAR_ROLLOUT_OWNER_IDS =
      "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6";

    expect(evaluateApp(inventory).violations).toEqual([
      "Production MCP requires UREDAN_MCP_ROLLOUT_OWNER_IDS."
    ]);
  });

  it("requires the full WorkOS set once MCP is enabled in production", () => {
    const inventory = compliantApp();
    inventory.production.UREDAN_MCP_ENABLED = "true";
    inventory.production.UREDAN_MCP_ROLLOUT_OWNER_IDS = "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6";

    expect(evaluateApp(inventory).violations).toEqual([
      "UREDAN_MCP_AUTH_MODE is required in production while UREDAN_MCP_ENABLED is true.",
      "UREDAN_MCP_RESOURCE_URL is required in production while UREDAN_MCP_ENABLED is true.",
      "WORKOS_API_KEY is required in production while UREDAN_MCP_ENABLED is true.",
      "WORKOS_AUTHKIT_DOMAIN is required in production while UREDAN_MCP_ENABLED is true.",
      "WORKOS_MCP_INTROSPECTION_CLIENT_ID is required in production while UREDAN_MCP_ENABLED is true.",
      "WORKOS_MCP_INTROSPECTION_CLIENT_SECRET is required in production while UREDAN_MCP_ENABLED is true."
    ]);
  });

  it("allows nonproduction without an AI credential and rejects the retired flag", () => {
    const inventory = compliantApp();
    expect(evaluateApp(inventory).violations).toEqual([]);
    inventory.preview.UREDAN_AI_TASK_SUGGESTIONS_ENABLED = "false";
    expect(evaluateApp(inventory).violations).toEqual([
      "UREDAN_AI_TASK_SUGGESTIONS_ENABLED is configured on uredan-app but is not part of the hosted environment contract."
    ]);
  });

  it("accepts only known, distinct offline entity kinds", () => {
    const inventory = compliantApp();
    inventory.production.UREDAN_SYNC_ENTITY_KINDS = "";
    inventory.preview.UREDAN_SYNC_ENTITY_KINDS = "list,label";
    expect(evaluateApp(inventory).violations).toEqual([]);

    inventory.production.UREDAN_SYNC_ENTITY_KINDS = "list,lists";
    inventory.preview.UREDAN_SYNC_ENTITY_KINDS = "label,label";
    const message = (target) =>
      `UREDAN_SYNC_ENTITY_KINDS must be empty or a comma-separated list of distinct entity kinds (list, label, saved-view, planner-preferences, trashed-task, attachment, status-catalog) without spaces in ${target}.`;
    expect(evaluateApp(inventory).violations).toEqual([message("production"), message("preview")]);
  });

  it("accepts only switchable, distinct offline mutation kinds", () => {
    const inventory = compliantApp();
    inventory.production.UREDAN_SYNC_MUTATION_KINDS = "";
    inventory.preview.UREDAN_SYNC_MUTATION_KINDS = "set-status,set-list-labels";
    expect(evaluateApp(inventory).violations).toEqual([]);

    // Each Track D checklist kind is switched on on its own.
    inventory.production.UREDAN_SYNC_MUTATION_KINDS = "checklist-add,split-duration";
    expect(evaluateApp(inventory).violations).toEqual([]);

    // Revision-2 kinds are always on and never listed, and a kind is listed once.
    inventory.production.UREDAN_SYNC_MUTATION_KINDS = "patch";
    inventory.preview.UREDAN_SYNC_MUTATION_KINDS = "checklist-add,checklist-add";
    const message = (target) =>
      `UREDAN_SYNC_MUTATION_KINDS must be empty or a comma-separated list of distinct switchable mutation kinds (${SYNC_MUTATION_SWITCH_KINDS.join(", ")}) without spaces in ${target}.`;
    expect(evaluateApp(inventory).violations).toEqual([message("production"), message("preview")]);
  });

  it("rejects a deployed mock provider mode", () => {
    const inventory = compliantApp();
    inventory.preview.UREDAN_GITHUB_MODE = "mock";

    expect(evaluateApp(inventory).violations).toEqual([
      "UREDAN_GITHUB_MODE must not select a mock or test mode in preview; deployed environments require a configured provider."
    ]);
  });

  it("requires provider credentials and a platform flag before a provider is enabled", () => {
    const inventory = compliantApp();
    inventory.production.UREDAN_GITHUB_ENABLED = "true";
    inventory.production.UREDAN_GITHUB_MODE = "live";

    expect(evaluateApp(inventory).violations).toEqual([
      "UREDAN_WORK_SOURCES_ENABLED must be true in production while UREDAN_GITHUB_ENABLED is true.",
      "GITHUB_APP_ID is required in production while UREDAN_GITHUB_ENABLED is true.",
      "GITHUB_APP_SLUG is required in production while UREDAN_GITHUB_ENABLED is true.",
      "GITHUB_APP_CLIENT_ID is required in production while UREDAN_GITHUB_ENABLED is true.",
      "GITHUB_APP_CLIENT_SECRET is required in production while UREDAN_GITHUB_ENABLED is true.",
      "GITHUB_APP_PRIVATE_KEY is required in production while UREDAN_GITHUB_ENABLED is true.",
      "GITHUB_APP_WEBHOOK_SECRET is required in production while UREDAN_GITHUB_ENABLED is true."
    ]);
  });

  it("requires a protected Gmail owner cohort in production", () => {
    const inventory = compliantApp();
    Object.assign(inventory.production, {
      UREDAN_GMAIL_PLATFORM_ENABLED: "true",
      UREDAN_GMAIL_ENABLED: "true",
      UREDAN_GMAIL_MODE: "live",
      GOOGLE_GMAIL_OAUTH_CLIENT_ID: "preview-gmail-client.apps.googleusercontent.com",
      GOOGLE_GMAIL_OAUTH_CLIENT_SECRET: "preview-gmail-client-secret",
      GOOGLE_GMAIL_ADDON_OAUTH_CLIENT_ID: "preview-gmail-addon-client.apps.googleusercontent.com",
      UREDAN_GMAIL_CREDENTIAL_ACTIVE_KEY: "sha256-previewGmailCred",
      UREDAN_GMAIL_CREDENTIAL_KEYS: JSON.stringify({
        "sha256-previewGmailCred": Buffer.alloc(32, 31).toString("base64url")
      }),
      UREDAN_GMAIL_IDENTITY_ACTIVE_KEY: "sha256-previewGmailIden",
      UREDAN_GMAIL_IDENTITY_KEYS: JSON.stringify({
        "sha256-previewGmailIden": Buffer.alloc(32, 37).toString("base64url")
      })
    });

    expect(evaluateApp(inventory).violations).toEqual([
      "Gmail account administration in production requires UREDAN_GMAIL_ROLLOUT_OWNER_IDS while the provider remains in protected verification."
    ]);
  });

  it("requires the exact Apps Script audience when Gmail capture is enabled", () => {
    const inventory = compliantApp();
    Object.assign(inventory.production, {
      UREDAN_GMAIL_PLATFORM_ENABLED: "true",
      UREDAN_GMAIL_ENABLED: "true",
      UREDAN_GMAIL_CAPTURE_ENABLED: "true",
      UREDAN_GMAIL_MODE: "live",
      UREDAN_GMAIL_ROLLOUT_OWNER_IDS: "7ba1c3bf-4ef5-4398-9d7f-5176cbce3fb6",
      GOOGLE_GMAIL_OAUTH_CLIENT_ID: "preview-gmail-client.apps.googleusercontent.com",
      GOOGLE_GMAIL_OAUTH_CLIENT_SECRET: "preview-gmail-client-secret",
      UREDAN_GMAIL_CREDENTIAL_ACTIVE_KEY: "sha256-previewGmailCred",
      UREDAN_GMAIL_CREDENTIAL_KEYS: JSON.stringify({
        "sha256-previewGmailCred": Buffer.alloc(32, 31).toString("base64url")
      }),
      UREDAN_GMAIL_IDENTITY_ACTIVE_KEY: "sha256-previewGmailIden",
      UREDAN_GMAIL_IDENTITY_KEYS: JSON.stringify({
        "sha256-previewGmailIden": Buffer.alloc(32, 37).toString("base64url")
      })
    });

    expect(evaluateApp(inventory).violations).toEqual([
      "GOOGLE_GMAIL_ADDON_OAUTH_CLIENT_ID is required in production while UREDAN_GMAIL_CAPTURE_ENABLED is true."
    ]);
  });

  it("keeps Azure directions dependent on the default-off provider and exact Entra credentials", () => {
    const inventory = compliantApp();
    inventory.production.UREDAN_AZURE_DEVOPS_BOARDS_ENABLED = "true";
    inventory.production.UREDAN_AZURE_DEVOPS_PREPARE_ENABLED = "true";

    expect(evaluateApp(inventory).violations).toEqual([
      "UREDAN_AZURE_DEVOPS_ENABLED must be true in production while UREDAN_AZURE_DEVOPS_BOARDS_ENABLED is true.",
      "UREDAN_AZURE_DEVOPS_ENABLED must be true in production while UREDAN_AZURE_DEVOPS_PREPARE_ENABLED is true.",
      "UREDAN_AZURE_DEVOPS_PREPARE_ENABLED must stay false in production until the reviewed prepare handoff ships."
    ]);

    inventory.production.UREDAN_WORK_SOURCES_ENABLED = "true";
    inventory.production.UREDAN_AZURE_DEVOPS_ENABLED = "true";
    inventory.production.UREDAN_AZURE_DEVOPS_BOARDS_ENABLED = "false";
    inventory.production.UREDAN_AZURE_DEVOPS_PREPARE_ENABLED = "false";
    expect(evaluateApp(inventory).violations).toEqual([
      "AZURE_DEVOPS_ENTRA_CLIENT_ID is required in production while UREDAN_AZURE_DEVOPS_ENABLED is true.",
      "AZURE_DEVOPS_ENTRA_CLIENT_SECRET is required in production while UREDAN_AZURE_DEVOPS_ENABLED is true.",
      "UREDAN_WORK_SOURCES_CREDENTIAL_ACTIVE_KEY is required in production while UREDAN_WORK_SOURCES_ENABLED is true.",
      "UREDAN_WORK_SOURCES_CREDENTIAL_KEYS is required in production while UREDAN_WORK_SOURCES_ENABLED is true.",
      "UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY is required in production while UREDAN_WORK_SOURCES_ENABLED is true.",
      "UREDAN_WORK_SOURCES_IDENTITY_KEYS is required in production while UREDAN_WORK_SOURCES_ENABLED is true."
    ]);
  });

  it("aligns the hosted Azure client-secret boundary with the Entra transport", () => {
    const oversized = compliantApp();
    oversized.production.AZURE_DEVOPS_ENTRA_CLIENT_SECRET = "s".repeat(513);
    expect(evaluateApp(oversized).violations).toEqual([
      "AZURE_DEVOPS_ENTRA_CLIENT_SECRET must contain at most 512 characters in production."
    ]);

    const whitespace = compliantApp();
    whitespace.production.AZURE_DEVOPS_ENTRA_CLIENT_SECRET =
      "client-secret-with internal-whitespace";
    expect(evaluateApp(whitespace).violations).toEqual([
      "AZURE_DEVOPS_ENTRA_CLIENT_SECRET must not contain whitespace in production."
    ]);
  });
});

describe("reminder delivery combinations", () => {
  it("keeps the manual smoke mode out of production", () => {
    const inventory = compliantApp();
    inventory.production.UREDAN_REMINDER_DELIVERY_MANUAL = "true";

    expect(evaluateApp(inventory).violations).toEqual([
      "Exactly one of UREDAN_REMINDER_DELIVERY_SCHEDULED and UREDAN_REMINDER_DELIVERY_MANUAL must be enabled in production.",
      "UREDAN_REMINDER_DELIVERY_MANUAL is a Preview-only smoke mode and must stay disabled in production."
    ]);
  });

  it("rejects a VAPID key pair that does not match", () => {
    const inventory = compliantApp();
    inventory.production.WEB_PUSH_VAPID_PUBLIC_KEY = previewPush.publicKey;

    expect(evaluateApp(inventory).violations).toEqual([
      "WEB_PUSH_VAPID_PUBLIC_KEY must be the public key of WEB_PUSH_VAPID_PRIVATE_KEY in production.",
      "WEB_PUSH_VAPID_PUBLIC_KEY must use separate production and preview values on uredan-app."
    ]);
  });

  it("requires delivery keys once web push is enabled", () => {
    const inventory = compliantApp();
    delete inventory.production.WEB_PUSH_VAPID_PRIVATE_KEY;

    expect(evaluateApp(inventory).violations).toEqual([
      "WEB_PUSH_VAPID_PRIVATE_KEY is required in production while UREDAN_WEB_PUSH_ENABLED is true."
    ]);
  });
});

describe("contract sources", () => {
  it("keeps the contract, .env.example, docs, and pinned origins aligned", () => {
    const result = validateContractSources();

    expect(result.violations).toEqual([]);
    expect(result.variables).toBe(placeholders.size);
    expect(result.documented).toBeGreaterThan(0);
  });
});

describe("command line and transport", () => {
  it("defaults to the offline source check and accepts a single project", () => {
    expect(parseEnvironmentContractArguments([])).toEqual({
      mode: "sources",
      projects: ["app", "web"]
    });
    expect(parseEnvironmentContractArguments(["--hosted", "--project", "app"])).toEqual({
      mode: "hosted",
      projects: ["app"]
    });
    expect(() => parseEnvironmentContractArguments(["--project", "storybook"])).toThrow(
      EnvironmentContractError
    );
    expect(() => parseEnvironmentContractArguments(["--everything"])).toThrow(
      EnvironmentContractError
    );
    expect(() => parseEnvironmentContractArguments(["--project", "app"])).toThrow(
      "--project applies only to the hosted audit."
    );
  });

  it("reads every page of the hosted inventory without a token in the query", async () => {
    const requested = [];
    const pages = [
      { envs: entriesFrom(compliantApp()).slice(0, 5), pagination: { next: 1700000000000 } },
      { envs: entriesFrom(compliantApp()).slice(5), pagination: { next: null } }
    ];
    const request = async (url, init) => {
      requested.push({ authorization: init.headers.Authorization, url });
      return { ok: true, json: async () => pages[requested.length - 1] };
    };

    const [report] = await auditHostedEnvironments({
      environment: {
        VERCEL_TOKEN: "vercel-token",
        VERCEL_ORG_ID: "team_uredan",
        VERCEL_APP_PROJECT_ID: "prj_app"
      },
      placeholders,
      projects: ["app"],
      request
    });

    expect(report.violations).toEqual([]);
    expect(requested).toHaveLength(2);
    for (const { authorization, url } of requested) {
      expect(authorization).toBe("Bearer vercel-token");
      expect(url).toContain("teamId=team_uredan");
      expect(url).not.toContain("decrypt=");
      expect(url).not.toContain("vercel-token");
    }
    expect(requested[1].url).toContain("until=1700000000000");
  });

  it("hydrates encrypted values through the per-record endpoint", async () => {
    const requested = [];
    const entries = entriesFrom(compliantApp());
    const index = entries.findIndex((entry) => entry.key === "NEXT_PUBLIC_APP_URL");
    const expected = entries[index].value;
    entries[index] = {
      ...entries[index],
      decrypted: false,
      id: "env_app_url",
      value: "encrypted-list-placeholder"
    };
    const request = async (url, init) => {
      requested.push({ authorization: init.headers.Authorization, url });
      if (url.includes("/v9/projects/")) {
        return { ok: true, json: async () => ({ envs: entries, pagination: { next: null } }) };
      }
      return {
        ok: true,
        json: async () => ({ ...entries[index], decrypted: true, value: expected })
      };
    };

    const [report] = await auditHostedEnvironments({
      environment: {
        VERCEL_TOKEN: "vercel-token",
        VERCEL_ORG_ID: "team_uredan",
        VERCEL_APP_PROJECT_ID: "prj_app"
      },
      placeholders,
      projects: ["app"],
      request
    });

    expect(report.violations).toEqual([]);
    expect(requested).toHaveLength(2);
    expect(requested[0].url).toContain("/v9/projects/prj_app/env");
    expect(requested[0].url).not.toContain("decrypt=");
    expect(requested[1].url).toContain("/v1/projects/prj_app/env/env_app_url");
    expect(requested[1].authorization).toBe("Bearer vercel-token");
  });

  it("fails closed when the audit has no credential or project", async () => {
    await expect(
      auditHostedEnvironments({ environment: {}, placeholders, projects: ["app"] })
    ).rejects.toThrow(EnvironmentContractError);
    await expect(
      auditHostedEnvironments({
        environment: { VERCEL_TOKEN: "vercel-token" },
        placeholders,
        projects: ["app"]
      })
    ).rejects.toThrow("VERCEL_APP_PROJECT_ID is required");
  });
});
