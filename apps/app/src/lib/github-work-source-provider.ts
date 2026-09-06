import { createHash, createHmac, createPrivateKey, timingSafeEqual } from "node:crypto";

import { importPKCS8, SignJWT } from "jose";
import { z } from "zod";

import type { GithubLiveConfig } from "./work-source-config";

const API_ORIGIN = "https://api.github.com";
const GRAPHQL_ENDPOINT = `${API_ORIGIN}/graphql`;
const AUTHORIZATION_ENDPOINT = "https://github.com/login/oauth/authorize";
const TOKEN_ENDPOINT = "https://github.com/login/oauth/access_token";
const REQUEST_TIMEOUT_MS = 5_000;
const RESPONSE_LIMIT_BYTES = 5 * 1024 * 1024;
const MAX_PAGES = 100;

type ProviderFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const tokenSchema = z
  .object({
    access_token: z.string().trim().min(1).max(4_096),
    expires_in: z.number().int().positive().max(86_400),
    refresh_token: z.string().trim().min(1).max(4_096),
    refresh_token_expires_in: z
      .number()
      .int()
      .positive()
      .max(366 * 24 * 60 * 60),
    token_type: z.literal("bearer")
  })
  .passthrough();
const oauthErrorSchema = z.object({ error: z.string().trim().min(1).max(100) }).passthrough();
const oauthFailureReasonSchema = z.enum([
  "access_denied",
  "authorization_pending",
  "bad_refresh_token",
  "bad_verification_code",
  "device_flow_disabled",
  "expired_token",
  "incorrect_client_credentials",
  "incorrect_device_code",
  "redirect_uri_mismatch",
  "slow_down",
  "unsupported_grant_type",
  "unverified_user_email"
]);

const githubOwnerSchema = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,99})$/);
const githubActorLoginSchema = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,99})(?:\[bot\])?$/);
const githubRepositoryNameSchema = z.string().regex(/^[A-Za-z0-9._-]{1,100}$/);

const userSchema = z
  .object({ id: z.number().int().positive(), login: githubOwnerSchema })
  .passthrough();

const installationSchema = z
  .object({
    id: z.number().int().positive(),
    account: z.object({ login: githubOwnerSchema }).passthrough(),
    repository_selection: z.enum(["all", "selected"]),
    suspended_at: z.string().nullable().optional()
  })
  .passthrough();

const installationsPageSchema = z
  .object({ installations: z.array(installationSchema).max(100), total_count: z.number().int() })
  .passthrough();

const installationTokenSchema = z
  .object({ token: z.string().min(1).max(4_096), expires_at: z.iso.datetime({ offset: true }) })
  .passthrough();

const repositorySchema = z
  .object({
    node_id: z.string().min(1).max(256),
    name: githubRepositoryNameSchema,
    owner: z.object({ login: githubOwnerSchema }).passthrough()
  })
  .passthrough();

const repositoriesPageSchema = z
  .object({ repositories: z.array(repositorySchema).max(100), total_count: z.number().int() })
  .passthrough();

const boundedProviderText = (maximum: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(maximum)
    .overwrite((value) => value.normalize("NFC"))
    .refine(
      (value) =>
        [...value].every((character) => {
          const codePoint = character.codePointAt(0)!;
          return codePoint > 31 && codePoint !== 127;
        }),
      "Unexpected control character."
    );

export async function mapWithConcurrency<Input, Output>(
  values: readonly Input[],
  concurrency: number,
  operation: (value: Input) => Promise<Output>
): Promise<Output[]> {
  const output = new Array<Output>(values.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(concurrency, values.length) }, async () => {
    for (;;) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= values.length) return;
      output[index] = await operation(values[index]!);
    }
  });
  await Promise.all(workers);
  return output;
}

const actorSchema = z.object({ login: githubActorLoginSchema }).passthrough();
const issueSchema = z
  .object({
    node_id: z.string().min(1).max(256),
    number: z.number().int().positive(),
    title: boundedProviderText(500),
    state: z.enum(["open", "closed"]),
    html_url: z.url().max(2_048),
    updated_at: z.iso.datetime({ offset: true }),
    user: actorSchema,
    assignees: z.array(actorSchema).max(100),
    pull_request: z.unknown().optional()
  })
  .passthrough();

