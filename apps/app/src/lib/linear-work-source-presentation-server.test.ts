import { createIntegrationProviderRegistry, linearProviderManifestV1 } from "@uredan/application";
import { describe, expect, it, vi } from "vitest";
import {
  linearObservationEnvironment,
  linearObservationFixture as f
} from "../../test-fixtures/linear-observations";
import { linearWorkSourceAvailableForOwner } from "./linear-work-source-presentation-server";

vi.mock("server-only", () => ({}));
const registered = createIntegrationProviderRegistry([linearProviderManifestV1]);

describe("Linear host presentation eligibility", () => {
  it("requires the exact registered read manifest and protected owner", () => {
    const environment = linearObservationEnvironment();
    expect(linearWorkSourceAvailableForOwner(f.ownerId, environment, registered)).toBe(true);
    expect(linearWorkSourceAvailableForOwner(f.ownerId, environment)).toBe(true);
    expect(
      linearWorkSourceAvailableForOwner(
        f.ownerId,
        environment,
        createIntegrationProviderRegistry([])
      )
    ).toBe(false);
    expect(linearWorkSourceAvailableForOwner(f.accountId, environment, registered)).toBe(false);
    for (const invalid of [undefined, null, "", "invalid"]) {
      expect(linearWorkSourceAvailableForOwner(invalid as never, environment, registered)).toBe(
        false
      );
    }
  });
  it("does not present a modified provider manifest as a certified read adapter", () => {
    const modified = createIntegrationProviderRegistry([
      { ...linearProviderManifestV1, displayName: "Modified Linear" }
    ]);
    expect(
      linearWorkSourceAvailableForOwner(f.ownerId, linearObservationEnvironment(), modified)
    ).toBe(false);
  });
  it("keeps creation consent independent and respects both read kill switches", () => {
    const environment = linearObservationEnvironment();
    expect(
      linearWorkSourceAvailableForOwner(
        f.ownerId,
        { ...environment, UREDAN_LINEAR_ISSUE_CREATE_ENABLED: "true" },
        registered
      )
    ).toBe(true);
    for (const override of [
      { UREDAN_WORK_SOURCES_ENABLED: "false" },
      { UREDAN_LINEAR_ENABLED: "false" },
      { LINEAR_OAUTH_CLIENT_SECRET: "" },
      { UREDAN_LINEAR_ROLLOUT_OWNER_IDS: "" }
    ])
      expect(
        linearWorkSourceAvailableForOwner(f.ownerId, { ...environment, ...override }, registered)
      ).toBe(false);
    expect(linearWorkSourceAvailableForOwner(f.ownerId, {}, registered)).toBe(false);
  });
  it("keeps the actual runtime disabled without valid production gates and cohort", () => {
    const environment = { ...linearObservationEnvironment(), VERCEL_ENV: "production" };
    expect(linearWorkSourceAvailableForOwner(f.ownerId, environment)).toBe(true);
    expect(linearWorkSourceAvailableForOwner(f.viewerId, environment)).toBe(false);
    expect(linearWorkSourceAvailableForOwner(f.ownerId, {})).toBe(false);
    for (const override of [
      { UREDAN_WORK_SOURCES_ENABLED: "false" },
      { UREDAN_LINEAR_ENABLED: "false" },
      { UREDAN_LINEAR_ROLLOUT_OWNER_IDS: "" },
      { UREDAN_LINEAR_CREDENTIAL_KEYS: "" },
      { LINEAR_OAUTH_CLIENT_SECRET: "" }
    ])
      expect(linearWorkSourceAvailableForOwner(f.ownerId, { ...environment, ...override })).toBe(
        false
      );
  });
});
