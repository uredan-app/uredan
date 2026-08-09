import { z } from "zod";

import {
  decryptCalendarSecret,
  encryptCalendarSecret,
  type CalendarSecretEnvelope,
  type CalendarSecretKeyring
} from "./calendar-secret-envelope";

const keyVersionSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/);
const countSchema = z.number().int().nonnegative();

export type CalendarKeyVersionCount = Readonly<{
  count: number;
  keyVersion: string;
}>;

export type CalendarKeyRotationInventory = Readonly<{
  credentialConnections: readonly CalendarKeyVersionCount[];
  credentialOAuthTransactions: readonly CalendarKeyVersionCount[];
  identityConnections: readonly CalendarKeyVersionCount[];
  identityOAuthExpectedSubjects: readonly CalendarKeyVersionCount[];
  identityOAuthSessions: readonly CalendarKeyVersionCount[];
  identityQuarantines: readonly CalendarKeyVersionCount[];
}>;

export type CalendarKeyRetirementCheck = Readonly<{
  credential: CalendarKeyRetirementDomain;
  identity: CalendarKeyRetirementDomain;
  ready: boolean;
}>;

export type CalendarKeyRetirementDomain = Readonly<{
  activeKeyVersion: string;
  blockingReferences: number;
  missingKeyVersions: readonly string[];
  ready: boolean;
}>;

export type CalendarCredentialRotationCandidate = Readonly<{
  envelope: CalendarSecretEnvelope;
  id: string;
  kind: "connection" | "oauth_transaction";
  ownerId: string;
}>;

export interface CalendarCredentialRotationRepository {
  listCredentialRotationCandidates(input: {
    historicalKeyVersions: readonly string[];
    limit: number;
    now: Date;
  }): Promise<readonly CalendarCredentialRotationCandidate[]>;
  replaceCredentialRotationCandidate(input: {
    candidate: CalendarCredentialRotationCandidate;
    replacement: CalendarSecretEnvelope;
    now: Date;
  }): Promise<boolean>;
}

function retirementDomain(
  groups: readonly (readonly CalendarKeyVersionCount[])[],
  keyring: CalendarSecretKeyring
): CalendarKeyRetirementDomain {
  const references = new Map<string, number>();
  for (const group of groups) {
    for (const entry of group) {
      const keyVersion = keyVersionSchema.parse(entry.keyVersion);
      references.set(
        keyVersion,
        (references.get(keyVersion) ?? 0) + countSchema.parse(entry.count)
      );
    }
  }
  const blockingReferences = [...references.entries()].reduce(
    (total, [keyVersion, count]) =>
      keyVersion === keyring.activeKeyVersion ? total : total + count,
    0
  );
  const missingKeyVersions = [...references.keys()]
    .filter((keyVersion) => !keyring.keys.has(keyVersion))
    .sort();
  return {
    activeKeyVersion: keyring.activeKeyVersion,
    blockingReferences,
    missingKeyVersions,
    ready: blockingReferences === 0 && missingKeyVersions.length === 0
  };
}

export function evaluateCalendarKeyRetirement(
  inventory: CalendarKeyRotationInventory,
  input: { credentialKeys: CalendarSecretKeyring; identityKeys: CalendarSecretKeyring }
): CalendarKeyRetirementCheck {
  const credential = retirementDomain(
    [inventory.credentialConnections, inventory.credentialOAuthTransactions],
    input.credentialKeys
  );
  const identity = retirementDomain(
    [
      inventory.identityConnections,
      inventory.identityOAuthExpectedSubjects,
      inventory.identityOAuthSessions,
      inventory.identityQuarantines
    ],
    input.identityKeys
  );
  return { credential, identity, ready: credential.ready && identity.ready };
}

export async function rotateCalendarCredentialSecrets(
  repository: CalendarCredentialRotationRepository,
  keyring: CalendarSecretKeyring,
  now: Date,
  limit = 32
): Promise<Readonly<{ attempted: number; blocked: number; raced: number; rewrapped: number }>> {
  const boundedLimit = z.number().int().min(1).max(100).parse(limit);
  const historicalKeyVersions = [...keyring.keys.keys()]
    .filter((keyVersion) => keyVersion !== keyring.activeKeyVersion)
    .sort();
  if (historicalKeyVersions.length === 0) {
    return { attempted: 0, blocked: 0, raced: 0, rewrapped: 0 };
  }
  const candidates = await repository.listCredentialRotationCandidates({
    historicalKeyVersions,
    limit: boundedLimit,
    now
  });
  let blocked = 0;
  let raced = 0;
  let rewrapped = 0;
  let nextIndex = 0;

  const worker = async () => {
    for (;;) {
      const candidate = candidates[nextIndex++];
      if (!candidate) return;
      try {
        const purpose = candidate.kind === "connection" ? "provider-refresh-token" : "oauth-pkce";
        const context = {
          ownerId: candidate.ownerId,
          connectionId: candidate.id,
          purpose
        } as const;
        const plaintext = decryptCalendarSecret(candidate.envelope, context, keyring);
        const replacement = encryptCalendarSecret(plaintext, context, keyring);
        if (
          await repository.replaceCredentialRotationCandidate({
            candidate,
            replacement,
            now
          })
        ) {
          rewrapped += 1;
        } else {
          raced += 1;
        }
      } catch {
        blocked += 1;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, candidates.length) }, () => worker()));
  return { attempted: candidates.length, blocked, raced, rewrapped };
}
