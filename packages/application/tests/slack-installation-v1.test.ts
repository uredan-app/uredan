import { createHmac } from "node:crypto";
import { inspect } from "node:util";

import { describe, expect, it } from "vitest";

import providerManifestHistory from "../src/integrations/provider-manifest-history.json";
import {
  createSlackIdentityAuthorizationUrlV1,
  createSlackInstallAuthorizationUrlV1,
  decideSlackUserBindingV1,
  evaluateSlackBotGrantV1,
  integrationProviderRegistry,
  mergeSlackInstallationV1,
  parseSlackOAuthCallbackV1,
  parseSlackScopeListV1,
  planSlackBindingDisconnectV1,
  planSlackInstallationRevocationV1,
  projectSlackIdentityTokenResponseV1,
  projectSlackIdentityUserInfoV1,
  projectSlackInstallationAccessResponseV1,
  projectSlackInstallationProbeV1,
  projectSlackLifecycleEventV1,
  projectSlackTokenRotationResponseV1,
  resolveSlackInvocationPrincipalV1,
  slackAdministrationOperationAllowlistV1,
  slackCaptureOnlyCapabilitiesV1,
  slackCandidateInstallationKeysV1,
  slackExcludedScopesV1,
  slackGateNamesV1,
  slackHealthImpactFromProviderErrorV1,
  slackInstallationKeyV1,
  slackProviderManifestV1,
  slackRemoteRevocationOutcomeV1,
  slackRequestedBotScopesV1,
  SlackProviderContractErrorV1,
  verifySlackRequestV1,
  type SlackInstallationStateV1,
  type SlackInvocationIdentityV1,
  type SlackUserBindingStateV1
} from "../src";

const appId = "A0APPSLACK1";
const teamId = "T0TEAMONE01";
const otherTeamId = "T0TEAMTWO02";
const enterpriseId = "E0GRIDORG01";
const botUserId = "U0BOTUSER01";
const installerId = "U0INSTALL01";
const coworkerId = "U0COWORKER1";
const clientId = "1234567890.0987654321";
const state = "s".repeat(43);
const nonce = "n".repeat(43);
const botToken = "xoxb-1111111111-2222222222-SECRETbotTOKEN";
const rotatedBotToken = "xoxe.xoxb-1-SECRETrotatedBOTtoken";
const refreshToken = "xoxe-1-SECRETrefreshTOKENvalue";
const now = new Date("2026-11-03T10:00:00.000Z");
const signingSecret = "8f742231b10e8888abcd99yyyzzz85a5";

function expectContractError(action: () => unknown, code: string) {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(SlackProviderContractErrorV1);
    expect((error as SlackProviderContractErrorV1).code).toBe(code);
    expect((error as Error).message).not.toMatch(/xox|SECRET/);
    return;
  }
  throw new Error(`Expected Slack contract error ${code}.`);
}

function accessBody(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    app_id: appId,
    token_type: "bot",
    access_token: botToken,
    scope: "commands",
    bot_user_id: botUserId,
    team: { id: teamId, name: "Acme" },
    enterprise: null,
    is_enterprise_install: false,
    authed_user: { id: installerId },
    ...overrides
  };
}

const workspaceKey = slackInstallationKeyV1({
  appId,
  enterpriseId: null,
  teamId,
  isEnterpriseInstall: false
});

function installation(overrides: Partial<SlackInstallationStateV1> = {}): SlackInstallationStateV1 {
  return {
    key: workspaceKey,
    identity: { appId, enterpriseId: null, teamId, isEnterpriseInstall: false },
    botUserId,
    grantedScopes: ["commands"],
    health: "healthy",
    ...overrides
  };
}

function binding(overrides: Partial<SlackUserBindingStateV1> = {}): SlackUserBindingStateV1 {
  return {
    id: "binding-1",
    ownerId: "owner-installer",
    installationKey: workspaceKey,
    slackUserId: installerId,
    health: "healthy",
    ...overrides
  };
}

function invocation(overrides: Partial<SlackInvocationIdentityV1> = {}): SlackInvocationIdentityV1 {
  return {
    appId,
    enterpriseId: null,
    teamId,
    isEnterpriseInstall: false,
    userId: installerId,
    userTeamId: teamId,
    ...overrides
  };
}