const pullSchema = z
  .object({
    node_id: z.string().min(1).max(256),
    number: z.number().int().positive(),
    title: boundedProviderText(500),
    state: z.enum(["open", "closed"]),
    draft: z.boolean().nullable(),
    merged_at: z.iso.datetime({ offset: true }).nullable(),
    html_url: z.url().max(2_048),
    updated_at: z.iso.datetime({ offset: true }),
    user: actorSchema,
    assignees: z.array(actorSchema).max(100),
    requested_reviewers: z.array(actorSchema).max(100)
  })
  .passthrough();
const discussionNodeSchema = z
  .object({
    id: z.string().min(1).max(256),
    number: z.number().int().positive(),
    title: boundedProviderText(500),
    url: z.url().max(2_048),
    updatedAt: z.iso.datetime({ offset: true }),
    closed: z.boolean(),
    author: actorSchema.nullable()
  })
  .passthrough();
const listDiscussionsDataSchema = z
  .object({
    repository: z
      .object({
        discussions: z
          .object({
            pageInfo: z
              .object({
                hasNextPage: z.boolean(),
                endCursor: z.string().min(1).max(256).nullable()
              })
              .strict(),
            nodes: z.array(discussionNodeSchema.nullable()).max(100)
          })
          .passthrough()
      })
      .passthrough()
      .nullable()
  })
  .passthrough();
const getDiscussionDataSchema = z
  .object({
    repository: z
      .object({
        discussion: discussionNodeSchema.nullable()
      })
      .passthrough()
      .nullable()
  })
  .passthrough();
const graphqlErrorSchema = z
  .object({
    type: z.string().trim().min(1).max(100).optional(),
    message: z.string().trim().min(1).max(500)
  })
  .passthrough();

const LIST_DISCUSSIONS_QUERY = `query UredanGithubDiscussions($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    discussions(first: 100, after: $after, states: [OPEN], orderBy: {field: UPDATED_AT, direction: DESC}) {
      pageInfo { hasNextPage endCursor }
      nodes { id number title url updatedAt closed author { login } }
    }
  }
}`;
const GET_DISCUSSION_QUERY = `query UredanGithubDiscussion($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    discussion(number: $number) {
      id number title url updatedAt closed author { login }
    }
  }
}`;

export class GithubProviderError extends Error {
  readonly retryAt: Date | null;
  readonly failureReason: GithubOauthFailureReason | null;

  constructor(
    readonly code:
      | "invalid_configuration"
      | "invalid_grant"
      | "provider_response"
      | "rate_limited"
      | "resource_unavailable"
      | "reconnect_required",
    message: string,
    options?: ErrorOptions & { failureReason?: GithubOauthFailureReason; retryAt?: Date }
  ) {
    super(message, options);
    this.name = "GithubProviderError";
    this.retryAt = options?.retryAt ?? null;
    this.failureReason = options?.failureReason ?? null;
  }
}

export type GithubOauthFailureReason =
  | z.infer<typeof oauthFailureReasonSchema>
  | "http_error"
  | "invalid_response"
  | "unknown_oauth_error";

export type GithubUserGrant = Readonly<{
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: Date;
  refreshTokenExpiresAt: Date;
}>;

export type GithubIdentity = Readonly<{ id: string; login: string }>;
export type GithubInstallation = Readonly<{
  id: string;
  accountLabel: string;
  repositorySelection: "all" | "selected";
  suspended: boolean;
}>;
export type GithubRepository = Readonly<{
  nodeId: string;
  owner: string;
  name: string;
}>;
export type GithubWorkItem = Readonly<{
  repositoryNodeId: string;
  itemNodeId: string;
  repositoryOwner: string;
  repositoryName: string;
  itemNumber: number;
  itemKind: "issue" | "pull_request" | "discussion";
  title: string;
  lifecycleState: "open" | "draft" | "closed" | "merged";
  externalUrl: string;
  providerUpdatedAt: Date;
  relationship: "none" | "assigned" | "review_requested" | "author";
}>;
export type GithubWorkItemLocator = Readonly<{
  itemNodeId: string;
  itemNumber: number;
  itemKind: "issue" | "pull_request" | "discussion";
}>;

const workItemLocatorSchema = z
  .object({
    itemNodeId: z.string().min(1).max(256),
    itemNumber: z.number().int().positive().max(2_147_483_647),
    itemKind: z.enum(["issue", "pull_request", "discussion"])
  })
  .strict();

