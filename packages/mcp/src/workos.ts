import { z } from "zod";

import type { WorkosMcpConfig } from "./config";

const externalAuthIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9._~-]+$/);
const ownerIdSchema = z.uuid();
const providerIdSchema = z.string().trim().min(1).max(500);
const providerRequestIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/);
const completeErrorCodeSchema = z.enum([
  "external_auth_session_already_completed",
  "user_consent_options_not_supported",
  "email_change_not_allowed",
  "email_not_available",
  "invalid_email"
]);
const completeErrorResponseSchema = z.object({ code: completeErrorCodeSchema }).strip();
const completeResponseSchema = z.object({ redirect_uri: z.url() }).strict();
const workosUserSchema = z
  .object({
    id: providerIdSchema,
    external_id: ownerIdSchema.nullable().optional()
  })
  .passthrough();
const connectApplicationSchema = z
  .object({
    id: providerIdSchema,
    client_id: providerIdSchema,
    name: z.string().trim().min(1).max(200)
  })
  .passthrough();
const authorizedApplicationsSchema = z
  .object({
    data: z.array(
      z
        .object({
          granted_scopes: z.array(z.string().trim().min(1).max(200)),
          oauth_resource: z.url().nullable().optional(),
          application: connectApplicationSchema
        })
        .passthrough()
    )
  })
  .passthrough();

export interface CompleteStandaloneConnectInput {
  readonly email: string;
  readonly externalAuthId: string;
  readonly ownerId: string;
}

export interface AuthorizedMcpApplication {
  readonly applicationId: string;
  readonly clientId: string;
  readonly name: string;
  readonly scopes: readonly string[];
}

export interface ResolvedStandaloneConnectAuthorization {
  readonly ownerId: string;
  readonly scopes: readonly string[];
}

export class McpProviderError extends Error {
  readonly code: string | null;
  readonly operation: string;
  readonly requestId: string | null;
  readonly status: number | null;

  constructor(
    operation: string,
    status: number | null = null,
    details: { readonly code?: string | null; readonly requestId?: string | null } = {}
  ) {
    super("AI access is temporarily unavailable. Please try again later.");
    this.name = "McpProviderError";
    this.code = details.code ?? null;
    this.operation = operation;
    this.requestId = details.requestId ?? null;
    this.status = status;
  }
}

async function completeErrorDetails(response: Response): Promise<{
  readonly code: z.output<typeof completeErrorCodeSchema> | null;
  readonly requestId: string | null;
}> {
  const parsedRequestId = providerRequestIdSchema.safeParse(response.headers.get("x-request-id"));
  let code: z.output<typeof completeErrorCodeSchema> | null = null;
  try {
    const parsedBody = completeErrorResponseSchema.safeParse(await response.json());
    if (parsedBody.success) code = parsedBody.data.code;
  } catch {
    // Provider messages and malformed bodies are intentionally discarded.
  }
  return {
    code,
    requestId: parsedRequestId.success ? parsedRequestId.data : null
  };
}