describe("Slack manifest and scope policy", () => {
  it("parses the inert manifest and keeps Slack outside the production registry", () => {
    expect(slackProviderManifestV1.provider).toBe("slack");
    expect(slackProviderManifestV1.gates.provider).toBe(slackGateNamesV1.provider);
    expect(slackProviderManifestV1.capabilities.map(({ id }) => id)).toEqual([
      "selected_message_capture",
      "app_mention_observation",
      "reviewed_post"
    ]);
    expect(integrationProviderRegistry.getExact("slack", 1)).toBeNull();
    expect(Object.keys(providerManifestHistory.providers)).not.toContain("slack");
  });

  it("requests only commands for capture and adds each optional scope by its own gate", () => {
    expect(slackRequestedBotScopesV1(slackCaptureOnlyCapabilitiesV1)).toEqual(["commands"]);
    expect(slackRequestedBotScopesV1({ mentions: true, publish: false, lists: false })).toEqual([
      "commands",
      "app_mentions:read"
    ]);
    expect(slackRequestedBotScopesV1({ mentions: false, publish: true, lists: false })).toEqual([
      "commands",
      "chat:write"
    ]);
    expect(slackRequestedBotScopesV1({ mentions: false, publish: false, lists: true })).toEqual([
      "commands",
      "lists:write"
    ]);
    for (const scope of slackRequestedBotScopesV1({ mentions: true, publish: true, lists: true })) {
      expect(slackExcludedScopesV1).not.toContain(scope);
    }
    expect(slackExcludedScopesV1).toEqual(
      expect.arrayContaining(["channels:history", "groups:history", "im:history", "mpim:history"])
    );
  });

  it("rejects a missing commands grant and any history or broader scope", () => {
    expectContractError(
      () => evaluateSlackBotGrantV1(["chat:write"], slackCaptureOnlyCapabilitiesV1),
      "missing_scope"
    );
    for (const scope of ["channels:history", "chat:write.public", "users:read"]) {
      expectContractError(
        () => evaluateSlackBotGrantV1(["commands", scope], slackCaptureOnlyCapabilitiesV1),
        "unexpected_scope"
      );
    }
  });

  it("reports missing optional scopes and discloses retained additive scopes", () => {
    const missing = evaluateSlackBotGrantV1(["commands"], {
      mentions: false,
      publish: true,
      lists: false
    });
    expect(missing.availableCapabilities).toEqual(["selected_message_capture"]);
    expect(missing.permissionRequired).toEqual(["reviewed_post"]);

    const retained = evaluateSlackBotGrantV1(
      parseSlackScopeListV1("chat:write,commands"),
      slackCaptureOnlyCapabilitiesV1
    );
    expect(retained.availableCapabilities).toEqual(["selected_message_capture"]);
    expect(retained.retainedUnusedScopes).toEqual(["chat:write"]);
  });
});

