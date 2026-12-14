import { createECDH, createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

export const PRODUCTION_APP_ORIGIN = "https://app.uredan.com";
export const PRODUCTION_WEB_ORIGIN = "https://uredan.com";
export const DEPLOYED_TARGETS = Object.freeze(["production"]);
export const ALL_TARGETS = Object.freeze(["production", "preview", "development"]);

const MCP_RESOURCE_PATH = "/mcp";
const MINIMUM_SECRET_LENGTH = 32;
const VERCEL_API_ORIGIN = "https://api.vercel.com";
const VERCEL_ENV_PAGE_SIZE = 100;
const VERCEL_ENV_VALUE_CONCURRENCY = 8;
const API_TIMEOUT_MS = 30_000;
const KEY_ID_PATTERN = /^sha256-[A-Za-z0-9_-]{16}$/;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class EnvironmentContractError extends Error {
  constructor(message) {
    super(message);
    this.name = "EnvironmentContractError";
  }
}

/**
 * The offline planner entity kinds of ADR 0055; the app ignores any other token.
 * `entity-sync.test.ts` and `planner-sync-attachment-entity.test.ts` keep this equal to the
 * app's `SYNC_ENTITY_KINDS`.
 */
export const SYNC_ENTITY_KINDS = Object.freeze([
  "list",
  "label",
  "saved-view",
  "planner-preferences",
  "trashed-task",
  "attachment",
  "status-catalog"
]);

/**
 * The offline planner mutation kinds that `UREDAN_SYNC_MUTATION_KINDS` may list: every kind added
 * after revision 2, whether its gate is the mutation switch or an entity kind (ADR 0055). An
 * entity-gated kind is on only while this lists it and `UREDAN_SYNC_ENTITY_KINDS` lists its
 * entity kind. Revision-2 kinds are always on and never listed.
 * `planner-sync-mutation-gates.test.ts` keeps this equal to the app's registry.
 */
export const SYNC_MUTATION_SWITCH_KINDS = Object.freeze([
  "set-status",
  "set-list-labels",
  "checklist-add",
  "checklist-reorder",
  "checklist-remove",
  "checklist-restore",
  "split-duration",
  "group-as-checklist",
  "add-attachment",
  "remove-attachment",
  // Track B step B4 (ADR 0055): a task kind gated by the `trashed-task` entity kind too, listed in
  // registry order with the task kinds.
  "restore",
  // Track B step B5 (ADR 0055): a task kind behind its own switch, after `restore` in registry
  // order.
  "set-organization-order",
  // Track B step B1 (ADR 0055): gated by the `list` entity kind.
  "list-create",
  "list-update",
  "list-move",
  "list-set-archived",
  // Track B step B2 (ADR 0055): gated by the `label` entity kind.
  "label-create",
  "label-update",
  "label-move",
  "label-set-archived",
  // Track B step B3 (ADR 0055): gated by the `saved-view` entity kind.
  "saved-view-create",
  "saved-view-update",
  "saved-view-move",
  "saved-view-set-archived"
]);

function variable(name, descriptor = {}) {
  return Object.freeze({
    name,
    isolation: "shared",
    secret: false,
    provisioning: "manual",
    distinct: descriptor.isolation === "environment-specific" ? "opportunistic" : "shared",
    requiredIn: Object.freeze([]),
    ...descriptor
  });
}

/**
 * Aliases the Neon Vercel Marketplace store writes beside `DATABASE_URL`, `DATABASE_URL_UNPOOLED`,
 * and `NEON_AUTH_BASE_URL`. The owner accepted them on uredan-app when the store was reconnected
 * on 2026-12-08. Uredan reads none of them, so none is required and none carries a format check:
 * their shape is the integration's concern. They stay environment-specific so a Production
 * credential never shares an entry with a nonproduction target, and credential-bearing aliases
 * are secret so the audit withholds any message that would repeat their values.
 */
const NEON_INTEGRATION_ALIASES = Object.freeze(
  [
    ["POSTGRES_URL", true],
    ["POSTGRES_URL_NON_POOLING", true],
    ["POSTGRES_URL_NO_SSL", true],
    ["POSTGRES_PRISMA_URL", true],
    ["POSTGRES_HOST", false],
    ["POSTGRES_USER", false],
    ["POSTGRES_PASSWORD", true],
    ["POSTGRES_DATABASE", false],
    ["PGHOST", false],
    ["PGHOST_UNPOOLED", false],
    ["PGUSER", false],
    ["PGPASSWORD", true],
    ["PGDATABASE", false],
    ["NEON_PROJECT_ID", false],
    ["NEON_DATA_API_URL", false],
    ["NEON_AI_GATEWAY_BASE_URL", false],
    ["NEON_AI_GATEWAY_TOKEN", true],
    ["VITE_NEON_AUTH_URL", false],
    ["AWS_ENDPOINT_URL_S3", false],
    ["AWS_REGION", false],
    ["AWS_ACCESS_KEY_ID", true],
    ["AWS_SECRET_ACCESS_KEY", true]
  ].map(([name, secret]) =>
    variable(name, { isolation: "environment-specific", provisioning: "integration", secret })
  )
);

const APP_VARIABLES = Object.freeze([
  variable("NEXT_PUBLIC_APP_URL", {
    requiredIn: DEPLOYED_TARGETS,
    format: "https-origin",
    pinned: { production: PRODUCTION_APP_ORIGIN }
  }),
  variable("NEXT_PUBLIC_WEB_URL", {
    requiredIn: DEPLOYED_TARGETS,
    format: "https-origin",
    pinned: { production: PRODUCTION_WEB_ORIGIN }
  }),
  variable("DATABASE_URL", {
    isolation: "environment-specific",
    provisioning: "integration",
    requiredIn: ["production"],
    format: "postgres-url",
    secret: true
  }),
  variable("DATABASE_URL_UNPOOLED", {
    isolation: "environment-specific",
    provisioning: "integration",
    requiredIn: ["production"],
    format: "postgres-url",
    secret: true
  }),
  variable("NEON_AUTH_BASE_URL", {
    isolation: "environment-specific",
    provisioning: "integration",
    requiredIn: ["production"],
    format: "https-url"
  }),
  ...NEON_INTEGRATION_ALIASES,
  variable("UREDAN_ACCOUNT_DELETION_NEON_PROJECT_ID", {
    isolation: "environment-specific",
    requiredIn: DEPLOYED_TARGETS,
    pinned: { production: "lively-firefly-04728120" }
  }),
  variable("UREDAN_ACCOUNT_DELETION_NEON_API_KEY", {
    isolation: "environment-specific",
    requiredIn: DEPLOYED_TARGETS,
    distinct: "required",
    minimumLength: MINIMUM_SECRET_LENGTH,
    secret: true
  }),
  variable("NEON_AUTH_COOKIE_SECRET", {
    isolation: "environment-specific",
    requiredIn: DEPLOYED_TARGETS,
    distinct: "required",
    minimumLength: MINIMUM_SECRET_LENGTH,
    secret: true
  }),
  variable("RATE_LIMIT_SECRET", {
    isolation: "environment-specific",
    requiredIn: DEPLOYED_TARGETS,
    distinct: "required",
    minimumLength: MINIMUM_SECRET_LENGTH,
    secret: true
  }),
  variable("CRON_SECRET", {
    isolation: "environment-specific",
    requiredIn: DEPLOYED_TARGETS,
    distinct: "required",
    minimumLength: MINIMUM_SECRET_LENGTH,
    secret: true
  }),
  variable("BLOB_READ_WRITE_TOKEN", {
    isolation: "environment-specific",
    provisioning: "integration",
    requiredIn: ["production"],
    secret: true
  }),
  variable("UREDAN_AUTH_MODE", {
    requiredIn: DEPLOYED_TARGETS,
    format: "enum",
    allowed: { production: ["live"], preview: ["live"], development: ["live", "mock"] }
  }),
  variable("UREDAN_SYNC_ENTITY_KINDS", { format: "sync-entity-kinds" }),
  variable("UREDAN_SYNC_MUTATION_KINDS", { format: "sync-mutation-kinds" }),
  variable("UREDAN_WEB_PUSH_ENABLED", { requiredIn: DEPLOYED_TARGETS, format: "flag" }),
  variable("UREDAN_DUE_WORK_WAKEUPS_DISABLED", { format: "flag" }),
  variable("UREDAN_REMINDER_DELIVERY_SCHEDULED", { format: "flag" }),
  variable("UREDAN_REMINDER_DELIVERY_MANUAL", { format: "flag" }),
  variable("WEB_PUSH_VAPID_PUBLIC_KEY", {
    isolation: "environment-specific",
    format: "base64url-key",
    keyBytes: 65
  }),
  variable("WEB_PUSH_VAPID_PRIVATE_KEY", {
    isolation: "environment-specific",
    format: "base64url-key",
    keyBytes: 32,
    secret: true
  }),
  variable("WEB_PUSH_VAPID_SUBJECT", { format: "push-subject" }),
  variable("UREDAN_TASK_SUGGESTIONS_AI_GATEWAY_API_KEY", {
    requiredIn: ["production"],
    isolation: "environment-specific",
    secret: true
  }),
  variable("UREDAN_MCP_ENABLED", { format: "flag" }),
  variable("UREDAN_MCP_AUTH_MODE", {
    format: "enum",
    allowed: {
      production: ["workos", "disabled"],
      preview: ["workos", "disabled"],
      development: ["workos", "disabled", "mock"]
    }
  }),
  variable("UREDAN_MCP_RESOURCE_URL", { format: "mcp-resource-url" }),
  variable("UREDAN_MCP_ROLLOUT_OWNER_IDS", {
    isolation: "environment-specific",
    format: "owner-ids",
    secret: true
  }),
  variable("UREDAN_CALENDAR_PLATFORM_ENABLED", { format: "flag" }),
  variable("UREDAN_GOOGLE_CALENDAR_ENABLED", { format: "flag" }),
  variable("UREDAN_GOOGLE_CALENDAR_MODE", {
    format: "enum",
    allowed: { production: ["live"], preview: ["live"], development: ["live", "mock"] }
  }),
  variable("UREDAN_GOOGLE_CALENDAR_ROLLOUT_OWNER_IDS", {
    isolation: "environment-specific",
    format: "owner-ids",
    secret: true
  }),
  variable("GOOGLE_CALENDAR_OAUTH_CLIENT_ID", { isolation: "environment-specific" }),
  variable("GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET", {
    isolation: "environment-specific",
    minimumLength: 16,
    secret: true
  }),
  variable("UREDAN_CALENDAR_CREDENTIAL_ACTIVE_KEY", {
    isolation: "environment-specific",
    format: "key-id"
  }),
  variable("UREDAN_CALENDAR_CREDENTIAL_KEYS", {
    isolation: "environment-specific",
    format: "keyring",
    activeKeyName: "UREDAN_CALENDAR_CREDENTIAL_ACTIVE_KEY",
    secret: true
  }),
  variable("UREDAN_CALENDAR_IDENTITY_ACTIVE_KEY", {
    isolation: "environment-specific",
    format: "key-id"
  }),
  variable("UREDAN_CALENDAR_IDENTITY_KEYS", {
    isolation: "environment-specific",
    format: "keyring",
    activeKeyName: "UREDAN_CALENDAR_IDENTITY_ACTIVE_KEY",
    secret: true
  }),
  variable("UREDAN_GMAIL_PLATFORM_ENABLED", { format: "flag" }),
  variable("UREDAN_GMAIL_ENABLED", { format: "flag" }),
  variable("UREDAN_GMAIL_CAPTURE_ENABLED", { format: "flag" }),
  variable("UREDAN_GMAIL_DRAFT_ENABLED", { format: "flag" }),
  variable("UREDAN_GMAIL_MODE", {
    format: "enum",
    allowed: { production: ["live"], preview: ["live"], development: ["live"] }
  }),
  variable("UREDAN_GMAIL_ROLLOUT_OWNER_IDS", {
    isolation: "environment-specific",
    format: "owner-ids",
    secret: true
  }),
  variable("GOOGLE_GMAIL_OAUTH_CLIENT_ID", {
    isolation: "environment-specific",
    minimumLength: 20,
    maximumLength: 512,
    forbidWhitespace: true
  }),
  variable("GOOGLE_GMAIL_OAUTH_CLIENT_SECRET", {
    isolation: "environment-specific",
    minimumLength: 16,
    maximumLength: 512,
    forbidWhitespace: true,
    secret: true
  }),
  variable("GOOGLE_GMAIL_ADDON_OAUTH_CLIENT_ID", {
    isolation: "environment-specific",
    minimumLength: 20,
    maximumLength: 512,
    forbidWhitespace: true
  }),
  variable("UREDAN_GMAIL_CREDENTIAL_ACTIVE_KEY", {
    isolation: "environment-specific",
    format: "key-id"
  }),
  variable("UREDAN_GMAIL_CREDENTIAL_KEYS", {
    isolation: "environment-specific",
    format: "keyring",
    activeKeyName: "UREDAN_GMAIL_CREDENTIAL_ACTIVE_KEY",
    secret: true
  }),
  variable("UREDAN_GMAIL_IDENTITY_ACTIVE_KEY", {
    isolation: "environment-specific",
    format: "key-id"
  }),
  variable("UREDAN_GMAIL_IDENTITY_KEYS", {
    isolation: "environment-specific",
    format: "keyring",
    activeKeyName: "UREDAN_GMAIL_IDENTITY_ACTIVE_KEY",
    secret: true
  }),
  variable("UREDAN_SLACK_PLATFORM_ENABLED", { format: "flag" }),
  variable("UREDAN_SLACK_ENABLED", { format: "flag" }),
  variable("UREDAN_SLACK_ROLLOUT_OWNER_IDS", {
    isolation: "environment-specific",
    format: "owner-ids",
    secret: true
  }),
  variable("SLACK_APP_ID", {
    isolation: "environment-specific",
    minimumLength: 3,
    maximumLength: 32,
    forbidWhitespace: true
  }),
  variable("SLACK_CLIENT_ID", {
    isolation: "environment-specific",
    minimumLength: 13,
    maximumLength: 41,
    forbidWhitespace: true
  }),
  variable("SLACK_CLIENT_SECRET", {
    isolation: "environment-specific",
    minimumLength: 16,
    maximumLength: 128,
    forbidWhitespace: true,
    secret: true
  }),
  variable("SLACK_SIGNING_SECRET", {
    isolation: "environment-specific",
    minimumLength: 16,
    maximumLength: 128,
    forbidWhitespace: true,
    secret: true
  }),
  variable("UREDAN_SLACK_CREDENTIAL_ACTIVE_KEY", {
    isolation: "environment-specific",
    format: "key-id"
  }),
  variable("UREDAN_SLACK_CREDENTIAL_KEYS", {
    isolation: "environment-specific",
    format: "keyring",
    activeKeyName: "UREDAN_SLACK_CREDENTIAL_ACTIVE_KEY",
    secret: true
  }),
  variable("UREDAN_SLACK_IDENTITY_ACTIVE_KEY", {
    isolation: "environment-specific",
    format: "key-id"
  }),
  variable("UREDAN_SLACK_IDENTITY_KEYS", {
    isolation: "environment-specific",
    format: "keyring",
    activeKeyName: "UREDAN_SLACK_IDENTITY_ACTIVE_KEY",
    secret: true
  }),
  variable("UREDAN_WORK_SOURCES_ENABLED", { format: "flag" }),
  variable("UREDAN_LINEAR_ENABLED", { format: "flag" }),
  variable("UREDAN_LINEAR_ISSUE_CREATE_ENABLED", { format: "flag" }),
  variable("UREDAN_LINEAR_MODE", {
    format: "enum",
    allowed: { production: ["live"], preview: ["live"], development: ["live"] }
  }),
  variable("UREDAN_LINEAR_ROLLOUT_OWNER_IDS", {
    isolation: "environment-specific",
    format: "owner-ids",
    secret: true
  }),
  variable("LINEAR_OAUTH_CLIENT_ID", {
    isolation: "environment-specific",
    minimumLength: 1,
    maximumLength: 512,
    forbidWhitespace: true
  }),
  variable("LINEAR_OAUTH_CLIENT_SECRET", {
    isolation: "environment-specific",
    minimumLength: 1,
    maximumLength: 512,
    forbidWhitespace: true,
    secret: true
  }),
  variable("UREDAN_LINEAR_CREDENTIAL_ACTIVE_KEY", {
    isolation: "environment-specific",
    format: "key-id"
  }),
  variable("UREDAN_LINEAR_CREDENTIAL_KEYS", {
    isolation: "environment-specific",
    format: "keyring",
    activeKeyName: "UREDAN_LINEAR_CREDENTIAL_ACTIVE_KEY",
    secret: true
  }),
  variable("UREDAN_LINEAR_IDENTITY_ACTIVE_KEY", {
    isolation: "environment-specific",
    format: "key-id"
  }),
  variable("UREDAN_LINEAR_IDENTITY_KEYS", {
    isolation: "environment-specific",
    format: "keyring",
    activeKeyName: "UREDAN_LINEAR_IDENTITY_ACTIVE_KEY",
    secret: true
  }),
  variable("UREDAN_GITHUB_ENABLED", { format: "flag" }),
  variable("UREDAN_GITHUB_MODE", {
    format: "enum",
    allowed: { production: ["live"], preview: ["live"], development: ["live", "mock"] }
  }),
  variable("UREDAN_GITHUB_ROLLOUT_OWNER_IDS", {
    isolation: "environment-specific",
    format: "owner-ids",
    secret: true
  }),
  variable("GITHUB_APP_ID", { isolation: "environment-specific", format: "github-app-id" }),
  variable("GITHUB_APP_SLUG", { isolation: "environment-specific", format: "github-app-slug" }),
  variable("GITHUB_APP_CLIENT_ID", { isolation: "environment-specific", minimumLength: 8 }),
  variable("GITHUB_APP_CLIENT_SECRET", {
    isolation: "environment-specific",
    minimumLength: 16,
    secret: true
  }),
  variable("GITHUB_APP_PRIVATE_KEY", {
    isolation: "environment-specific",
    format: "pem-private-key",
    secret: true
  }),
  variable("GITHUB_APP_WEBHOOK_SECRET", {
    isolation: "environment-specific",
    minimumLength: 24,
    secret: true
  }),
  variable("UREDAN_AZURE_DEVOPS_ENABLED", { format: "flag" }),
  variable("UREDAN_AZURE_DEVOPS_BOARDS_ENABLED", { format: "flag" }),
  variable("UREDAN_AZURE_DEVOPS_REPOS_ENABLED", { format: "flag" }),
  variable("UREDAN_AZURE_DEVOPS_PREPARE_ENABLED", { format: "flag" }),
  variable("UREDAN_AZURE_DEVOPS_ROLLOUT_OWNER_IDS", {
    isolation: "environment-specific",
    format: "owner-ids",
    secret: true
  }),
  variable("AZURE_DEVOPS_ENTRA_CLIENT_ID", {
    isolation: "environment-specific",
    format: "uuid"
  }),
  variable("AZURE_DEVOPS_ENTRA_CLIENT_SECRET", {
    isolation: "environment-specific",
    minimumLength: 16,
    maximumLength: 512,
    forbidWhitespace: true,
    secret: true
  }),
  variable("UREDAN_WORK_SOURCES_CREDENTIAL_ACTIVE_KEY", {
    isolation: "environment-specific",
    format: "key-id"
  }),
  variable("UREDAN_WORK_SOURCES_CREDENTIAL_KEYS", {
    isolation: "environment-specific",
    format: "keyring",
    activeKeyName: "UREDAN_WORK_SOURCES_CREDENTIAL_ACTIVE_KEY",
    secret: true
  }),
  variable("UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY", {
    isolation: "environment-specific",
    format: "key-id"
  }),
  variable("UREDAN_WORK_SOURCES_IDENTITY_KEYS", {
    isolation: "environment-specific",
    format: "keyring",
    activeKeyName: "UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY",
    secret: true
  }),
  variable("WORKOS_API_KEY", {
    isolation: "environment-specific",
    minimumLength: 16,
    secret: true
  }),
  variable("WORKOS_AUTHKIT_DOMAIN", {
    isolation: "environment-specific",
    format: "https-origin"
  }),
  variable("WORKOS_MCP_INTROSPECTION_CLIENT_ID", {
    isolation: "environment-specific",
    minimumLength: 8
  }),
  variable("WORKOS_MCP_INTROSPECTION_CLIENT_SECRET", {
    isolation: "environment-specific",
    minimumLength: 16,
    secret: true
  })
]);

const WEB_VARIABLES = Object.freeze([
  variable("NEXT_PUBLIC_APP_URL", {
    requiredIn: DEPLOYED_TARGETS,
    format: "https-origin",
    pinned: { production: PRODUCTION_APP_ORIGIN }
  }),
  variable("NEXT_PUBLIC_WEB_URL", {
    requiredIn: DEPLOYED_TARGETS,
    format: "https-origin",
    pinned: { production: PRODUCTION_WEB_ORIGIN }
  })
]);

function absoluteUrl(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function decodedBase64Url(value, expectedBytes) {
  if (!BASE64URL_PATTERN.test(value)) return null;
  const bytes = Buffer.from(value, "base64url");
  if (bytes.length !== expectedBytes || bytes.toString("base64url") !== value) return null;
  return bytes;
}

const FORMATS = Object.freeze({
  "sync-entity-kinds"(value, { name, target }) {
    if (value === "") return null;
    const kinds = value.split(",");
    if (
      kinds.some((kind) => !SYNC_ENTITY_KINDS.includes(kind)) ||
      new Set(kinds).size !== kinds.length
    ) {
      return `${name} must be empty or a comma-separated list of distinct entity kinds (${SYNC_ENTITY_KINDS.join(", ")}) without spaces in ${target}.`;
    }
    return null;
  },
  "sync-mutation-kinds"(value, { name, target }) {
    if (value === "") return null;
    const kinds = value.split(",");
    if (
      kinds.some((kind) => !SYNC_MUTATION_SWITCH_KINDS.includes(kind)) ||
      new Set(kinds).size !== kinds.length
    ) {
      const known =
        SYNC_MUTATION_SWITCH_KINDS.length > 0 ? SYNC_MUTATION_SWITCH_KINDS.join(", ") : "none yet";
      return `${name} must be empty or a comma-separated list of distinct switchable mutation kinds (${known}) without spaces in ${target}.`;
    }
    return null;
  },
  flag(value, { name, target }) {
    if (value === "true" || value === "false") return null;
    return `${name} must be exactly "true" or "false" in ${target}.`;
  },
  uuid(value, { name, target }) {
    return UUID_PATTERN.test(value) ? null : `${name} must be a UUID in ${target}.`;
  },
  enum(value, { name, target, descriptor }) {
    const allowed = descriptor.allowed?.[target];
    if (!allowed) return null;
    if (allowed.includes(value)) return null;
    if (target !== "development" && (value === "mock" || value === "test")) {
      return `${name} must not select a mock or test mode in ${target}; deployed environments require a configured provider.`;
    }
    return `${name} must be one of ${allowed.join(", ")} in ${target}.`;
  },
  "https-origin"(value, { name, target }) {
    const url = absoluteUrl(value);
    if (
      !url ||
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/" ||
      value !== url.origin
    ) {
      return `${name} must be an absolute HTTPS origin without credentials, path, query, or fragment in ${target}.`;
    }
    return null;
  },
  "https-url"(value, { name, target }) {
    const url = absoluteUrl(value);
    if (!url || url.protocol !== "https:" || url.username || url.password) {
      return `${name} must be an absolute HTTPS URL without embedded credentials in ${target}.`;
    }
    return null;
  },
  "postgres-url"(value, { name, target }) {
    const url = absoluteUrl(value);
    if (!url || !["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname) {
      return `${name} must be a PostgreSQL connection URL in ${target}.`;
    }
    return null;
  },
  "mcp-resource-url"(value, { name, target, get }) {
    const origin = get("NEXT_PUBLIC_APP_URL");
    if (!origin.available) {
      return `${name} cannot be validated in ${target} until NEXT_PUBLIC_APP_URL is readable there.`;
    }
    const expected = `${origin.value.replace(/\/$/, "")}${MCP_RESOURCE_PATH}`;
    if (value !== expected) {
      return `${name} must be exactly the ${MCP_RESOURCE_PATH} URL derived from NEXT_PUBLIC_APP_URL in ${target}.`;
    }
    return null;
  },
  "push-subject"(value, { name, target }) {
    if (value.startsWith("mailto:")) {
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.slice("mailto:".length))
        ? null
        : `${name} must be a mailto: URI with a contact address in ${target}.`;
    }
    const url = absoluteUrl(value);
    return url?.protocol === "https:"
      ? null
      : `${name} must be a mailto: URI or an HTTPS contact URL in ${target}.`;
  },
  "base64url-key"(value, { name, target, descriptor }) {
    return decodedBase64Url(value, descriptor.keyBytes)
      ? null
      : `${name} must be a canonical base64url value of ${descriptor.keyBytes} bytes in ${target}.`;
  },
  "key-id"(value, { name, target }) {
    return KEY_ID_PATTERN.test(value)
      ? null
      : `${name} must be a sha256-prefixed key identifier in ${target}.`;
  },
  keyring(value, { name, target, descriptor, get }) {
    let parsed;
    try {
      parsed = JSON.parse(value);
    } catch {
      return `${name} must be a JSON object that maps key identifiers to keys in ${target}.`;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return `${name} must be a JSON object that maps key identifiers to keys in ${target}.`;
    }
    const identifiers = Object.keys(parsed);
    if (identifiers.length === 0) {
      return `${name} must contain at least one key in ${target}.`;
    }
    for (const identifier of identifiers) {
      if (!KEY_ID_PATTERN.test(identifier)) {
        return `${name} must use sha256-prefixed key identifiers in ${target}.`;
      }
      const encoded = parsed[identifier];
      if (typeof encoded !== "string" || !decodedBase64Url(encoded, 32)) {
        return `${name} must map every key identifier to a 32-byte base64url key in ${target}.`;
      }
    }
    const active = get(descriptor.activeKeyName);
    if (active.available && !identifiers.includes(active.value)) {
      return `${name} must contain the key identifier named by ${descriptor.activeKeyName} in ${target}.`;
    }
    return null;
  },
  "owner-ids"(value, { name, target }) {
    const identifiers = value
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
    if (identifiers.length === 0) return null;
    if (identifiers.some((identifier) => !UUID_PATTERN.test(identifier))) {
      return `${name} must contain comma-separated owner UUIDs in ${target}.`;
    }
    if (identifiers.length > 25 || new Set(identifiers).size !== identifiers.length) {
      return `${name} must contain at most 25 unique owner IDs in ${target}.`;
    }
    return null;
  },
  "github-app-id"(value, { name, target }) {
    return /^[1-9]\d{0,19}$/.test(value)
      ? null
      : `${name} must be the numeric GitHub App identifier in ${target}.`;
  },
  "github-app-slug"(value, { name, target }) {
    return /^[a-z0-9-]{1,100}$/.test(value)
      ? null
      : `${name} must be the lowercase GitHub App slug in ${target}.`;
  },
  "pem-private-key"(value, { name, target }) {
    const normalized = value.replace(/\\n/g, "\n");
    return normalized.includes("BEGIN") && normalized.includes("PRIVATE KEY")
      ? null
      : `${name} must be a PEM private key in ${target}.`;
  }
});

function matchingVapidPair(publicKey, privateKey) {
  const publicBytes = decodedBase64Url(publicKey, 65);
  const privateBytes = decodedBase64Url(privateKey, 32);
  if (!publicBytes || publicBytes[0] !== 4 || !privateBytes) return false;
  try {
    const exchange = createECDH("prime256v1");
    exchange.setPrivateKey(privateBytes);
    return exchange.getPublicKey().equals(publicBytes);
  } catch {
    return false;
  }
}

const CROSS_RULES = Object.freeze([
  function reminderDelivery(target, get, report) {
    const enabled = get("UREDAN_WEB_PUSH_ENABLED");
    const scheduled = get("UREDAN_REMINDER_DELIVERY_SCHEDULED");
    const manual = get("UREDAN_REMINDER_DELIVERY_MANUAL");
    if (!enabled.available || enabled.value !== "true") {
      for (const [name, flag] of [
        ["UREDAN_REMINDER_DELIVERY_SCHEDULED", scheduled],
        ["UREDAN_REMINDER_DELIVERY_MANUAL", manual]
      ]) {
        if (flag.available && flag.value === "true") {
          report(
            `${name} must stay disabled in ${target} while UREDAN_WEB_PUSH_ENABLED is not true.`
          );
        }
      }
      return;
    }
    for (const name of [
      "UREDAN_REMINDER_DELIVERY_SCHEDULED",
      "UREDAN_REMINDER_DELIVERY_MANUAL",
      "WEB_PUSH_VAPID_PUBLIC_KEY",
      "WEB_PUSH_VAPID_PRIVATE_KEY",
      "WEB_PUSH_VAPID_SUBJECT"
    ]) {
      if (!get(name).present) {
        report(`${name} is required in ${target} while UREDAN_WEB_PUSH_ENABLED is true.`);
      }
    }
    if (scheduled.available && manual.available) {
      const scheduledOn = scheduled.value === "true";
      const manualOn = manual.value === "true";
      if (scheduledOn === manualOn) {
        report(
          `Exactly one of UREDAN_REMINDER_DELIVERY_SCHEDULED and UREDAN_REMINDER_DELIVERY_MANUAL must be enabled in ${target}.`
        );
      }
      if (manualOn) {
        report(
          `UREDAN_REMINDER_DELIVERY_MANUAL is a Preview-only smoke mode and must stay disabled in ${target}.`
        );
      }
    }
    const publicKey = get("WEB_PUSH_VAPID_PUBLIC_KEY");
    const privateKey = get("WEB_PUSH_VAPID_PRIVATE_KEY");
    if (
      publicKey.available &&
      privateKey.available &&
      !matchingVapidPair(publicKey.value, privateKey.value)
    ) {
      report(
        `WEB_PUSH_VAPID_PUBLIC_KEY must be the public key of WEB_PUSH_VAPID_PRIVATE_KEY in ${target}.`
      );
    }
  },
  function mcpConfiguration(target, get, report) {
    const enabled = get("UREDAN_MCP_ENABLED");
    if (!enabled.available || enabled.value !== "true") return;
    for (const name of [
      "UREDAN_MCP_AUTH_MODE",
      "UREDAN_MCP_RESOURCE_URL",
      "WORKOS_API_KEY",
      "WORKOS_AUTHKIT_DOMAIN",
      "WORKOS_MCP_INTROSPECTION_CLIENT_ID",
      "WORKOS_MCP_INTROSPECTION_CLIENT_SECRET"
    ]) {
      if (!get(name).present) {
        report(`${name} is required in ${target} while UREDAN_MCP_ENABLED is true.`);
      }
    }
    const mode = get("UREDAN_MCP_AUTH_MODE");
    if (mode.available && mode.value !== "workos") {
      report(`UREDAN_MCP_AUTH_MODE must be workos in ${target} while UREDAN_MCP_ENABLED is true.`);
    }
    if (target === "production" && !get("UREDAN_MCP_ROLLOUT_OWNER_IDS").present) {
      report("Production MCP requires UREDAN_MCP_ROLLOUT_OWNER_IDS.");
    }
  },
  function calendarRollout(target, get, report) {
    const platform = get("UREDAN_CALENDAR_PLATFORM_ENABLED");
    const google = get("UREDAN_GOOGLE_CALENDAR_ENABLED");
    if (google.available && google.value === "true") {
      if (!platform.available || platform.value !== "true") {
        report(
          `UREDAN_CALENDAR_PLATFORM_ENABLED must be true in ${target} while UREDAN_GOOGLE_CALENDAR_ENABLED is true.`
        );
      }
      for (const name of [
        "UREDAN_GOOGLE_CALENDAR_MODE",
        "GOOGLE_CALENDAR_OAUTH_CLIENT_ID",
        "GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET"
      ]) {
        if (!get(name).present) {
          report(`${name} is required in ${target} while UREDAN_GOOGLE_CALENDAR_ENABLED is true.`);
        }
      }
    }
    if (!platform.available || platform.value !== "true") return;
    for (const name of [
      "UREDAN_CALENDAR_CREDENTIAL_ACTIVE_KEY",
      "UREDAN_CALENDAR_CREDENTIAL_KEYS",
      "UREDAN_CALENDAR_IDENTITY_ACTIVE_KEY",
      "UREDAN_CALENDAR_IDENTITY_KEYS"
    ]) {
      if (!get(name).present) {
        report(`${name} is required in ${target} while UREDAN_CALENDAR_PLATFORM_ENABLED is true.`);
      }
    }
    const credential = get("UREDAN_CALENDAR_CREDENTIAL_ACTIVE_KEY");
    const identity = get("UREDAN_CALENDAR_IDENTITY_ACTIVE_KEY");
    if (credential.available && identity.available && credential.value === identity.value) {
      report(
        `UREDAN_CALENDAR_CREDENTIAL_ACTIVE_KEY and UREDAN_CALENDAR_IDENTITY_ACTIVE_KEY must name separate keys in ${target}.`
      );
    }
  },
  function linearRollout(target, get, report) {
    const provider = get("UREDAN_LINEAR_ENABLED");
    const create = get("UREDAN_LINEAR_ISSUE_CREATE_ENABLED");
    const platform = get("UREDAN_WORK_SOURCES_ENABLED");
    if (create.available && create.value === "true" && provider.value !== "true") {
      report(`UREDAN_LINEAR_ENABLED must be true in ${target} while issue creation is enabled.`);
    }
    if (!provider.available || provider.value !== "true") return;
    if (platform.value !== "true") {
      report(`UREDAN_WORK_SOURCES_ENABLED must be true in ${target} while Linear is enabled.`);
    }
    for (const name of [
      "UREDAN_LINEAR_MODE",
      "UREDAN_LINEAR_ROLLOUT_OWNER_IDS",
      "LINEAR_OAUTH_CLIENT_ID",
      "LINEAR_OAUTH_CLIENT_SECRET",
      "UREDAN_LINEAR_CREDENTIAL_ACTIVE_KEY",
      "UREDAN_LINEAR_CREDENTIAL_KEYS",
      "UREDAN_LINEAR_IDENTITY_ACTIVE_KEY",
      "UREDAN_LINEAR_IDENTITY_KEYS"
    ]) {
      if (!get(name).present) report(`${name} is required in ${target} while Linear is enabled.`);
    }
    const credential = get("UREDAN_LINEAR_CREDENTIAL_ACTIVE_KEY");
    const identity = get("UREDAN_LINEAR_IDENTITY_ACTIVE_KEY");
    if (credential.available && identity.available && credential.value === identity.value) {
      report(`Linear credential and identity keys must be separate in ${target}.`);
    }
  },
  function slackRollout(target, get, report) {
    const platform = get("UREDAN_SLACK_PLATFORM_ENABLED");
    const provider = get("UREDAN_SLACK_ENABLED");
    if (!provider.available || provider.value !== "true") return;
    if (!platform.available || platform.value !== "true") {
      report(
        `UREDAN_SLACK_PLATFORM_ENABLED must be true in ${target} while UREDAN_SLACK_ENABLED is true.`
      );
    }
    for (const name of [
      "UREDAN_SLACK_ROLLOUT_OWNER_IDS",
      "SLACK_APP_ID",
      "SLACK_CLIENT_ID",
      "SLACK_CLIENT_SECRET",
      "SLACK_SIGNING_SECRET",
      "UREDAN_SLACK_CREDENTIAL_ACTIVE_KEY",
      "UREDAN_SLACK_CREDENTIAL_KEYS",
      "UREDAN_SLACK_IDENTITY_ACTIVE_KEY",
      "UREDAN_SLACK_IDENTITY_KEYS"
    ]) {
      if (!get(name).present) report(`${name} is required in ${target} while Slack is enabled.`);
    }
    const credential = get("UREDAN_SLACK_CREDENTIAL_ACTIVE_KEY");
    const identity = get("UREDAN_SLACK_IDENTITY_ACTIVE_KEY");
    if (credential.available && identity.available && credential.value === identity.value) {
      report(`Slack credential and identity keys must be separate in ${target}.`);
    }
  },
  function gmailRollout(target, get, report) {
    const platform = get("UREDAN_GMAIL_PLATFORM_ENABLED");
    const provider = get("UREDAN_GMAIL_ENABLED");
    const capture = get("UREDAN_GMAIL_CAPTURE_ENABLED");
    for (const capability of ["UREDAN_GMAIL_CAPTURE_ENABLED", "UREDAN_GMAIL_DRAFT_ENABLED"]) {
      const gate = get(capability);
      if (
        gate.available &&
        gate.value === "true" &&
        (!provider.available || provider.value !== "true")
      ) {
        report(`UREDAN_GMAIL_ENABLED must be true in ${target} while ${capability} is true.`);
      }
    }
    if (provider.available && provider.value === "true") {
      if (!platform.available || platform.value !== "true") {
        report(
          `UREDAN_GMAIL_PLATFORM_ENABLED must be true in ${target} while UREDAN_GMAIL_ENABLED is true.`
        );
      }
      for (const name of [
        "UREDAN_GMAIL_MODE",
        "GOOGLE_GMAIL_OAUTH_CLIENT_ID",
        "GOOGLE_GMAIL_OAUTH_CLIENT_SECRET"
      ]) {
        if (!get(name).present) {
          report(`${name} is required in ${target} while UREDAN_GMAIL_ENABLED is true.`);
        }
      }
      if (
        capture.available &&
        capture.value === "true" &&
        !get("GOOGLE_GMAIL_ADDON_OAUTH_CLIENT_ID").present
      ) {
        report(
          `GOOGLE_GMAIL_ADDON_OAUTH_CLIENT_ID is required in ${target} while UREDAN_GMAIL_CAPTURE_ENABLED is true.`
        );
      }
      if (!get("UREDAN_GMAIL_ROLLOUT_OWNER_IDS").present) {
        report(
          `Gmail account administration in ${target} requires UREDAN_GMAIL_ROLLOUT_OWNER_IDS while the provider remains in protected verification.`
        );
      }
    }
    if (!platform.available || platform.value !== "true") return;
    for (const name of [
      "UREDAN_GMAIL_CREDENTIAL_ACTIVE_KEY",
      "UREDAN_GMAIL_CREDENTIAL_KEYS",
      "UREDAN_GMAIL_IDENTITY_ACTIVE_KEY",
      "UREDAN_GMAIL_IDENTITY_KEYS"
    ]) {
      if (!get(name).present) {
        report(`${name} is required in ${target} while UREDAN_GMAIL_PLATFORM_ENABLED is true.`);
      }
    }
    const credential = get("UREDAN_GMAIL_CREDENTIAL_ACTIVE_KEY");
    const identity = get("UREDAN_GMAIL_IDENTITY_ACTIVE_KEY");
    if (credential.available && identity.available && credential.value === identity.value) {
      report(
        `UREDAN_GMAIL_CREDENTIAL_ACTIVE_KEY and UREDAN_GMAIL_IDENTITY_ACTIVE_KEY must name separate keys in ${target}.`
      );
    }
  },
  function workSourceRollout(target, get, report) {
    const platform = get("UREDAN_WORK_SOURCES_ENABLED");
    const github = get("UREDAN_GITHUB_ENABLED");
    const azure = get("UREDAN_AZURE_DEVOPS_ENABLED");
    if (github.available && github.value === "true") {
      if (!platform.available || platform.value !== "true") {
        report(
          `UREDAN_WORK_SOURCES_ENABLED must be true in ${target} while UREDAN_GITHUB_ENABLED is true.`
        );
      }
      for (const name of [
        "UREDAN_GITHUB_MODE",
        "GITHUB_APP_ID",
        "GITHUB_APP_SLUG",
        "GITHUB_APP_CLIENT_ID",
        "GITHUB_APP_CLIENT_SECRET",
        "GITHUB_APP_PRIVATE_KEY",
        "GITHUB_APP_WEBHOOK_SECRET"
      ]) {
        if (!get(name).present) {
          report(`${name} is required in ${target} while UREDAN_GITHUB_ENABLED is true.`);
        }
      }
    }
    if (azure.available && azure.value === "true") {
      if (!platform.available || platform.value !== "true") {
        report(
          `UREDAN_WORK_SOURCES_ENABLED must be true in ${target} while UREDAN_AZURE_DEVOPS_ENABLED is true.`
        );
      }
      for (const name of ["AZURE_DEVOPS_ENTRA_CLIENT_ID", "AZURE_DEVOPS_ENTRA_CLIENT_SECRET"]) {
        if (!get(name).present) {
          report(`${name} is required in ${target} while UREDAN_AZURE_DEVOPS_ENABLED is true.`);
        }
      }
    }
    for (const capability of [
      "UREDAN_AZURE_DEVOPS_BOARDS_ENABLED",
      "UREDAN_AZURE_DEVOPS_REPOS_ENABLED",
      "UREDAN_AZURE_DEVOPS_PREPARE_ENABLED"
    ]) {
      const gate = get(capability);
      if (gate.available && gate.value === "true" && (!azure.available || azure.value !== "true")) {
        report(
          `UREDAN_AZURE_DEVOPS_ENABLED must be true in ${target} while ${capability} is true.`
        );
      }
    }
    const prepare = get("UREDAN_AZURE_DEVOPS_PREPARE_ENABLED");
    if (prepare.available && prepare.value === "true") {
      report(
        `UREDAN_AZURE_DEVOPS_PREPARE_ENABLED must stay false in ${target} until the reviewed prepare handoff ships.`
      );
    }
    if (!platform.available || platform.value !== "true") return;
    for (const name of [
      "UREDAN_WORK_SOURCES_CREDENTIAL_ACTIVE_KEY",
      "UREDAN_WORK_SOURCES_CREDENTIAL_KEYS",
      "UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY",
      "UREDAN_WORK_SOURCES_IDENTITY_KEYS"
    ]) {
      if (!get(name).present) {
        report(`${name} is required in ${target} while UREDAN_WORK_SOURCES_ENABLED is true.`);
      }
    }
    const credential = get("UREDAN_WORK_SOURCES_CREDENTIAL_ACTIVE_KEY");
    const identity = get("UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY");
    if (credential.available && identity.available && credential.value === identity.value) {
      report(
        `UREDAN_WORK_SOURCES_CREDENTIAL_ACTIVE_KEY and UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY must name separate keys in ${target}.`
      );
    }
  }
]);

export const ENVIRONMENT_CONTRACT = Object.freeze({
  app: Object.freeze({ project: "uredan-app", rules: CROSS_RULES, variables: APP_VARIABLES }),
  web: Object.freeze({ project: "uredan-web", rules: Object.freeze([]), variables: WEB_VARIABLES })
});

const MISSING_VALUE = Object.freeze({ present: false, available: false, value: null });

function identicalValues(left, right) {
  return timingSafeEqual(
    createHash("sha256").update(left, "utf8").digest(),
    createHash("sha256").update(right, "utf8").digest()
  );
}

function comparesAgainstPlaceholder(descriptor) {
  return (
    descriptor.secret === true ||
    descriptor.format === "key-id" ||
    descriptor.format === "keyring" ||
    descriptor.format === "base64url-key"
  );
}

export function readExamplePlaceholders(root = repositoryRoot) {
  const placeholders = new Map();
  const contents = readFileSync(path.join(root, ".env.example"), "utf8");
  for (const line of contents.split("\n")) {
    const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
    if (!match) continue;
    if (placeholders.has(match[1])) {
      throw new EnvironmentContractError(`.env.example declares ${match[1]} more than once.`);
    }
    placeholders.set(match[1], match[2]);
  }
  return placeholders;
}

function assertRedacted(messages, secretValues) {
  for (const message of messages) {
    for (const value of secretValues) {
      if (value.length >= 4 && message.includes(value)) {
        throw new EnvironmentContractError(
          "An environment contract message disclosed a configured value and was withheld."
        );
      }
    }
  }
}

export function evaluateEnvironmentInventory({
  project,
  entries,
  placeholders = readExamplePlaceholders()
}) {
  const contract = ENVIRONMENT_CONTRACT[project];
  if (!contract) {
    throw new EnvironmentContractError(`Unknown Vercel project key ${project}.`);
  }

  const descriptors = new Map(
    contract.variables.map((descriptor) => [descriptor.name, descriptor])
  );
  const violations = [];
  const unverified = [];
  const secretValues = [];
  const byTarget = new Map(ALL_TARGETS.map((target) => [target, new Map()]));
  let branchScoped = 0;
  let distinctnessProofs = 0;

  for (const entry of entries) {
    const name = typeof entry.key === "string" ? entry.key : "";
    if (!name) {
      violations.push(`${contract.project} has an environment variable without a name.`);
      continue;
    }
    const descriptor = descriptors.get(name);
    const targets = Array.isArray(entry.target) ? entry.target : [];
    const value = typeof entry.value === "string" ? entry.value : null;
    const available = value !== null && value.length > 0 && entry.type !== "sensitive";
    if (available && descriptor?.secret === true) secretValues.push(value);

    if (!descriptor) {
      violations.push(
        `${name} is configured on ${contract.project} but is not part of the hosted environment contract.`
      );
      continue;
    }
    if (targets.length === 0) {
      violations.push(
        `${name} is configured on ${contract.project} without a supported deployment target.`
      );
      continue;
    }
    if (targets.some((target) => !ALL_TARGETS.includes(target))) {
      violations.push(
        `${name} is attached to an unsupported deployment target on ${contract.project}.`
      );
    }
    if (
      descriptor.isolation === "environment-specific" &&
      targets.includes("production") &&
      targets.some((target) => target === "preview" || target === "development")
    ) {
      violations.push(
        `${name} must not share one Vercel entry between Production and nonproduction targets.`
      );
    }

    const gitBranch = typeof entry.gitBranch === "string" ? entry.gitBranch.trim() : "";
    if (gitBranch) {
      branchScoped += 1;
      continue;
    }
    for (const target of targets) {
      const targetValues = byTarget.get(target);
      if (!targetValues) continue;
      if (targetValues.has(name)) {
        violations.push(
          `${name} has more than one ${target} entry on ${contract.project}; remove the contradictory duplicate.`
        );
        continue;
      }
      targetValues.set(name, { present: true, available, value });
    }
  }

  const read = (target, name) => byTarget.get(target)?.get(name) ?? MISSING_VALUE;

  for (const descriptor of contract.variables) {
    for (const target of descriptor.requiredIn) {
      if (!read(target, descriptor.name).present) {
        violations.push(
          `${descriptor.name} is missing from the ${target} environment of ${contract.project}.`
        );
      }
    }
  }

  for (const target of ALL_TARGETS) {
    const get = (name) => read(target, name);
    for (const [name, state] of byTarget.get(target)) {
      const descriptor = descriptors.get(name);
      if (!state.available) {
        unverified.push(`${name} (${target})`);
        continue;
      }
      const value = state.value;
      if (value !== value.trim()) {
        violations.push(`${name} must not carry leading or trailing whitespace in ${target}.`);
      }
      if (descriptor.minimumLength && value.length < descriptor.minimumLength) {
        violations.push(
          `${name} must contain at least ${descriptor.minimumLength} characters in ${target}.`
        );
      }
      if (descriptor.maximumLength && value.length > descriptor.maximumLength) {
        violations.push(
          `${name} must contain at most ${descriptor.maximumLength} characters in ${target}.`
        );
      }
      if (descriptor.forbidWhitespace && /\s/.test(value)) {
        violations.push(`${name} must not contain whitespace in ${target}.`);
      }
      const pinned = descriptor.pinned?.[target];
      if (pinned && value !== pinned) {
        violations.push(`${name} must be exactly ${pinned} in ${target}.`);
      }
      const format = FORMATS[descriptor.format];
      const message = format ? format(value, { name, target, descriptor, get }) : null;
      if (message) violations.push(message);
      if (comparesAgainstPlaceholder(descriptor) && placeholders.get(name) === value) {
        violations.push(
          `${name} reuses the checked-in .env.example placeholder in ${target}; replace it with an environment-specific value.`
        );
      }
    }
    if (!DEPLOYED_TARGETS.includes(target)) continue;
    for (const rule of contract.rules) {
      rule(target, get, (message) => violations.push(message));
    }
  }

  for (const descriptor of contract.variables) {
    if (descriptor.isolation !== "environment-specific") continue;
    const production = read("production", descriptor.name);
    for (const target of ["preview", "development"]) {
      const other = read(target, descriptor.name);
      if (!production.present || !other.present) continue;
      if (!production.available || !other.available) {
        if (descriptor.distinct === "required") {
          violations.push(
            `${descriptor.name} cannot be proven distinct between production and ${target}; the audit requires a readable value in both.`
          );
        } else {
          unverified.push(`${descriptor.name} (production/${target} comparison)`);
        }
        continue;
      }
      if (identicalValues(production.value, other.value)) {
        violations.push(
          `${descriptor.name} must use separate production and ${target} values on ${contract.project}.`
        );
        continue;
      }
      distinctnessProofs += 1;
    }
  }

  assertRedacted(violations, secretValues);

  return {
    project: contract.project,
    branchScoped,
    distinctnessProofs,
    unverified,
    violations,
    variables: byTarget.get("production").size
  };
}

const PROJECT_ID_VARIABLES = Object.freeze({
  app: "VERCEL_APP_PROJECT_ID",
  web: "VERCEL_WEB_PROJECT_ID"
});

const PRODUCTION_HOST_VARIABLES = Object.freeze({
  app: ["UREDAN_APP_PRODUCTION_HOST", PRODUCTION_APP_ORIGIN],
  web: ["UREDAN_WEB_PRODUCTION_HOST", PRODUCTION_WEB_ORIGIN]
});

function documentedEnvironmentMapVariables(root) {
  const contents = readFileSync(path.join(root, "docs", "deployment.md"), "utf8");
  const lines = contents.split("\n");
  const start = lines.indexOf("## Environment map");
  if (start === -1) {
    throw new EnvironmentContractError("docs/deployment.md is missing the environment map.");
  }
  const documented = new Set();
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ") || line.startsWith("### ")) break;
    if (!line.startsWith("|")) continue;
    const cell = line.split("|")[1] ?? "";
    for (const match of cell.matchAll(/`([^`]+)`/g)) {
      if (/^[A-Z][A-Z0-9_]*$/.test(match[1])) documented.add(match[1]);
    }
  }
  return documented;
}

export function validateContractSources(root = repositoryRoot) {
  const violations = [];
  const placeholders = readExamplePlaceholders(root);
  const contractNames = new Set();
  for (const group of Object.values(ENVIRONMENT_CONTRACT)) {
    for (const descriptor of group.variables) contractNames.add(descriptor.name);
  }

  for (const name of contractNames) {
    if (!placeholders.has(name)) {
      violations.push(
        `${name} is part of the environment contract but is absent from .env.example.`
      );
    }
  }
  for (const name of placeholders.keys()) {
    if (!contractNames.has(name)) {
      violations.push(
        `${name} is declared in .env.example but is not part of the environment contract.`
      );
    }
  }

  const documented = documentedEnvironmentMapVariables(root);
  for (const name of documented) {
    if (!contractNames.has(name)) {
      violations.push(
        `${name} appears in the docs/deployment.md environment map but is not part of the environment contract.`
      );
    }
  }

  const workflow = readFileSync(
    path.join(root, ".github", "workflows", "release-production.yml"),
    "utf8"
  );
  for (const [variableName, origin] of Object.values(PRODUCTION_HOST_VARIABLES)) {
    const host = workflow.match(new RegExp(`^\\s*${variableName}:\\s*(\\S+)\\s*$`, "m"))?.[1];
    if (!host) {
      violations.push(`${variableName} is missing from the production release workflow.`);
      continue;
    }
    if (`https://${host}` !== origin) {
      violations.push(
        `${variableName} in the production release workflow disagrees with the pinned canonical origin ${origin}.`
      );
    }
  }

  return { documented: documented.size, variables: contractNames.size, violations };
}

