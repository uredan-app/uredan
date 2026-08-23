import {
  CalendarConnectionOwnershipConflictError,
  CalendarIntegrationConflictError,
  CalendarProviderSubjectQuarantinedError,
  CalendarSelectionLimitError,
  calendarExternalIdHash,
  type CalendarKeyRotationRepository,
  type CalendarSyncClaim
} from "@uredan/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { calendarProviderSubjectHashCandidates } from "./calendar-secret-envelope";
import { resolveCalendarIntegrationConfig } from "./calendar-integration-config";
import {
  CalendarIntegrationServiceError,
  createCalendarIntegrationService
} from "./calendar-integration-service";
import { GoogleCalendarProviderError, type GoogleEventsPage } from "./google-calendar-provider";
import {
  calendar,
  calendarHash,
  config,
  connection,
  connectionId,
  deletionClaimToken,
  environment,
  grant,
  now,
  oauthRepository,
  otherConnectionId,
  otherOwnerId,
  ownerId,
  projectionEpoch,
  provider,
  repository,
  watch,
  watchTokenHash
} from "./calendar-integration-service.test-support";

describe("calendar authorization orchestration", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects a 26th new account while leaving reconnect available", async () => {
    const accounts = Array.from({ length: 25 }, (_, index) =>
      connection(
        `${String(index).padStart(8, "0")}-0000-4000-8000-000000000000`,
        ownerId,
        index.toString(16).padStart(64, "0")
      )
    );
    const repo = repository({ listConnections: vi.fn(async () => accounts) });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now
    });

    await expect(
      service.beginAuthorization({
        ownerId,
        sessionId: "session",
        returnTo: "/settings/integrations",
        canWrite: true
      })
    ).rejects.toBeInstanceOf(CalendarIntegrationServiceError);
    expect(repo.createOAuthTransaction).not.toHaveBeenCalled();
  });

  it("replays a wrong-account outcome without revoking another stored account grant", async () => {
    const reconnect = connection(connectionId, ownerId, "d".repeat(64));
    const selected = connection(otherConnectionId, ownerId, "e".repeat(64));
    const repo = oauthRepository({ reconnect, existing: selected });
    const google = provider({ exchange: vi.fn(async () => grant) });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      returnTo: "/settings/integrations",
      reconnectConnectionId: connectionId,
      canWrite: true
    });
    const state = authorization.searchParams.get("state")!;

    await expect(
      service.completeAuthorization({ ownerId, sessionId: "session", state, code: "code" })
    ).resolves.toEqual({ kind: "wrong-account", accountId: connectionId });
    await expect(
      service.completeAuthorization({ ownerId, sessionId: "session", state, code: "code" })
    ).resolves.toEqual({ kind: "wrong-account", accountId: connectionId });
    expect(google.exchange).toHaveBeenCalledOnce();
    expect(google.revoke).not.toHaveBeenCalled();
  });

  it("rechecks planner entitlement on the OAuth callback before token exchange", async () => {
    const repo = oauthRepository({ existing: null });
    const google = provider({ exchange: vi.fn(async () => grant) });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: false, timeZone: "Europe/Zagreb" })
    });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      returnTo: "/settings/integrations",
      canWrite: true
    });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        state: authorization.searchParams.get("state")!,
        code: "code"
      })
    ).resolves.toEqual({ kind: "error", accountId: null });
    expect(google.exchange).not.toHaveBeenCalled();
  });

  it("reports only a bounded authorization phase and failure class", async () => {
    const repo = oauthRepository({ existing: null });
    const rawProviderMessage = "secret token response details";
    const google = provider({
      exchange: vi.fn(async () => {
        throw new GoogleCalendarProviderError("invalid_grant", rawProviderMessage);
      })
    });
    const reportAuthorizationFailure = vi.fn();
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      reportAuthorizationFailure,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      returnTo: "/settings/integrations",
      canWrite: true
    });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        state: authorization.searchParams.get("state")!,
        code: "code"
      })
    ).resolves.toEqual({ kind: "error", accountId: null });

    expect(reportAuthorizationFailure).toHaveBeenCalledWith({
      event: "calendar_authorization_failed",
      phase: "token_exchange",
      reason: "invalid_grant",
      connectionPersisted: false
    });
    expect(JSON.stringify(reportAuthorizationFailure.mock.calls)).not.toContain(rawProviderMessage);
  });

  it.each<[string, Error]>([
    ["subject lookup outage", new Error("lookup unavailable")],
    ["concurrent ownership winner", new CalendarConnectionOwnershipConflictError()],
    ["active subject quarantine", new CalendarProviderSubjectQuarantinedError()]
  ])("does not revoke a possibly stored grant after %s", async (_label, failure) => {
    const failsDuringConfirmation =
      failure instanceof CalendarConnectionOwnershipConflictError ||
      failure instanceof CalendarProviderSubjectQuarantinedError;
    const repo = oauthRepository({
      ...(failsDuringConfirmation
        ? { existing: null, confirmError: failure }
        : { lookupError: failure })
    });
    const google = provider({
      exchange: vi.fn(async () => grant),
      calendars: vi.fn(async () => [
        {
          externalId: "primary@example.test",
          label: "Personal",
          accessRole: "owner" as const,
          selectable: true,
          primary: true,
          providerSelected: true,
          sourceTimezone: "Europe/Zagreb"
        }
      ])
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      returnTo: "/settings/integrations",
      canWrite: true
    });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        state: authorization.searchParams.get("state")!,
        code: "code"
      })
    ).resolves.toMatchObject({ kind: "error" });
    expect(google.revoke).not.toHaveBeenCalled();
  });

  it("never revokes a discarded callback token after a successful empty lookup", async () => {
    const repo = oauthRepository({ existing: null });
    const google = provider({
      exchange: vi.fn(async () => grant),
      calendars: vi.fn(async () => {
        throw new Error("CalendarList unavailable after a concurrent winner");
      })
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      returnTo: "/settings/integrations",
      canWrite: true
    });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        state: authorization.searchParams.get("state")!,
        code: "code"
      })
    ).resolves.toMatchObject({ kind: "error" });
    expect(repo.findConnectionBySubjectHashes).toHaveBeenCalledOnce();
    expect(google.revoke).not.toHaveBeenCalled();
  });

  it("canonicalizes Google issuer aliases before lifecycle subject lookup", async () => {
    const expected = calendarProviderSubjectHashCandidates(
      "https://accounts.google.com",
      grant.identity.subject,
      config.secrets!.identityKeys
    )[0]!;
    const repo = oauthRepository({
      existing: connection(otherConnectionId, otherOwnerId, expected.hash)
    });
    const google = provider({ exchange: vi.fn(async () => grant) });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      returnTo: "/settings/integrations",
      canWrite: true
    });
    await service.completeAuthorization({
      ownerId,
      sessionId: "session",
      state: authorization.searchParams.get("state")!,
      code: "code"
    });

    expect(repo.findConnectionBySubjectHashes).toHaveBeenCalledWith(
      expect.arrayContaining([expected])
    );
    expect(google.revoke).not.toHaveBeenCalled();
  });

  it("binds reconnect to a historical identity and asks persistence to migrate it to active", async () => {
    const activeIdentityVersion = "sha256-JXjM-GRbLR3BDEZe";
    const historicalIdentityVersion = config.secrets!.identityKeys.activeKeyVersion;
    const rotationEnvironment = {
      ...environment,
      UREDAN_CALENDAR_IDENTITY_ACTIVE_KEY: activeIdentityVersion,
      UREDAN_CALENDAR_IDENTITY_KEYS: JSON.stringify({
        [activeIdentityVersion]: Buffer.alloc(32, 8).toString("base64url"),
        [historicalIdentityVersion]: Buffer.alloc(32, 7).toString("base64url")
      })
    };
    const rotationConfig = resolveCalendarIntegrationConfig(rotationEnvironment);
    if (!rotationConfig.secrets) throw new Error("Expected rotation secrets.");
    const candidates = calendarProviderSubjectHashCandidates(
      grant.identity.issuer,
      grant.identity.subject,
      rotationConfig.secrets.identityKeys
    );
    const activeIdentity = candidates.find(
      ({ keyVersion }) => keyVersion === activeIdentityVersion
    )!;
    const historicalIdentity = candidates.find(
      ({ keyVersion }) => keyVersion === historicalIdentityVersion
    )!;
    const reconnect = connection(
      connectionId,
      ownerId,
      historicalIdentity.hash,
      historicalIdentity.keyVersion
    );
    const repo = oauthRepository({ reconnect, existing: reconnect });
    repo.confirmConnection = vi.fn(async (owner, value) => ({
      connection: connection(
        value.id,
        owner,
        value.providerSubjectHash,
        value.providerSubjectKeyVersion
      ),
      replayed: false
    }));
    repo.replaceCalendars = vi.fn(async () => ({ calendars: [], removed: [] }));
    const service = createCalendarIntegrationService({
      repository: repo,
      environment: rotationEnvironment,
      now: () => now,
      provider: provider({ exchange: vi.fn(async () => grant) }),
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      returnTo: "/settings/integrations",
      reconnectConnectionId: connectionId,
      canWrite: true
    });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        state: authorization.searchParams.get("state")!,
        code: "code"
      })
    ).resolves.toEqual({ kind: "connected", accountId: connectionId });
    expect(repo.createOAuthTransaction).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        expectedSubjectHash: historicalIdentity.hash,
        expectedSubjectKeyVersion: historicalIdentity.keyVersion
      })
    );
    expect(repo.confirmConnection).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        providerSubjectHash: activeIdentity.hash,
        providerSubjectKeyVersion: activeIdentity.keyVersion,
        providerSubjectCandidates: expect.arrayContaining([activeIdentity, historicalIdentity])
      })
    );
  });

  it("returns a connected account as syncing until its scheduled initial cohort completes", async () => {
    const repo = oauthRepository({ existing: null });
    repo.confirmConnection = vi.fn(async (owner, value) => ({
      connection: connection(value.id, owner, value.providerSubjectHash),
      replayed: false
    }));
    repo.replaceCalendars = vi.fn(async (_owner, id) => ({
      calendars: [calendar({ connectionId: id, status: "syncing" })],
      removed: []
    }));
    repo.markConnectionHealth = vi.fn(async (_owner, id) => connection(id));
    const google = provider({
      exchange: vi.fn(async () => grant),
      calendars: vi.fn(async () => [
        {
          externalId: "primary@example.test",
          label: "Personal",
          accessRole: "owner" as const,
          selectable: true,
          primary: true,
          providerSelected: true,
          sourceTimezone: "Europe/Zagreb"
        }
      ])
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      returnTo: "/settings/integrations",
      canWrite: true
    });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        state: authorization.searchParams.get("state")!,
        code: "code"
      })
    ).resolves.toMatchObject({ kind: "connected" });
    expect(repo.markConnectionHealth).toHaveBeenCalledWith(
      ownerId,
      expect.any(String),
      expect.objectContaining({ status: "syncing", reason: "initial_sync" })
    );
    expect(repo.markCalendarDue).toHaveBeenCalledOnce();
  });

  it("keeps a persisted grant and returns reconnect recovery when calendar setup fails", async () => {
    const repo = oauthRepository({ existing: null });
    repo.confirmConnection = vi.fn(async (owner, value) => ({
      connection: connection(value.id, owner, value.providerSubjectHash),
      replayed: false
    }));
    repo.replaceCalendars = vi.fn(async () => {
      throw new Error("calendar persistence unavailable");
    });
    repo.markConnectionHealth = vi.fn(async (_owner, id) =>
      connection(id, ownerId, "a".repeat(64))
    );
    const google = provider({
      exchange: vi.fn(async () => grant),
      calendars: vi.fn(async () => [])
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      returnTo: "/settings/integrations",
      canWrite: true
    });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        state: authorization.searchParams.get("state")!,
        code: "code"
      })
    ).resolves.toMatchObject({ kind: "error", accountId: expect.any(String) });
    expect(repo.markConnectionHealth).toHaveBeenCalledWith(
      ownerId,
      expect.any(String),
      expect.objectContaining({ status: "needs_reconnect", reason: "setup_incomplete" })
    );
    expect(google.revoke).not.toHaveBeenCalled();
  });
});
import { randomUUID } from "node:crypto";