describe("Slack request verification", () => {
  const body = new TextEncoder().encode("payload=%7B%22type%22%3A%22message_action%22%7D");
  const timestamp = String(Math.floor(now.getTime() / 1000));

  function sign(secret: string, at = timestamp, raw = body) {
    return `v0=${createHmac("sha256", secret).update(`v0:${at}:`).update(raw).digest("hex")}`;
  }

  function headers(values: Record<string, string>) {
    const result = new Headers(values);
    return { get: (name: string) => result.get(name) };
  }

  it("accepts the untouched body with case-insensitive headers and a rotated secret", () => {
    const previous = "previousSecretValue0123456789";
    expect(() =>
      verifySlackRequestV1({
        rawBody: body,
        headers: headers({
          "x-slack-request-timestamp": timestamp,
          "X-SLACK-SIGNATURE": sign(previous)
        }),
        signingSecrets: [signingSecret, previous],
        now
      })
    ).not.toThrow();
  });

  it("rejects a tampered body, wrong secret, stale timestamp, and malformed headers", () => {
    const tampered = new TextEncoder().encode("payload=%7B%7D");
    expectContractError(
      () =>
        verifySlackRequestV1({
          rawBody: tampered,
          headers: headers({
            "X-Slack-Request-Timestamp": timestamp,
            "X-Slack-Signature": sign(signingSecret)
          }),
          signingSecrets: [signingSecret],
          now
        }),
      "invalid_signature"
    );
    expectContractError(
      () =>
        verifySlackRequestV1({
          rawBody: body,
          headers: headers({
            "X-Slack-Request-Timestamp": timestamp,
            "X-Slack-Signature": sign("anotherSigningSecret000")
          }),
          signingSecrets: [signingSecret],
          now
        }),
      "invalid_signature"
    );
    const stale = String(Number(timestamp) - 301);
    expectContractError(
      () =>
        verifySlackRequestV1({
          rawBody: body,
          headers: headers({
            "X-Slack-Request-Timestamp": stale,
            "X-Slack-Signature": sign(signingSecret, stale)
          }),
          signingSecrets: [signingSecret],
          now
        }),
      "stale_request"
    );
    expectContractError(
      () =>
        verifySlackRequestV1({
          rawBody: body,
          headers: headers({ "X-Slack-Signature": sign(signingSecret) }),
          signingSecrets: [signingSecret],
          now
        }),
      "invalid_request"
    );
    expectContractError(
      () =>
        verifySlackRequestV1({
          rawBody: new Uint8Array(64 * 1024 + 1),
          headers: headers({
            "X-Slack-Request-Timestamp": timestamp,
            "X-Slack-Signature": sign(signingSecret)
          }),
          signingSecrets: [signingSecret],
          now
        }),
      "invalid_request"
    );
    expectContractError(
      () =>
        verifySlackRequestV1({
          rawBody: body,
          headers: headers({}),
          signingSecrets: [],
          now
        }),
      "invalid_configuration"
    );
  });
});