export async function fetchProjectEnvironment({
  decryptKeys,
  projectId,
  request = globalThis.fetch,
  teamId,
  token
}) {
  const entries = [];
  let until = null;

  for (let page = 0; page < 25; page += 1) {
    const url = new URL(`/v9/projects/${encodeURIComponent(projectId)}/env`, VERCEL_API_ORIGIN);
    url.searchParams.set("limit", String(VERCEL_ENV_PAGE_SIZE));
    if (teamId) url.searchParams.set("teamId", teamId);
    if (until) url.searchParams.set("until", String(until));

    const response = await request(url.toString(), {
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(API_TIMEOUT_MS)
    });
    if (!response.ok) {
      throw new EnvironmentContractError(
        `Vercel returned HTTP ${response.status} while reading project environment variables.`
      );
    }
    const payload = await response.json();
    if (!Array.isArray(payload?.envs)) {
      throw new EnvironmentContractError(
        "Vercel returned an unexpected project environment payload."
      );
    }
    entries.push(...payload.envs);
    until = payload.pagination?.next ?? null;
    if (!until) break;
  }

  if (until) {
    throw new EnvironmentContractError("Vercel project environment paging did not terminate.");
  }

  const hydrated = [...entries];
  const indexes = hydrated.flatMap((entry, index) =>
    entry.type === "encrypted" &&
    typeof entry.id === "string" &&
    (!decryptKeys || decryptKeys.has(entry.key))
      ? [index]
      : []
  );

  for (let offset = 0; offset < indexes.length; offset += VERCEL_ENV_VALUE_CONCURRENCY) {
    const batch = indexes.slice(offset, offset + VERCEL_ENV_VALUE_CONCURRENCY);
    await Promise.all(
      batch.map(async (index) => {
        const entry = hydrated[index];
        const url = new URL(
          `/v1/projects/${encodeURIComponent(projectId)}/env/${encodeURIComponent(entry.id)}`,
          VERCEL_API_ORIGIN
        );
        if (teamId) url.searchParams.set("teamId", teamId);
        const response = await request(url.toString(), {
          headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(API_TIMEOUT_MS)
        });
        if (!response.ok) {
          throw new EnvironmentContractError(
            `Vercel returned HTTP ${response.status} while reading a project environment value.`
          );
        }
        const detail = await response.json();
        if (detail?.id !== entry.id || detail?.key !== entry.key) {
          throw new EnvironmentContractError(
            "Vercel returned an unexpected project environment value payload."
          );
        }
        hydrated[index] = { ...entry, ...detail };
      })
    );
  }

  return hydrated;
}