async function workosRequest(
  config: WorkosMcpConfig,
  url: URL | string,
  init: RequestInit,
  request: typeof fetch
): Promise<Response> {
  let response: Response;
  try {
    response = await request(url, {
      ...init,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${config.apiKey}`,
        ...init.headers
      },
      redirect: "error",
      signal: init.signal ?? AbortSignal.timeout(8_000)
    });
  } catch {
    throw new McpProviderError("request");
  }
  return response;
}

export async function completeStandaloneConnect(
  config: WorkosMcpConfig,
  input: CompleteStandaloneConnectInput,
  request: typeof fetch = fetch
): Promise<string> {
  const externalAuthId = externalAuthIdSchema.parse(input.externalAuthId);
  const ownerId = ownerIdSchema.parse(input.ownerId);
  const email = z.email().parse(input.email);
  const response = await workosRequest(
    config,
    "https://api.workos.com/authkit/oauth2/complete",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        external_auth_id: externalAuthId,
        user: {
          id: ownerId,
          email
        }
      })
    },
    request
  );
  if (!response.ok) {
    throw new McpProviderError("complete", response.status, await completeErrorDetails(response));
  }

  let result: z.output<typeof completeResponseSchema>;
  try {
    result = completeResponseSchema.parse(await response.json());
  } catch {
    throw new McpProviderError("complete-response", response.status);
  }
  const redirect = new URL(result.redirect_uri);
  if (redirect.protocol !== "https:" || redirect.origin !== config.authKitDomain) {
    throw new McpProviderError("unsafe-redirect");
  }
  return redirect.toString();
}

export async function resolveStandaloneConnectOwnerId(
  config: WorkosMcpConfig,
  providerUserId: string,
  request: typeof fetch = fetch
): Promise<string> {
  const userId = providerIdSchema.parse(providerUserId);
  const response = await workosRequest(
    config,
    `https://api.workos.com/user_management/users/${encodeURIComponent(userId)}`,
    { method: "GET" },
    request
  );
  if (!response.ok) throw new McpProviderError("get-user", response.status);
  try {
    const user = workosUserSchema.parse(await response.json());
    if (user.id !== userId) throw new Error("Unexpected WorkOS user.");
    return ownerIdSchema.parse(user.external_id);
  } catch {
    throw new McpProviderError("get-user-response", response.status);
  }
}

async function getAuthorizedApplicationsForUser(
  config: WorkosMcpConfig,
  userId: string,
  request: typeof fetch
): Promise<z.output<typeof authorizedApplicationsSchema>["data"]> {
  const response = await workosRequest(
    config,
    `https://api.workos.com/user_management/users/${encodeURIComponent(
      providerIdSchema.parse(userId)
    )}/authorized_applications?limit=100`,
    { method: "GET" },
    request
  );
  if (!response.ok) {
    throw new McpProviderError("list-authorized-applications", response.status);
  }
  try {
    return authorizedApplicationsSchema.parse(await response.json()).data;
  } catch {
    throw new McpProviderError("list-authorized-applications-response", response.status);
  }
}

export async function resolveStandaloneConnectAuthorization(
  config: WorkosMcpConfig,
  input: { readonly ownerId: string; readonly clientId: string },
  request: typeof fetch = fetch
): Promise<ResolvedStandaloneConnectAuthorization> {
  const ownerId = ownerIdSchema.parse(input.ownerId);
  const clientId = providerIdSchema.parse(input.clientId);
  const user = await getWorkosUser(config, ownerId, request);
  if (!user) throw new McpProviderError("get-user", 404);
  if (user.external_id !== ownerId) {
    throw new McpProviderError("get-user-response", 200);
  }
  const grants = await getAuthorizedApplicationsForUser(config, user.id, request);
  const clientGrants = grants.filter((grant) => grant.application.client_id === clientId);
  const exactMatches = clientGrants.filter((grant) => grant.oauth_resource === config.resourceUrl);
  const resourceLessMatches = clientGrants.filter((grant) => grant.oauth_resource == null);
  const match =
    exactMatches.length === 1
      ? exactMatches[0]
      : exactMatches.length === 0 && resourceLessMatches.length === 1
        ? resourceLessMatches[0]
        : undefined;
  if (!match) {
    throw new McpProviderError("resolve-authorization-response", 200);
  }

  return {
    ownerId,
    scopes: match.granted_scopes
  };
}

async function getWorkosUser(
  config: WorkosMcpConfig,
  ownerId: string,
  request: typeof fetch
): Promise<z.output<typeof workosUserSchema> | null> {
  const response = await workosRequest(
    config,
    `https://api.workos.com/user_management/users/external_id/${encodeURIComponent(
      ownerIdSchema.parse(ownerId)
    )}`,
    { method: "GET" },
    request
  );
  if (response.status === 404) return null;
  if (!response.ok) throw new McpProviderError("get-user", response.status);
  try {
    return workosUserSchema.parse(await response.json());
  } catch {
    throw new McpProviderError("get-user-response", response.status);
  }
}

export async function listAuthorizedMcpApplications(
  config: WorkosMcpConfig,
  ownerId: string,
  request: typeof fetch = fetch
): Promise<readonly AuthorizedMcpApplication[]> {
  const user = await getWorkosUser(config, ownerId, request);
  if (!user) return [];
  const grants = await getAuthorizedApplicationsForUser(config, user.id, request);
  const grouped = new Map<
    string,
    Array<z.output<typeof authorizedApplicationsSchema>["data"][number]>
  >();
  for (const grant of grants) {
    if (grant.oauth_resource !== config.resourceUrl && grant.oauth_resource != null) continue;
    const applicationGrants = grouped.get(grant.application.id) ?? [];
    applicationGrants.push(grant);
    grouped.set(grant.application.id, applicationGrants);
  }
  return [...grouped.values()].flatMap((applicationGrants) => {
    const exactMatches = applicationGrants.filter(
      (grant) => grant.oauth_resource === config.resourceUrl
    );
    const resourceLessMatches = applicationGrants.filter((grant) => grant.oauth_resource == null);
    const grant =
      exactMatches.length === 1
        ? exactMatches[0]
        : exactMatches.length === 0 && resourceLessMatches.length === 1
          ? resourceLessMatches[0]
          : undefined;
    return grant
      ? [
          {
            applicationId: grant.application.id,
            clientId: grant.application.client_id,
            name: grant.application.name,
            scopes: grant.granted_scopes
          }
        ]
      : [];
  });
}

export async function revokeAuthorizedMcpApplication(
  config: WorkosMcpConfig,
  input: { ownerId: string; applicationId: string },
  request: typeof fetch = fetch
): Promise<void> {
  const ownerId = ownerIdSchema.parse(input.ownerId);
  const applicationId = providerIdSchema.parse(input.applicationId);
  const user = await getWorkosUser(config, ownerId, request);
  if (!user) return;

  const response = await workosRequest(
    config,
    `https://api.workos.com/user_management/users/${encodeURIComponent(
      user.id
    )}/authorized_applications/${encodeURIComponent(applicationId)}`,
    { method: "DELETE" },
    request
  );
  if (response.status !== 404 && !response.ok) {
    throw new McpProviderError("revoke-application", response.status);
  }
}

export async function deleteStandaloneConnectUser(
  config: WorkosMcpConfig,
  ownerId: string,
  request: typeof fetch = fetch
): Promise<void> {
  const user = await getWorkosUser(config, ownerId, request);
  if (!user) return;
  const response = await workosRequest(
    config,
    `https://api.workos.com/user_management/users/${encodeURIComponent(user.id)}`,
    { method: "DELETE" },
    request
  );
  if (response.status !== 404 && !response.ok) {
    throw new McpProviderError("delete-user", response.status);
  }
}

export { externalAuthIdSchema };