describe("Slack OAuth install and binding projection", () => {
  it("builds exact install and Sign in with Slack URLs", () => {
    const install = new URL(
      createSlackInstallAuthorizationUrlV1({
        clientId,
        redirectUri: "https://app.uredan.com/api/integrations/slack/callback",
        state,
        enabled: slackCaptureOnlyCapabilitiesV1,
        teamId
      })
    );
    expect(install.origin + install.pathname).toBe("https://slack.com/oauth/v2/authorize");
    expect(install.searchParams.get("scope")).toBe("commands");
    expect(install.searchParams.get("user_scope")).toBe("");
    expect(install.searchParams.get("team")).toBe(teamId);

    const identity = new URL(
      createSlackIdentityAuthorizationUrlV1({
        clientId,
        redirectUri: "https://app.uredan.com/api/integrations/slack/link/callback",
        state,
        nonce
      })
    );
    expect(identity.pathname).toBe("/openid/connect/authorize");
    expect(identity.searchParams.get("scope")).toBe("openid");

    expectContractError(
      () =>
        createSlackInstallAuthorizationUrlV1({
          clientId,
          redirectUri: "https://app.uredan.com/callback?next=evil",
          state,
          enabled: slackCaptureOnlyCapabilitiesV1
        }),
      "invalid_configuration"
    );
    expect(slackAdministrationOperationAllowlistV1.map(({ url }) => url)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/conversations\.|search\.|chat\./)])
    );
  });

  it("treats a cancelled install as a static outcome and rejects ambiguous callbacks", () => {
    expect(parseSlackOAuthCallbackV1({ state, code: null, error: "access_denied" })).toEqual({
      kind: "cancelled",
      state
    });
    expect(
      parseSlackOAuthCallbackV1({ state, code: null, error: "<script>provider text</script>" })
    ).toEqual({ kind: "error", state });
    expectContractError(
      () => parseSlackOAuthCallbackV1({ state, code: "abcdefgh123", error: "access_denied" }),
      "invalid_request"
    );
    expectContractError(
      () => parseSlackOAuthCallbackV1({ state: "short", code: "abcdefgh123", error: null }),
      "invalid_request"
    );
  });

  it("projects a workspace install with a redacted credential and distinct installer and bot", () => {
    const grant = projectSlackInstallationAccessResponseV1(accessBody(), {
      appId,
      enabled: slackCaptureOnlyCapabilitiesV1,
      now
    });
    expect(grant.key).toBe("slack.com/app/A0APPSLACK1/team/T0TEAMONE01");
    expect(grant.botUserId).toBe(botUserId);
    expect(grant.authorizingUserId).toBe(installerId);
    expect(grant.workspaceLabel).toBe("Acme");
    expect(grant.credential.accessToken.reveal()).toBe(botToken);
    expect(grant.credential.expiresAt).toBeNull();
    const serialized = `${JSON.stringify(grant)} ${String(grant.credential.accessToken)} ${inspect(grant, { depth: 5 })}`;
    expect(serialized).not.toContain("SECRET");
  });

  it("rejects wrong app, wrong workspace on reconnect, user tokens, and broader scopes", () => {
    const options = { appId, enabled: slackCaptureOnlyCapabilitiesV1, now };
    expectContractError(
      () =>
        projectSlackInstallationAccessResponseV1(accessBody({ app_id: "A0OTHERAPP1" }), options),
      "identity_mismatch"
    );
    expectContractError(
      () =>
        projectSlackInstallationAccessResponseV1(
          accessBody({ team: { id: otherTeamId, name: "Other" } }),
          { ...options, expectedKey: workspaceKey }
        ),
      "wrong_workspace"
    );
    expectContractError(
      () =>
        projectSlackInstallationAccessResponseV1(
          accessBody({
            authed_user: { id: installerId, scope: "openid", access_token: "xoxp-SECRETuser" }
          }),
          options
        ),
      "unexpected_scope"
    );
    expectContractError(
      () =>
        projectSlackInstallationAccessResponseV1(
          accessBody({ scope: "commands,channels:history" }),
          options
        ),
      "unexpected_scope"
    );
    expectContractError(
      () => projectSlackInstallationAccessResponseV1(accessBody({ scope: "" }), options),
      "missing_scope"
    );
    expectContractError(
      () => projectSlackInstallationAccessResponseV1({ ok: false, error: "invalid_code" }, options),
      "provider_rejected"
    );
  });

  it("keeps Enterprise Grid org, Grid workspace, and plain workspace installs distinct", () => {
    const options = { appId, enabled: slackCaptureOnlyCapabilitiesV1, now };
    const org = projectSlackInstallationAccessResponseV1(
      accessBody({
        team: null,
        enterprise: { id: enterpriseId, name: "Acme Grid" },
        is_enterprise_install: true
      }),
      options
    );
    const gridWorkspace = projectSlackInstallationAccessResponseV1(
      accessBody({ enterprise: { id: enterpriseId, name: "Acme Grid" } }),
      options
    );
    const plain = projectSlackInstallationAccessResponseV1(accessBody(), options);
    expect(new Set([org.key, gridWorkspace.key, plain.key]).size).toBe(3);
    expect(org.workspaceLabel).toBe("Acme Grid");
    expect(
      slackCandidateInstallationKeysV1(appId, { userId: coworkerId, teamId, enterpriseId })
    ).toEqual([gridWorkspace.key, org.key]);
  });

  it("rotates tokens only for the same installation and bot", () => {
    const options = {
      appId,
      enabled: slackCaptureOnlyCapabilitiesV1,
      now,
      installationKey: workspaceKey,
      botUserId
    };
    const rotated = projectSlackTokenRotationResponseV1(
      accessBody({
        access_token: rotatedBotToken,
        refresh_token: refreshToken,
        expires_in: 43_200
      }),
      options
    );
    expect(rotated.credential.accessToken.reveal()).toBe(rotatedBotToken);
    expect(rotated.credential.expiresAt?.toISOString()).toBe("2026-11-03T22:00:00.000Z");
    expect(JSON.stringify(rotated)).not.toContain("SECRET");

    expectContractError(
      () =>
        projectSlackTokenRotationResponseV1(
          accessBody({
            access_token: rotatedBotToken,
            refresh_token: refreshToken,
            expires_in: 43_200,
            team: { id: otherTeamId }
          }),
          options
        ),
      "identity_mismatch"
    );
    expectContractError(
      () => projectSlackTokenRotationResponseV1(accessBody(), options),
      "invalid_response"
    );
    expectContractError(
      () =>
        projectSlackTokenRotationResponseV1(
          accessBody({ access_token: rotatedBotToken, refresh_token: refreshToken }),
          options
        ),
      "invalid_response"
    );
  });

  it("projects Sign in with Slack identity without profile claims", () => {
    const token = projectSlackIdentityTokenResponseV1({
      ok: true,
      access_token: "xoxp-1234567890-SECRETuserTOKEN",
      token_type: "Bearer",
      id_token: "ignored"
    });
    expect(String(token)).toBe("[redacted]");
    const identity = projectSlackIdentityUserInfoV1({
      ok: true,
      sub: coworkerId,
      "https://slack.com/user_id": coworkerId,
      "https://slack.com/team_id": teamId,
      "https://slack.com/team_name": "Acme",
      email: "person@example.com",
      name: "Person",
      picture: "https://example.com/avatar.png"
    });
    expect(identity).toEqual({
      userId: coworkerId,
      teamId,
      enterpriseId: null,
      workspaceLabel: "Acme"
    });
    expectContractError(
      () =>
        projectSlackIdentityUserInfoV1({
          ok: true,
          sub: installerId,
          "https://slack.com/user_id": coworkerId,
          "https://slack.com/team_id": teamId
        }),
      "invalid_identity"
    );
  });
});