export async function auditHostedEnvironments({
  environment = process.env,
  placeholders = readExamplePlaceholders(),
  projects = Object.keys(ENVIRONMENT_CONTRACT),
  request = globalThis.fetch
}) {
  const token = environment.VERCEL_TOKEN?.trim();
  if (!token) {
    throw new EnvironmentContractError(
      "VERCEL_TOKEN is required to audit hosted environment contracts."
    );
  }
  const teamId = environment.VERCEL_ORG_ID?.trim() ?? "";
  const reports = [];

  for (const project of projects) {
    const projectIdVariable = PROJECT_ID_VARIABLES[project];
    const projectId = environment[projectIdVariable]?.trim();
    if (!projectId) {
      throw new EnvironmentContractError(
        `${projectIdVariable} is required to audit hosted environment contracts.`
      );
    }
    const decryptKeys = new Set(
      ENVIRONMENT_CONTRACT[project].variables.map((descriptor) => descriptor.name)
    );
    const entries = await fetchProjectEnvironment({
      decryptKeys,
      projectId,
      request,
      teamId,
      token
    });
    reports.push(evaluateEnvironmentInventory({ entries, placeholders, project }));
  }

  return reports;
}

export function parseEnvironmentContractArguments(argv) {
  const projectKeys = Object.keys(ENVIRONMENT_CONTRACT);
  const options = { mode: "sources", projects: projectKeys };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--sources") {
      options.mode = "sources";
      continue;
    }
    if (argument === "--hosted") {
      options.mode = "hosted";
      continue;
    }
    if (argument === "--project") {
      const value = argv[index + 1];
      if (!value || !Object.hasOwn(ENVIRONMENT_CONTRACT, value)) {
        throw new EnvironmentContractError("--project requires app or web.");
      }
      options.projects = [value];
      index += 1;
      continue;
    }
    throw new EnvironmentContractError(`Unsupported argument ${argument}.`);
  }

  if (options.mode === "sources" && options.projects.length < projectKeys.length) {
    throw new EnvironmentContractError("--project applies only to the hosted audit.");
  }

  return options;
}

async function run() {
  const options = parseEnvironmentContractArguments(process.argv.slice(2));

  if (options.mode === "sources") {
    const result = validateContractSources();
    if (result.violations.length > 0) {
      console.error(result.violations.join("\n"));
      process.exitCode = 1;
      return;
    }
    console.log(
      `Environment contract sources aligned: ${result.variables} contract variables, .env.example, ` +
        `${result.documented} documented environment-map variables, and the pinned production origins.`
    );
    return;
  }

  const reports = await auditHostedEnvironments({ projects: options.projects });
  const violations = reports.flatMap((report) =>
    report.violations.map((violation) => `${report.project}: ${violation}`)
  );
  if (violations.length > 0) {
    console.error(violations.join("\n"));
    process.exitCode = 1;
    return;
  }

  for (const report of reports) {
    console.log(
      `${report.project}: ${report.variables} Production variables, ` +
        `${report.distinctnessProofs} isolation proofs, ${report.branchScoped} branch-scoped entries, ` +
        `${report.unverified.length} values not readable by this audit.`
    );
  }
  console.log("Hosted environment contract audit passed.");
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  run().catch((error) => {
    console.error(
      error instanceof Error ? error.message : "Unknown environment contract audit error."
    );
    process.exitCode = 1;
  });
}
