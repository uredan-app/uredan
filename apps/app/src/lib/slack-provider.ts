import {
  slackAdministrationOperationV1,
  type SlackAdministrationOperationIdV1,
  type SlackCredentialV1
} from "@uredan/application";

const MAX_RESPONSE_BYTES = 64 * 1024;
const REQUEST_TIMEOUT_MILLISECONDS = 10_000;

export class SlackProviderTransportError extends Error {
  constructor(readonly code: "timeout" | "unavailable" | "invalid_response" | "rate_limited") {
    super("The Slack provider request failed.");
    this.name = "SlackProviderTransportError";
  }
}

/**
 * The exact Slack Web API calls the Settings connection may make. Bodies are
 * returned unparsed for the application projectors and never logged.
 */
export interface SlackProviderTransport {
  exchangeInstallCode(code: string): Promise<unknown>;
  exchangeIdentityCode(code: string): Promise<unknown>;
  identityUserInfo(token: SlackCredentialV1): Promise<unknown>;
  revoke(token: SlackCredentialV1): Promise<unknown>;
}

export function createSlackProviderTransport(input: {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetch?: typeof fetch;
}): SlackProviderTransport {
  const request = input.fetch ?? fetch;

  async function call(
    id: SlackAdministrationOperationIdV1,
    body: Record<string, string>,
    token?: SlackCredentialV1
  ): Promise<unknown> {
    const operation = slackAdministrationOperationV1(id);
    let response: Response;
    try {
      response = await request(operation.url, {
        method: operation.method,
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
          ...(token ? { Authorization: `Bearer ${token.reveal()}` } : {})
        },
        body: new URLSearchParams(body).toString(),
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MILLISECONDS)
      });
    } catch (error) {
      throw new SlackProviderTransportError(
        error instanceof DOMException && error.name === "TimeoutError" ? "timeout" : "unavailable"
      );
    }
    if (response.status === 429) throw new SlackProviderTransportError("rate_limited");
    if (!response.ok) throw new SlackProviderTransportError("unavailable");
    const text = await response.text();
    if (text.length > MAX_RESPONSE_BYTES) {
      throw new SlackProviderTransportError("invalid_response");
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new SlackProviderTransportError("invalid_response");
    }
  }

  const client = { client_id: input.clientId, client_secret: input.clientSecret };
  return {
    exchangeInstallCode: (code) =>
      call("oauth_v2_access", { ...client, code, redirect_uri: input.redirectUri }),
    exchangeIdentityCode: (code) =>
      call("openid_connect_token", {
        ...client,
        code,
        grant_type: "authorization_code",
        redirect_uri: input.redirectUri
      }),
    identityUserInfo: (token) => call("openid_connect_user_info", {}, token),
    revoke: (token) => call("auth_revoke", {}, token)
  };
}