function challenge(verifier: string): string {
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(verifier)) {
    throw new GithubProviderError("invalid_configuration", "The OAuth PKCE verifier is invalid.");
  }
  return createHash("sha256").update(verifier).digest("base64url");
}

export function buildGithubAuthorizationUrl(
  config: Pick<GithubLiveConfig, "clientId" | "callbackUrl">,
  state: string,
  verifier: string
): string {
  const url = new URL(AUTHORIZATION_ENDPOINT);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.callbackUrl);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge(verifier));
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

async function boundedJson(response: Response): Promise<unknown> {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > RESPONSE_LIMIT_BYTES) {
    throw new GithubProviderError("provider_response", "GitHub returned an oversized response.");
  }
  const text = await response.text();
  if (Buffer.byteLength(text, "utf8") > RESPONSE_LIMIT_BYTES) {
    throw new GithubProviderError("provider_response", "GitHub returned an oversized response.");
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new GithubProviderError("provider_response", "GitHub returned invalid JSON.");
  }
}

export function githubRateLimitRetryAt(headers: Headers, now = new Date()): Date {
  const candidates: number[] = [];
  const retryAfter = headers.get("retry-after")?.trim();
  if (retryAfter) {
    if (/^\d+$/.test(retryAfter)) candidates.push(now.getTime() + Number(retryAfter) * 1_000);
    else {
      const parsed = Date.parse(retryAfter);
      if (Number.isFinite(parsed)) candidates.push(parsed);
    }
  }
  const reset = headers.get("x-ratelimit-reset")?.trim();
  if (reset && /^\d+$/.test(reset)) candidates.push(Number(reset) * 1_000);
  const requested = candidates.length > 0 ? Math.max(...candidates) : now.getTime() + 60_000;
  return new Date(Math.min(Math.max(requested, now.getTime() + 1_000), now.getTime() + 86_400_000));
}

async function requestJson(
  fetchProvider: ProviderFetch,
  url: string | URL,
  token: string,
  init: RequestInit = {}
): Promise<unknown> {
  const response = await fetchProvider(url, {
    ...init,
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "Uredan-GitHub-Integration",
      "X-GitHub-Api-Version": "2022-11-28",
      ...init.headers
    }
  });
  if (response.status === 401) {
    throw new GithubProviderError("reconnect_required", "GitHub authorization must be renewed.");
  }
  if (
    response.status === 429 ||
    (response.status === 403 &&
      (response.headers.get("x-ratelimit-remaining") === "0" ||
        response.headers.has("retry-after")))
  ) {
    throw new GithubProviderError("rate_limited", "GitHub temporarily limited this integration.", {
      retryAt: githubRateLimitRetryAt(response.headers)
    });
  }
  if (response.status === 404 || response.status === 410) {
    throw new GithubProviderError(
      "resource_unavailable",
      "The requested GitHub resource is no longer available."
    );
  }
  if (!response.ok) {
    throw new GithubProviderError("provider_response", `GitHub returned HTTP ${response.status}.`);
  }
  return boundedJson(response);
}

async function requestGraphql(
  fetchProvider: ProviderFetch,
  token: string,
  query: string,
  variables: Record<string, unknown>
): Promise<{ data: unknown; errors: z.output<typeof graphqlErrorSchema>[] }> {
  const value = await requestJson(fetchProvider, GRAPHQL_ENDPOINT, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables })
  });
  const parsed = z
    .object({
      data: z.unknown().optional(),
      errors: z.array(graphqlErrorSchema).max(50).optional()
    })
    .passthrough()
    .safeParse(value);
  if (!parsed.success) {
    throw new GithubProviderError("provider_response", "GitHub returned invalid GraphQL JSON.");
  }
  return { data: parsed.data.data ?? null, errors: parsed.data.errors ?? [] };
}

function discussionsUnavailable(errors: readonly z.output<typeof graphqlErrorSchema>[]): boolean {
  return errors.some((error) => {
    const type = error.type?.toUpperCase() ?? "";
    const message = error.message.toLowerCase();
    return (
      type === "FORBIDDEN" ||
      type === "NOT_FOUND" ||
      message.includes("discussions") ||
      message.includes("not enabled") ||
      message.includes("resource not accessible")
    );
  });
}

