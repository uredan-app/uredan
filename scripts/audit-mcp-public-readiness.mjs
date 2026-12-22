import process from "node:process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { uredanMcpAuthorizationScopes } from "../packages/mcp/src/metadata.ts";

const MAX_METADATA_BYTES = 64 * 1_024;
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;
const MCP_RESOURCE_PATH = "/mcp";
const PROTECTED_RESOURCE_METADATA_PATH = "/.well-known/oauth-protected-resource/mcp";

export const REQUIRED_MCP_AUTHORIZATION_SCOPES = Object.freeze([...uredanMcpAuthorizationScopes]);

export class PublicMcpReadinessError extends Error {
  constructor(message) {
    super(message);
    this.name = "PublicMcpReadinessError";
  }
}

function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredArgument(argv, name) {
  const matches = argv.flatMap((argument, index) => (argument === name ? [index] : []));
  if (matches.length !== 1) {
    throw new PublicMcpReadinessError(`${name} is required exactly once.`);
  }
  const value = argv[matches[0] + 1]?.trim();
  if (!value || value.startsWith("--")) {
    throw new PublicMcpReadinessError(`${name} requires a value.`);
  }
  return value;
}

function httpsUrl(value, description) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new PublicMcpReadinessError(`${description} must be an absolute HTTPS URL.`);
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new PublicMcpReadinessError(
      `${description} must be an absolute HTTPS URL without credentials, query, or fragment.`
    );
  }
  return url;
}

export function parsePublicMcpReadinessArguments(argv) {
  const argumentsToParse = argv[0] === "--" ? argv.slice(1) : argv;
  for (let index = 0; index < argumentsToParse.length; index += 2) {
    const argument = argumentsToParse[index];
    if (argument !== "--resource-url") {
      throw new PublicMcpReadinessError(`Unsupported argument ${argument}.`);
    }
  }

  const resourceUrl = httpsUrl(
    requiredArgument(argumentsToParse, "--resource-url"),
    "--resource-url"
  );
  if (resourceUrl.pathname !== MCP_RESOURCE_PATH) {
    throw new PublicMcpReadinessError("--resource-url must use the exact /mcp path.");
  }
  return { resourceUrl: resourceUrl.href };
}

function protectedResourceMetadataUrl(resourceUrl) {
  return new URL(PROTECTED_RESOURCE_METADATA_PATH, resourceUrl.origin).href;
}

function uniqueStrings(value, description) {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.some((entry) => typeof entry !== "string" || entry.trim() !== entry || !entry)
  ) {
    throw new PublicMcpReadinessError(`${description} must be a non-empty string array.`);
  }
  if (new Set(value).size !== value.length) {
    throw new PublicMcpReadinessError(`${description} must not contain duplicates.`);
  }
  return value;
}

function missingValues(actual, required) {
  const values = new Set(actual);
  return required.filter((value) => !values.has(value));
}

function requireValues(actual, required, description) {
  const missing = missingValues(actual, required);
  if (missing.length > 0) {
    throw new PublicMcpReadinessError(
      `${description} missing required values: ${missing.join(", ")}.`
    );
  }
}

async function boundedResponseText(response, description) {
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_METADATA_BYTES) {
    throw new PublicMcpReadinessError(`${description} exceeded the response-size limit.`);
  }

  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_METADATA_BYTES) {
        await reader.cancel();
        throw new PublicMcpReadinessError(`${description} exceeded the response-size limit.`);
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return text;
  } catch (error) {
    if (error instanceof PublicMcpReadinessError) throw error;
    throw new PublicMcpReadinessError(`${description} response could not be read safely.`);
  } finally {
    reader.releaseLock();
  }
}

