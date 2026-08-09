import { describe, expect, it, vi } from "vitest";

import {
  evaluateCalendarKeyRetirement,
  rotateCalendarCredentialSecrets,
  type CalendarCredentialRotationCandidate,
  type CalendarCredentialRotationRepository,
  type CalendarKeyRotationInventory
} from "./calendar-key-rotation";
import {
  decryptCalendarSecret,
  encryptCalendarSecret,
  parseCalendarSecretKeyring
} from "./calendar-secret-envelope";

const oldVersion = "sha256-cs1uhCLEB_ttCYaQ";
const activeVersion = "sha256-dYd7tB05O1-4RVzm";
const ownerId = "674025ac-5930-46d2-98e1-4fb9f6b61c8d";
const connectionId = "5a3990c9-0dd2-4522-9c0f-38f97a7b4f16";
const transactionId = "b2e82958-a5ae-41c4-9fe1-220cd70b2bd4";
const now = new Date("2026-08-09T12:00:00.000Z");

function keyring(activeKeyVersion = activeVersion, includeOld = true) {
  return parseCalendarSecretKeyring({
    activeKeyVersion,
    encodedKeys: JSON.stringify({
      [activeVersion]: Buffer.alloc(32, 2).toString("base64url"),
      ...(includeOld ? { [oldVersion]: Buffer.alloc(32, 1).toString("base64url") } : {})
    })
  });
}

function inventory(
  changes: Partial<CalendarKeyRotationInventory> = {}
): CalendarKeyRotationInventory {
  return {
    credentialConnections: [],
    credentialOAuthTransactions: [],
    identityConnections: [],
    identityOAuthExpectedSubjects: [],
    identityOAuthSessions: [],
    identityQuarantines: [],
    ...changes
  };
}

describe("calendar key rotation", () => {
  it("blocks retirement on every historical or unavailable required reference", () => {
    const check = evaluateCalendarKeyRetirement(
      inventory({
        credentialConnections: [
          { keyVersion: activeVersion, count: 2 },
          { keyVersion: oldVersion, count: 3 }
        ],
        credentialOAuthTransactions: [{ keyVersion: "sha256-missing00000000", count: 1 }],
        identityConnections: [{ keyVersion: oldVersion, count: 1 }],
        identityOAuthSessions: [{ keyVersion: activeVersion, count: 4 }],
        identityQuarantines: [{ keyVersion: oldVersion, count: 2 }]
      }),
      { credentialKeys: keyring(), identityKeys: keyring() }
    );

    expect(check).toEqual({
      credential: {
        activeKeyVersion: activeVersion,
        blockingReferences: 4,
        missingKeyVersions: ["sha256-missing00000000"],
        ready: false
      },
      identity: {
        activeKeyVersion: activeVersion,
        blockingReferences: 3,
        missingKeyVersions: [],
        ready: false
      },
      ready: false
    });
  });

  it("reports readiness only when every required reference uses each active key", () => {
    expect(
      evaluateCalendarKeyRetirement(
        inventory({
          credentialConnections: [{ keyVersion: activeVersion, count: 7 }],
          identityConnections: [{ keyVersion: activeVersion, count: 5 }]
        }),
        { credentialKeys: keyring(), identityKeys: keyring() }
      )
    ).toMatchObject({
      credential: { ready: true, blockingReferences: 0 },
      identity: { ready: true, blockingReferences: 0 },
      ready: true
    });
  });

  it("rewraps connection and OAuth secrets under exact owner-scoped contexts", async () => {
    const beforeRotation = keyring(oldVersion);
    const afterRotation = keyring(activeVersion);
    const candidates: CalendarCredentialRotationCandidate[] = [
      {
        kind: "connection",
        ownerId,
        id: connectionId,
        envelope: encryptCalendarSecret(
          "refresh-token",
          { ownerId, connectionId, purpose: "provider-refresh-token" },
          beforeRotation
        )
      },
      {
        kind: "oauth_transaction",
        ownerId,
        id: transactionId,
        envelope: encryptCalendarSecret(
          "oauth-payload",
          { ownerId, connectionId: transactionId, purpose: "oauth-pkce" },
          beforeRotation
        )
      }
    ];
    const replacements = new Map<string, CalendarCredentialRotationCandidate["envelope"]>();
    const repository: CalendarCredentialRotationRepository = {
      listCredentialRotationCandidates: vi.fn(async () => candidates),
      replaceCredentialRotationCandidate: vi.fn(async ({ candidate, replacement }) => {
        replacements.set(candidate.id, replacement);
        return true;
      })
    };

    await expect(rotateCalendarCredentialSecrets(repository, afterRotation, now)).resolves.toEqual({
      attempted: 2,
      blocked: 0,
      raced: 0,
      rewrapped: 2
    });
    expect(repository.listCredentialRotationCandidates).toHaveBeenCalledWith({
      historicalKeyVersions: [oldVersion],
      limit: 32,
      now
    });
    expect(replacements.get(connectionId)?.keyVersion).toBe(activeVersion);
    expect(
      decryptCalendarSecret(
        replacements.get(connectionId)!,
        { ownerId, connectionId, purpose: "provider-refresh-token" },
        afterRotation
      )
    ).toBe("refresh-token");
    expect(
      decryptCalendarSecret(
        replacements.get(transactionId)!,
        { ownerId, connectionId: transactionId, purpose: "oauth-pkce" },
        afterRotation
      )
    ).toBe("oauth-payload");
  });

  it("leaves unavailable historical keys to inventory and counts compare-and-swap races", async () => {
    const candidate: CalendarCredentialRotationCandidate = {
      kind: "connection",
      ownerId,
      id: connectionId,
      envelope: encryptCalendarSecret(
        "refresh-token",
        { ownerId, connectionId, purpose: "provider-refresh-token" },
        keyring(oldVersion)
      )
    };
    const missingHistorical = keyring(activeVersion, false);
    const repository: CalendarCredentialRotationRepository = {
      listCredentialRotationCandidates: vi.fn(async () => [candidate]),
      replaceCredentialRotationCandidate: vi.fn(async () => false)
    };

    await expect(
      rotateCalendarCredentialSecrets(repository, missingHistorical, now)
    ).resolves.toEqual({ attempted: 0, blocked: 0, raced: 0, rewrapped: 0 });
    expect(repository.listCredentialRotationCandidates).not.toHaveBeenCalled();
    expect(repository.replaceCredentialRotationCandidate).not.toHaveBeenCalled();

    await expect(
      rotateCalendarCredentialSecrets(repository, keyring(activeVersion), now)
    ).resolves.toEqual({ attempted: 1, blocked: 0, raced: 1, rewrapped: 0 });
  });
});