function oauthFailureReason(value: unknown): GithubOauthFailureReason {
  const parsed = oauthErrorSchema.safeParse(value);
  if (!parsed.success) return "invalid_response";
  const reason = oauthFailureReasonSchema.safeParse(parsed.data.error);
  return reason.success ? reason.data : "unknown_oauth_error";
}

function grantFromToken(
  value: unknown,
  rejectionCode: "invalid_grant" | "reconnect_required",
  now = new Date()
): GithubUserGrant {
  const parsed = tokenSchema.safeParse(value);
  if (!parsed.success) {
    throw new GithubProviderError(rejectionCode, "GitHub rejected the OAuth grant.", {
      failureReason: oauthFailureReason(value)
    });
  }
  const token = parsed.data;
  return {
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    accessTokenExpiresAt: new Date(now.getTime() + token.expires_in * 1_000),
    refreshTokenExpiresAt: new Date(now.getTime() + token.refresh_token_expires_in * 1_000)
  };
}

export async function exchangeGithubCode(
  fetchProvider: ProviderFetch,
  config: Pick<GithubLiveConfig, "clientId" | "clientSecret" | "callbackUrl">,
  code: string,
  verifier: string,
  now = new Date()
): Promise<GithubUserGrant> {
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    code,
    redirect_uri: config.callbackUrl,
    code_verifier: verifier
  });
  const response = await fetchProvider(TOKEN_ENDPOINT, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body
  });
  const value = await boundedJson(response);
  if (!response.ok) {
    const reason = oauthFailureReason(value);
    throw new GithubProviderError("invalid_grant", "GitHub rejected the OAuth code.", {
      failureReason: reason === "invalid_response" ? "http_error" : reason
    });
  }
  return grantFromToken(value, "invalid_grant", now);
}

export async function refreshGithubGrant(
  fetchProvider: ProviderFetch,
  config: Pick<GithubLiveConfig, "clientId" | "clientSecret">,
  refreshToken: string,
  now = new Date()
): Promise<GithubUserGrant> {
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    grant_type: "refresh_token",
    refresh_token: refreshToken
  });
  const response = await fetchProvider(TOKEN_ENDPOINT, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body
  });
  const value = await boundedJson(response);
  if (!response.ok) {
    const reason = oauthFailureReason(value);
    throw new GithubProviderError("reconnect_required", "GitHub authorization must be renewed.", {
      failureReason: reason === "invalid_response" ? "http_error" : reason
    });
  }
  return grantFromToken(value, "reconnect_required", now);
}

export async function revokeGithubGrant(
  fetchProvider: ProviderFetch,
  config: Pick<GithubLiveConfig, "clientId" | "clientSecret">,
  accessToken: string
): Promise<boolean> {
  const response = await fetchProvider(
    `${API_ORIGIN}/applications/${encodeURIComponent(config.clientId)}/grant`,
    {
      method: "DELETE",
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`, "utf8").toString("base64")}`,
        "Content-Type": "application/json",
        "User-Agent": "Uredan-GitHub-Integration",
        "X-GitHub-Api-Version": "2022-11-28"
      },
      body: JSON.stringify({ access_token: accessToken })
    }
  );
  return response.status === 204;
}

export async function getGithubIdentity(
  fetchProvider: ProviderFetch,
  accessToken: string
): Promise<GithubIdentity> {
  const user = userSchema.parse(
    await requestJson(fetchProvider, `${API_ORIGIN}/user`, accessToken)
  );
  return { id: String(user.id), login: user.login };
}

export async function listGithubInstallations(
  fetchProvider: ProviderFetch,
  accessToken: string
): Promise<GithubInstallation[]> {
  const installations: z.output<typeof installationSchema>[] = [];
  for (let pageNumber = 1; pageNumber <= MAX_PAGES; pageNumber += 1) {
    const page = installationsPageSchema.parse(
      await requestJson(
        fetchProvider,
        `${API_ORIGIN}/user/installations?per_page=100&page=${pageNumber}`,
        accessToken
      )
    );
    installations.push(...page.installations);
    if (installations.length >= page.total_count || page.installations.length < 100) break;
    if (pageNumber === MAX_PAGES) {
      throw new GithubProviderError(
        "provider_response",
        "GitHub installation pagination exceeded its safety bound."
      );
    }
  }
  return installations.map((installation) => ({
    id: String(installation.id),
    accountLabel: installation.account.login,
    repositorySelection: installation.repository_selection,
    suspended: Boolean(installation.suspended_at)
  }));
}