async function publicRequest({ description, options, request, timeoutMs, url }) {
  try {
    return await request(url, {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch {
    throw new PublicMcpReadinessError(`${description} could not reach the public endpoint.`);
  }
}

async function jsonResponse({ description, expectedStatus, options, request, timeoutMs, url }) {
  const response = await publicRequest({ description, options, request, timeoutMs, url });
  if (response.status !== expectedStatus) {
    throw new PublicMcpReadinessError(
      `${description} returned HTTP ${response.status}; expected ${expectedStatus}.`
    );
  }
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.includes("application/json")) {
    throw new PublicMcpReadinessError(`${description} did not return application/json.`);
  }

  const text = await boundedResponseText(response, description);
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new PublicMcpReadinessError(`${description} returned invalid JSON.`);
  }
  if (!isObject(value)) {
    throw new PublicMcpReadinessError(`${description} must return a JSON object.`);
  }
  return { response, value };
}

function validateProtectedResourceMetadata({ metadata, metadataUrl, resourceUrl }) {
  if (metadata.resource !== resourceUrl.href) {
    throw new PublicMcpReadinessError(
      "Protected-resource metadata does not identify the exact MCP resource URL."
    );
  }

  const authorizationServers = uniqueStrings(
    metadata.authorization_servers,
    "Protected-resource authorization_servers"
  );
  if (authorizationServers.length !== 1) {
    throw new PublicMcpReadinessError(
      "Protected-resource metadata must identify exactly one authorization server."
    );
  }
  const authorizationServer = httpsUrl(
    authorizationServers[0],
    "Protected-resource authorization server"
  );
  if (authorizationServer.pathname !== "/") {
    throw new PublicMcpReadinessError(
      "Protected-resource authorization server must be an HTTPS origin."
    );
  }

  const bearerMethods = uniqueStrings(
    metadata.bearer_methods_supported,
    "Protected-resource bearer_methods_supported"
  );
  requireValues(bearerMethods, ["header"], "Protected-resource bearer methods");

  const scopes = uniqueStrings(metadata.scopes_supported, "Protected-resource scopes_supported");
  requireValues(scopes, REQUIRED_MCP_AUTHORIZATION_SCOPES, "Protected-resource scopes");
  const unexpectedScopes = missingValues(REQUIRED_MCP_AUTHORIZATION_SCOPES, scopes);
  if (unexpectedScopes.length > 0) {
    throw new PublicMcpReadinessError(
      `Protected-resource metadata has unexpected scopes: ${unexpectedScopes.join(", ")}.`
    );
  }

  return {
    authorizationServer,
    metadataUrl,
    scopes
  };
}

function sameOriginEndpoint(metadata, field, authorizationServer) {
  if (typeof metadata[field] !== "string") {
    throw new PublicMcpReadinessError(`Authorization metadata ${field} is required.`);
  }
  const endpoint = httpsUrl(metadata[field], `Authorization metadata ${field}`);
  if (endpoint.origin !== authorizationServer.origin) {
    throw new PublicMcpReadinessError(
      `Authorization metadata ${field} must use the authorization-server origin.`
    );
  }
}

function validateAuthorizationServerMetadata({ authorizationServer, metadata, resourceScopes }) {
  if (metadata.issuer !== authorizationServer.origin) {
    throw new PublicMcpReadinessError(
      "Authorization metadata issuer does not match the protected-resource authorization server."
    );
  }

  for (const field of [
    "authorization_endpoint",
    "jwks_uri",
    "registration_endpoint",
    "token_endpoint"
  ]) {
    sameOriginEndpoint(metadata, field, authorizationServer);
  }
  if (metadata.client_id_metadata_document_supported !== true) {
    throw new PublicMcpReadinessError(
      "Authorization metadata must enable Client ID Metadata Documents."
    );
  }

  const scopes = uniqueStrings(metadata.scopes_supported, "Authorization scopes_supported");
  requireValues(scopes, resourceScopes, "Authorization server scopes");
  requireValues(
    uniqueStrings(metadata.code_challenge_methods_supported, "Authorization PKCE methods"),
    ["S256"],
    "Authorization PKCE methods"
  );
  requireValues(
    uniqueStrings(metadata.response_types_supported, "Authorization response types"),
    ["code"],
    "Authorization response types"
  );
  requireValues(
    uniqueStrings(metadata.grant_types_supported, "Authorization grant types"),
    ["authorization_code", "refresh_token"],
    "Authorization grant types"
  );
  requireValues(
    uniqueStrings(
      metadata.token_endpoint_auth_methods_supported,
      "Authorization token endpoint auth methods"
    ),
    ["none"],
    "Authorization token endpoint auth methods"
  );
}

function challengeParameter(header, name) {
  const match = header.match(new RegExp(`(?:^|[,\\s])${name}="([^"]+)"`));
  return match?.[1] ?? null;
}

async function validateUnauthenticatedChallenge({
  disabled = false,
  metadataUrl,
  request,
  resourceUrl,
  timeoutMs
}) {
  const { response, value } = await jsonResponse({
    description: "Unauthenticated MCP challenge",
    expectedStatus: disabled ? 404 : 401,
    options: {
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "uredan-public-readiness-audit", version: "1.0.0" }
        }
      }),
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "User-Agent": "uredan-public-mcp-readiness-audit"
      },
      method: "POST"
    },
    request,
    timeoutMs,
    url: resourceUrl.href
  });

  if (!response.headers.get("cache-control")?.toLowerCase().includes("no-store")) {
    throw new PublicMcpReadinessError("Unauthenticated MCP challenge must disable caching.");
  }
  if (disabled) return;
  if (value.error !== "invalid_token") {
    throw new PublicMcpReadinessError(
      "Unauthenticated MCP challenge must return the generic invalid_token error."
    );
  }

  const challenge = response.headers.get("www-authenticate") ?? "";
  if (!/^Bearer\b/.test(challenge)) {
    throw new PublicMcpReadinessError(
      "Unauthenticated MCP challenge must use the Bearer authentication scheme."
    );
  }
  if (challengeParameter(challenge, "error") !== "invalid_token") {
    throw new PublicMcpReadinessError(
      "Unauthenticated MCP challenge must advertise invalid_token."
    );
  }
  if (challengeParameter(challenge, "resource_metadata") !== metadataUrl) {
    throw new PublicMcpReadinessError(
      "Unauthenticated MCP challenge does not advertise the exact protected-resource metadata URL."
    );
  }
}