describe("Slack installation, binding, and invocation authority", () => {
  it("authorizes only the exact bound Slack user and never the installer's owner for a coworker", () => {
    expect(
      resolveSlackInvocationPrincipalV1({
        invocation: invocation(),
        installation: installation(),
        binding: binding(),
        captureEnabled: true
      })
    ).toEqual({ kind: "authorized", ownerId: "owner-installer", bindingId: "binding-1" });

    // An unauthorized coworker has no binding and receives only a private
    // authorization path, never the installer's owner.
    expect(
      resolveSlackInvocationPrincipalV1({
        invocation: invocation({ userId: coworkerId }),
        installation: installation(),
        binding: null,
        captureEnabled: true
      })
    ).toEqual({ kind: "authorization_required" });

    // A caller that looks up the wrong binding fails closed.
    expectContractError(
      () =>
        resolveSlackInvocationPrincipalV1({
          invocation: invocation({ userId: coworkerId }),
          installation: installation(),
          binding: binding(),
          captureEnabled: true
        }),
      "identity_mismatch"
    );
  });

  it("rejects Slack Connect members of another workspace and keeps installs isolated", () => {
    expect(
      resolveSlackInvocationPrincipalV1({
        invocation: invocation({ userId: coworkerId, userTeamId: otherTeamId }),
        installation: installation(),
        binding: null,
        captureEnabled: true
      })
    ).toEqual({ kind: "unavailable", reason: "external_user" });
    expectContractError(
      () =>
        resolveSlackInvocationPrincipalV1({
          invocation: invocation({ teamId: otherTeamId, userTeamId: otherTeamId }),
          installation: installation(),
          binding: binding(),
          captureEnabled: true
        }),
      "identity_mismatch"
    );
  });

  it("degrades safely for disabled capture, a removed bot, and reauthorization", () => {
    const base = { invocation: invocation(), binding: binding() };
    expect(
      resolveSlackInvocationPrincipalV1({
        ...base,
        installation: installation(),
        captureEnabled: false
      })
    ).toEqual({ kind: "unavailable", reason: "capability_disabled" });
    expect(
      resolveSlackInvocationPrincipalV1({
        ...base,
        installation: installation({ health: "revoked" }),
        captureEnabled: true
      })
    ).toEqual({ kind: "not_installed" });
    expect(
      resolveSlackInvocationPrincipalV1({
        ...base,
        installation: installation({ health: "reauthorization_required" }),
        captureEnabled: true
      })
    ).toEqual({ kind: "unavailable", reason: "installation_unavailable" });
    expectContractError(
      () =>
        resolveSlackInvocationPrincipalV1({
          invocation: invocation({ userId: botUserId }),
          installation: installation(),
          binding: null,
          captureEnabled: true
        }),
      "invalid_identity"
    );
  });

  it("binds a proven Slack user once and never silently moves it to another owner", () => {
    const identity = { userId: coworkerId, teamId, enterpriseId: null };
    expect(
      decideSlackUserBindingV1({
        ownerId: "owner-coworker",
        identity,
        installation: installation(),
        existingBinding: null,
        expected: null
      })
    ).toEqual({ kind: "create", installationKey: workspaceKey, slackUserId: coworkerId });
    const existing = binding({
      id: "binding-2",
      ownerId: "owner-coworker",
      slackUserId: coworkerId
    });
    expect(
      decideSlackUserBindingV1({
        ownerId: "owner-coworker",
        identity,
        installation: installation(),
        existingBinding: existing,
        expected: null
      })
    ).toEqual({ kind: "already_bound", bindingId: "binding-2" });
    expect(
      decideSlackUserBindingV1({
        ownerId: "owner-installer",
        identity,
        installation: installation(),
        existingBinding: existing,
        expected: null
      })
    ).toEqual({ kind: "bound_elsewhere" });
    expect(
      decideSlackUserBindingV1({
        ownerId: "owner-coworker",
        identity,
        installation: null,
        existingBinding: null,
        expected: null
      })
    ).toEqual({ kind: "not_installed" });
  });

  it("rejects a wrong-workspace identity and a wrong-account reconnect", () => {
    expectContractError(
      () =>
        decideSlackUserBindingV1({
          ownerId: "owner-coworker",
          identity: { userId: coworkerId, teamId: otherTeamId, enterpriseId: null },
          installation: installation(),
          existingBinding: null,
          expected: null
        }),
      "wrong_workspace"
    );
    expectContractError(
      () =>
        decideSlackUserBindingV1({
          ownerId: "owner-installer",
          identity: { userId: coworkerId, teamId, enterpriseId: null },
          installation: installation(),
          existingBinding: null,
          expected: { installationKey: workspaceKey, slackUserId: installerId }
        }),
      "wrong_workspace"
    );
  });

  it("merges reinstall and upgrade into the same installation", () => {
    const incoming = { key: workspaceKey, botUserId, grantedScopes: ["commands"] as const };
    expect(mergeSlackInstallationV1(null, incoming)).toEqual({ kind: "created" });
    expect(mergeSlackInstallationV1(installation(), incoming)).toEqual({ kind: "refreshed" });
    expect(
      mergeSlackInstallationV1(installation(), {
        ...incoming,
        grantedScopes: ["commands", "chat:write"]
      })
    ).toEqual({ kind: "upgraded", addedScopes: ["chat:write"] });
    expect(mergeSlackInstallationV1(installation({ health: "revoked" }), incoming)).toEqual({
      kind: "reinstalled"
    });
    expect(
      mergeSlackInstallationV1(installation(), { ...incoming, botUserId: "U0NEWBOT001" })
    ).toEqual({ kind: "reinstalled" });
    expectContractError(
      () =>
        mergeSlackInstallationV1(installation(), {
          ...incoming,
          key: slackInstallationKeyV1({
            appId,
            enterpriseId: null,
            teamId: otherTeamId,
            isEnterpriseInstall: false
          })
        }),
      "identity_mismatch"
    );
  });
});