async function appJwt(config: Pick<GithubLiveConfig, "appId" | "privateKey">): Promise<string> {
  const now = Math.floor(Date.now() / 1_000);
  let key: Awaited<ReturnType<typeof importPKCS8>>;
  try {
    const pkcs8 = createPrivateKey(config.privateKey)
      .export({ format: "pem", type: "pkcs8" })
      .toString();
    key = await importPKCS8(pkcs8, "RS256");
  } catch (error) {
    throw new GithubProviderError(
      "invalid_configuration",
      "The GitHub App private key is invalid.",
      { cause: error }
    );
  }
  return new SignJWT({})
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(config.appId)
    .setIssuedAt(now - 60)
    .setExpirationTime(now + 9 * 60)
    .sign(key);
}

export async function createGithubInstallationToken(
  fetchProvider: ProviderFetch,
  config: Pick<GithubLiveConfig, "appId" | "privateKey">,
  installationId: string
): Promise<{ token: string; expiresAt: Date }> {
  const jwt = await appJwt(config);
  const response = installationTokenSchema.parse(
    await requestJson(
      fetchProvider,
      `${API_ORIGIN}/app/installations/${encodeURIComponent(installationId)}/access_tokens`,
      jwt,
      { method: "POST", body: JSON.stringify({}) }
    )
  );
  return { token: response.token, expiresAt: new Date(response.expires_at) };
}

export async function listGithubRepositories(
  fetchProvider: ProviderFetch,
  installationToken: string
): Promise<GithubRepository[]> {
  const repositories: z.output<typeof repositorySchema>[] = [];
  for (let pageNumber = 1; pageNumber <= MAX_PAGES; pageNumber += 1) {
    const page = repositoriesPageSchema.parse(
      await requestJson(
        fetchProvider,
        `${API_ORIGIN}/installation/repositories?per_page=100&page=${pageNumber}`,
        installationToken
      )
    );
    repositories.push(...page.repositories);
    if (repositories.length >= page.total_count || page.repositories.length < 100) break;
    if (pageNumber === MAX_PAGES) {
      throw new GithubProviderError(
        "provider_response",
        "GitHub repository pagination exceeded its safety bound."
      );
    }
  }
  return repositories.map((repository) => ({
    nodeId: repository.node_id,
    owner: repository.owner.login,
    name: repository.name
  }));
}

function relationship(
  login: string,
  author: string,
  assignees: readonly string[],
  reviewers: readonly string[] = []
): GithubWorkItem["relationship"] {
  const normalized = login.toLowerCase();
  if (reviewers.some((entry) => entry.toLowerCase() === normalized)) return "review_requested";
  if (assignees.some((entry) => entry.toLowerCase() === normalized)) return "assigned";
  if (author.toLowerCase() === normalized) return "author";
  return "none";
}

function canonicalGithubItemUrl(input: {
  value: string;
  repository: GithubRepository;
  itemKind: GithubWorkItem["itemKind"];
  itemNumber: number;
}): string {
  const url = new URL(input.value);
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const expectedKind =
    input.itemKind === "issue"
      ? "issues"
      : input.itemKind === "pull_request"
        ? "pull"
        : "discussions";
  if (
    url.protocol !== "https:" ||
    url.hostname.toLowerCase() !== "github.com" ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    parts.length !== 4 ||
    parts[0]?.toLowerCase() !== input.repository.owner.toLowerCase() ||
    parts[1]?.toLowerCase() !== input.repository.name.toLowerCase() ||
    parts[2] !== expectedKind ||
    parts[3] !== String(input.itemNumber)
  ) {
    throw new GithubProviderError("provider_response", "GitHub returned an invalid item URL.");
  }
  return `https://github.com/${input.repository.owner}/${input.repository.name}/${expectedKind}/${input.itemNumber}`;
}