export async function auditPublicMcpReadiness({
  request = globalThis.fetch,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  resourceUrl
}) {
  if (!Number.isSafeInteger(requestTimeoutMs) || requestTimeoutMs <= 0) {
    throw new PublicMcpReadinessError("requestTimeoutMs must be a positive integer.");
  }
  const normalizedResourceUrl = httpsUrl(resourceUrl, "resourceUrl");
  if (normalizedResourceUrl.pathname !== MCP_RESOURCE_PATH) {
    throw new PublicMcpReadinessError("resourceUrl must use the exact /mcp path.");
  }
  const metadataUrl = protectedResourceMetadataUrl(normalizedResourceUrl);

  const protectedResource = await jsonResponse({
    description: "Protected-resource metadata",
    expectedStatus: 200,
    options: {
      headers: {
        Accept: "application/json",
        "User-Agent": "uredan-public-mcp-readiness-audit"
      }
    },
    request,
    timeoutMs: requestTimeoutMs,
    url: metadataUrl
  });
  if (
    !protectedResource.response.headers.get("cache-control")?.toLowerCase().includes("no-store")
  ) {
    throw new PublicMcpReadinessError("Protected-resource metadata must disable caching.");
  }
  const resource = validateProtectedResourceMetadata({
    metadata: protectedResource.value,
    metadataUrl,
    resourceUrl: normalizedResourceUrl
  });

  const authorizationMetadataUrl = new URL(
    "/.well-known/oauth-authorization-server",
    resource.authorizationServer
  ).href;
  const authorization = await jsonResponse({
    description: "Authorization-server metadata",
    expectedStatus: 200,
    options: {
      headers: {
        Accept: "application/json",
        "User-Agent": "uredan-public-mcp-readiness-audit"
      }
    },
    request,
    timeoutMs: requestTimeoutMs,
    url: authorizationMetadataUrl
  });
  validateAuthorizationServerMetadata({
    authorizationServer: resource.authorizationServer,
    metadata: authorization.value,
    resourceScopes: resource.scopes
  });

  await validateUnauthenticatedChallenge({
    metadataUrl,
    request,
    resourceUrl: normalizedResourceUrl,
    timeoutMs: requestTimeoutMs
  });

  return {
    authorizationServer: resource.authorizationServer.origin,
    metadataUrl,
    resourceUrl: normalizedResourceUrl.href,
    scopes: resource.scopes
  };
}

// A release may intentionally disable MCP. The standalone public audit always requires it.
export async function verifyMcpRelease({ appOrigin, request = globalThis.fetch }) {
  const resourceUrl = new URL(MCP_RESOURCE_PATH, httpsUrl(appOrigin, "appOrigin"));
  const response = await publicRequest({
    description: "MCP method check",
    options: { headers: { Accept: "application/json" } },
    request,
    timeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
    url: resourceUrl.href
  });
  if (
    response.status === 404 &&
    response.headers.get("x-uredan-mcp-disabled") === "true" &&
    response.headers.get("cache-control")?.toLowerCase().includes("no-store")
  ) {
    await validateUnauthenticatedChallenge({
      disabled: true,
      request,
      resourceUrl,
      timeoutMs: DEFAULT_REQUEST_TIMEOUT_MS
    });
    return "disabled";
  }
  if (response.status !== 405 || response.headers.get("allow") !== "POST") {
    throw new PublicMcpReadinessError(
      `MCP method check returned HTTP ${response.status}; expected 405 with Allow: POST.`
    );
  }
  await auditPublicMcpReadiness({ request, resourceUrl: resourceUrl.href });
  return "ready";
}

async function run() {
  const { resourceUrl } = parsePublicMcpReadinessArguments(process.argv.slice(2));
  const result = await auditPublicMcpReadiness({ resourceUrl });
  console.log(
    `MCP public readiness audit passed for ${result.resourceUrl} with ${result.scopes.length} scopes.`
  );
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  run().catch((error) => {
    console.error(error instanceof Error ? error.message : "Unknown MCP readiness audit error.");
    process.exitCode = 1;
  });
}
