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
  readonly name?: string | null;
  readonly ownerId: string;
}

export interface AuthorizedMcpApplication {
  readonly applicationId: string;
  readonly clientId: string;
  readonly name: string;
  readonly scopes: readonly string[];
}

export class McpProviderError extends Error {
  readonly operation: string;
  readonly status: number | null;

  constructor(operation: string, status: number | null = null) {
    super("AI access is temporarily unavailable. Please try again later.");
    this.name = "McpProviderError";
    this.operation = operation;
    this.status = status;
  }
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
  const name = input.name ? z.string().trim().min(1).max(200).parse(input.name) : undefined;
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
          email,
          ...(name ? { name } : {})
        },
        user_consent_options: [
          {
            claim: "urn:uredan:owner_id",
            type: "enum",
            label: "Uredan account",
            choices: [{ value: ownerId, label: email }]
          }
        ]
      })
    },
    request
  );
  if (!response.ok) {
    throw new McpProviderError("complete", response.status);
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
  const response = await workosRequest(
    config,
    `https://api.workos.com/user_management/users/${encodeURIComponent(
      user.id
    )}/authorized_applications?limit=100`,
    { method: "GET" },
    request
  );
  if (!response.ok) {
    throw new McpProviderError("list-authorized-applications", response.status);
  }
  let result: z.output<typeof authorizedApplicationsSchema>;
  try {
    result = authorizedApplicationsSchema.parse(await response.json());
  } catch {
    throw new McpProviderError("list-authorized-applications-response", response.status);
  }
  return result.data
    .filter((grant) => grant.oauth_resource === config.resourceUrl)
    .map((grant) => ({
      applicationId: grant.application.id,
      clientId: grant.application.client_id,
      name: grant.application.name,
      scopes: grant.granted_scopes
    }));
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