function githubIssueWorkItem(
  repository: GithubRepository,
  connectedLogin: string,
  issue: z.output<typeof issueSchema>
): GithubWorkItem {
  return {
    repositoryNodeId: repository.nodeId,
    itemNodeId: issue.node_id,
    repositoryOwner: repository.owner,
    repositoryName: repository.name,
    itemNumber: issue.number,
    itemKind: "issue",
    title: issue.title,
    lifecycleState: issue.state,
    externalUrl: canonicalGithubItemUrl({
      value: issue.html_url,
      repository,
      itemKind: "issue",
      itemNumber: issue.number
    }),
    providerUpdatedAt: new Date(issue.updated_at),
    relationship: relationship(
      connectedLogin,
      issue.user.login,
      issue.assignees.map(({ login }) => login)
    )
  };
}

function githubPullWorkItem(
  repository: GithubRepository,
  connectedLogin: string,
  pull: z.output<typeof pullSchema>
): GithubWorkItem {
  return {
    repositoryNodeId: repository.nodeId,
    itemNodeId: pull.node_id,
    repositoryOwner: repository.owner,
    repositoryName: repository.name,
    itemNumber: pull.number,
    itemKind: "pull_request",
    title: pull.title,
    lifecycleState: pull.merged_at ? "merged" : pull.draft ? "draft" : pull.state,
    externalUrl: canonicalGithubItemUrl({
      value: pull.html_url,
      repository,
      itemKind: "pull_request",
      itemNumber: pull.number
    }),
    providerUpdatedAt: new Date(pull.updated_at),
    relationship: relationship(
      connectedLogin,
      pull.user.login,
      pull.assignees.map(({ login }) => login),
      pull.requested_reviewers.map(({ login }) => login)
    )
  };
}

function githubDiscussionWorkItem(
  repository: GithubRepository,
  connectedLogin: string,
  discussion: z.output<typeof discussionNodeSchema>
): GithubWorkItem {
  return {
    repositoryNodeId: repository.nodeId,
    itemNodeId: discussion.id,
    repositoryOwner: repository.owner,
    repositoryName: repository.name,
    itemNumber: discussion.number,
    itemKind: "discussion",
    title: discussion.title,
    lifecycleState: discussion.closed ? "closed" : "open",
    externalUrl: canonicalGithubItemUrl({
      value: discussion.url,
      repository,
      itemKind: "discussion",
      itemNumber: discussion.number
    }),
    providerUpdatedAt: new Date(discussion.updatedAt),
    relationship: relationship(connectedLogin, discussion.author?.login ?? "", [])
  };
}

export async function getGithubRepositoryWorkItem(
  fetchProvider: ProviderFetch,
  installationToken: string,
  repository: GithubRepository,
  connectedLogin: string,
  locatorInput: GithubWorkItemLocator
): Promise<GithubWorkItem> {
  const locator = workItemLocatorSchema.safeParse(locatorInput);
  if (!locator.success) {
    throw new GithubProviderError(
      "provider_response",
      "A retained GitHub work item has an invalid identity."
    );
  }
  if (locator.data.itemKind === "discussion") {
    const graphql = await requestGraphql(fetchProvider, installationToken, GET_DISCUSSION_QUERY, {
      owner: repository.owner,
      name: repository.name,
      number: locator.data.itemNumber
    });
    const parsed = getDiscussionDataSchema.safeParse(graphql.data);
    const discussion = parsed.success ? parsed.data.repository?.discussion : null;
    if (graphql.errors.length > 0 && (!discussion || discussionsUnavailable(graphql.errors))) {
      throw new GithubProviderError(
        discussionsUnavailable(graphql.errors) ? "resource_unavailable" : "provider_response",
        "GitHub returned a different work item than requested."
      );
    }
    if (
      !discussion ||
      discussion.id !== locator.data.itemNodeId ||
      discussion.number !== locator.data.itemNumber
    ) {
      throw new GithubProviderError(
        "provider_response",
        "GitHub returned a different work item than requested."
      );
    }
    return githubDiscussionWorkItem(repository, connectedLogin, discussion);
  }
  const itemPath = locator.data.itemKind === "issue" ? "issues" : "pulls";
  const value = await requestJson(
    fetchProvider,
    `${API_ORIGIN}/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}/${itemPath}/${locator.data.itemNumber}`,
    installationToken
  );
  if (locator.data.itemKind === "issue") {
    const issue = issueSchema.safeParse(value);
    if (
      !issue.success ||
      issue.data.pull_request !== undefined ||
      issue.data.node_id !== locator.data.itemNodeId ||
      issue.data.number !== locator.data.itemNumber
    ) {
      throw new GithubProviderError(
        "provider_response",
        "GitHub returned a different work item than requested."
      );
    }
    return githubIssueWorkItem(repository, connectedLogin, issue.data);
  }
  const pull = pullSchema.safeParse(value);
  if (
    !pull.success ||
    pull.data.node_id !== locator.data.itemNodeId ||
    pull.data.number !== locator.data.itemNumber
  ) {
    throw new GithubProviderError(
      "provider_response",
      "GitHub returned a different work item than requested."
    );
  }
  return githubPullWorkItem(repository, connectedLogin, pull.data);
}