describe("Slack health, lifecycle, and cleanup", () => {
  it("maps provider errors to the narrowest provable scope", () => {
    expect(slackHealthImpactFromProviderErrorV1("token_revoked")).toMatchObject({
      scope: "installation",
      health: "revoked"
    });
    expect(slackHealthImpactFromProviderErrorV1("missing_scope")).toMatchObject({
      scope: "installation",
      health: "degraded",
      state: "permission_required"
    });
    expect(slackHealthImpactFromProviderErrorV1("account_inactive")).toMatchObject({
      scope: "binding",
      health: "revoked"
    });
    expect(slackHealthImpactFromProviderErrorV1("message_not_found")).toMatchObject({
      scope: "source",
      reason: "source_unavailable"
    });
    expect(slackHealthImpactFromProviderErrorV1("ratelimited")).toMatchObject({
      scope: "transient",
      reason: "rate_limited"
    });
    expect(slackHealthImpactFromProviderErrorV1("constructor")).toMatchObject({
      scope: "transient",
      reason: "provider_unavailable"
    });
  });

  it("detects a removed or replaced bot through auth.test", () => {
    const state = { identity: installation().identity, botUserId };
    expect(
      projectSlackInstallationProbeV1(
        { ok: true, team_id: teamId, user_id: botUserId, enterprise_id: "" },
        state
      )
    ).toEqual({ kind: "healthy" });
    expect(
      projectSlackInstallationProbeV1({ ok: true, team_id: teamId, user_id: "U0NEWBOT001" }, state)
    ).toEqual({ kind: "identity_changed" });
    expect(
      projectSlackInstallationProbeV1({ ok: false, error: "account_inactive" }, state)
    ).toEqual({
      kind: "provider_error",
      errorCode: "account_inactive"
    });
  });

  it("projects uninstall and token revocation events without retaining other payload", () => {
    const envelope = {
      type: "event_callback",
      api_app_id: appId,
      team_id: teamId,
      enterprise_id: null,
      is_enterprise_install: false,
      event_id: "Ev0UNINSTALL1"
    };
    expect(
      projectSlackLifecycleEventV1({ ...envelope, event: { type: "app_uninstalled" } }, { appId })
    ).toEqual({
      kind: "app_uninstalled",
      eventId: "Ev0UNINSTALL1",
      identity: installation().identity,
      installationKey: workspaceKey
    });
    expect(
      projectSlackLifecycleEventV1(
        {
          ...envelope,
          event: { type: "tokens_revoked", tokens: { bot: [botUserId], oauth: [] } }
        },
        { appId }
      )
    ).toMatchObject({ kind: "tokens_revoked", revokedBotUserIds: [botUserId] });
    expect(
      projectSlackLifecycleEventV1(
        { ...envelope, event: { type: "message", text: "private text" } },
        { appId }
      )
    ).toEqual({ kind: "ignored" });
    expect(
      projectSlackLifecycleEventV1({ type: "url_verification", challenge: "abc123" }, { appId })
    ).toEqual({ kind: "url_verification", challenge: "abc123" });
    expectContractError(
      () =>
        projectSlackLifecycleEventV1(
          { ...envelope, api_app_id: "A0OTHERAPP1", event: { type: "app_uninstalled" } },
          { appId }
        ),
      "identity_mismatch"
    );
  });

  it("plans idempotent revocation that preserves tasks and Slack objects", () => {
    const first = planSlackInstallationRevocationV1(installation());
    const repeat = planSlackInstallationRevocationV1(installation({ health: "revoked" }));
    expect(first).toMatchObject({
      alreadyRevoked: false,
      purgeBotCredential: true,
      revokeDependentBindings: true,
      preserveLocalTasksAndSourceLinks: true,
      mutateSlackObjects: false
    });
    expect(repeat.alreadyRevoked).toBe(true);
    expect(planSlackInstallationRevocationV1(null).alreadyRevoked).toBe(true);
  });

  it("disconnects one owner without uninstalling a shared workspace", () => {
    expect(
      planSlackBindingDisconnectV1({ installationHealth: "healthy", activeBindingCount: 3 })
    ).toMatchObject({
      purgeBinding: true,
      purgeInstallationCredential: false,
      remoteRevocation: "none"
    });
    expect(
      planSlackBindingDisconnectV1({ installationHealth: "healthy", activeBindingCount: 1 })
    ).toMatchObject({ purgeInstallationCredential: true, remoteRevocation: "auth_revoke" });
    expect(
      planSlackBindingDisconnectV1({ installationHealth: "revoked", activeBindingCount: 1 })
    ).toMatchObject({ purgeInstallationCredential: true, remoteRevocation: "none" });
  });

  it("keeps cleanup failure honest as unconfirmed rather than revoked", () => {
    expect(slackRemoteRevocationOutcomeV1({ ok: true, revoked: true })).toBe("revoked");
    expect(slackRemoteRevocationOutcomeV1({ ok: false, error: "token_revoked" })).toBe("revoked");
    expect(slackRemoteRevocationOutcomeV1({ ok: false, error: "ratelimited" })).toBe("unconfirmed");
    expect(slackRemoteRevocationOutcomeV1(new Error("network"))).toBe("unconfirmed");
    expect(slackRemoteRevocationOutcomeV1(null)).toBe("unconfirmed");
  });
});