export async function listGithubRepositoryWork(
  fetchProvider: ProviderFetch,
  installationToken: string,
  repository: GithubRepository,
  connectedLogin: string,
  options: { includeDiscussions?: boolean } = {}
): Promise<GithubWorkItem[]> {
  const base = `${API_ORIGIN}/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}`;
  const issues: z.output<typeof issueSchema>[] = [];
  const pulls: z.output<typeof pullSchema>[] = [];
  const discussions: z.output<typeof discussionNodeSchema>[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const issuePage = z
      .array(issueSchema)
      .max(100)
      .parse(
        await requestJson(
          fetchProvider,
          `${base}/issues?state=open&sort=updated&direction=desc&per_page=100&page=${page}`,
          installationToken
        )
      );
    issues.push(...issuePage.filter((issue) => issue.pull_request === undefined));
    if (issuePage.length < 100) break;
    if (page === MAX_PAGES) {
      throw new GithubProviderError(
        "provider_response",
        "GitHub Issue pagination exceeded its safety bound."
      );
    }
  }
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const pullPage = z
      .array(pullSchema)
      .max(100)
      .parse(
        await requestJson(
          fetchProvider,
          `${base}/pulls?state=open&sort=updated&direction=desc&per_page=100&page=${page}`,
          installationToken
        )
      );
    pulls.push(...pullPage);
    if (pullPage.length < 100) break;
    if (page === MAX_PAGES) {
      throw new GithubProviderError(
        "provider_response",
        "GitHub Pull Request pagination exceeded its safety bound."
      );
    }
  }
  if (options.includeDiscussions) {
    let after: string | null = null;
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      try {
        const graphql = await requestGraphql(
          fetchProvider,
          installationToken,
          LIST_DISCUSSIONS_QUERY,
          { owner: repository.owner, name: repository.name, after }
        );
        if (graphql.errors.length > 0 && discussionsUnavailable(graphql.errors)) break;
        const parsed = listDiscussionsDataSchema.safeParse(graphql.data);
        if (!parsed.success || !parsed.data.repository) {
          if (graphql.errors.length > 0) break;
          throw new GithubProviderError(
            "provider_response",
            "GitHub returned invalid Discussion JSON."
          );
        }
        const connection = parsed.data.repository.discussions;
        discussions.push(
          ...connection.nodes.filter(
            (node): node is z.output<typeof discussionNodeSchema> =>
              node !== null && node.closed === false
          )
        );
        if (!connection.pageInfo.hasNextPage || !connection.pageInfo.endCursor) break;
        after = connection.pageInfo.endCursor;
        if (page === MAX_PAGES) {
          throw new GithubProviderError(
            "provider_response",
            "GitHub Discussion pagination exceeded its safety bound."
          );
        }
      } catch (error) {
        if (
          error instanceof GithubProviderError &&
          (error.code === "resource_unavailable" || error.code === "provider_response")
        ) {
          break;
        }
        throw error;
      }
    }
  }
  return [
    ...issues.map((issue) => githubIssueWorkItem(repository, connectedLogin, issue)),
    ...pulls.map((pull) => githubPullWorkItem(repository, connectedLogin, pull)),
    ...discussions.map((discussion) =>
      githubDiscussionWorkItem(repository, connectedLogin, discussion)
    )
  ];
}

export function verifyGithubWebhookSignature(
  body: Buffer,
  signature: string | null,
  secret: string
): boolean {
  if (!signature?.startsWith("sha256=")) return false;
  const supplied = Buffer.from(signature.slice(7), "hex");
  const expected = createHmac("sha256", secret).update(body).digest();
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
