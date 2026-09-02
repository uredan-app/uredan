import { describe, expect, it } from "vitest";

import providerManifestHistory from "../src/integrations/provider-manifest-history.json";
import {
  gmailAddOnCaptureScopesV1,
  gmailAppsScriptCaptureScopesV1,
  gmailCaptureProjectionFieldsV1,
  gmailConnectionBaseScopesV1,
  gmailCurrentMessageMetadataHeadersV1,
  gmailDraftScopeV1,
  gmailExcludedScopesV1,
  gmailGateNamesV1,
  gmailProviderManifestV1,
  gmailProviderOperationAllowlistV1,
  gmailReviewedDraftFieldsV1,
  integrationProviderRegistry
} from "../src";

describe("Gmail provider contract v1", () => {
  it("keeps immutable connection identity separate from exact provider-operation scopes", () => {
    expect(gmailAddOnCaptureScopesV1).toEqual([
      "https://www.googleapis.com/auth/gmail.addons.execute",
      "https://www.googleapis.com/auth/gmail.addons.current.message.metadata",
      "https://www.googleapis.com/auth/userinfo.email"
    ]);
    expect(gmailConnectionBaseScopesV1).toEqual(["openid", ...gmailAddOnCaptureScopesV1]);
    expect(gmailDraftScopeV1).toBe("https://www.googleapis.com/auth/gmail.compose");
    expect(new Set(gmailConnectionBaseScopesV1).size).toBe(gmailConnectionBaseScopesV1.length);
    expect(gmailConnectionBaseScopesV1).not.toContain(gmailDraftScopeV1);
    for (const scope of gmailExcludedScopesV1) {
      expect(gmailConnectionBaseScopesV1).not.toContain(scope);
    }
  });

  it("pins the only accepted Gmail endpoint, method, scope, header, and field inventories", () => {
    expect(gmailProviderOperationAllowlistV1).toEqual([
      {
        id: "current_message_metadata_get",
        method: "GET",
        origin: "https://gmail.googleapis.com",
        pathTemplate: "/gmail/v1/users/me/messages/{messageId}",
        requiredScopes: gmailAddOnCaptureScopesV1
      },
      {
        id: "draft_create",
        method: "POST",
        origin: "https://gmail.googleapis.com",
        pathTemplate: "/gmail/v1/users/me/drafts",
        requiredScopes: [gmailDraftScopeV1]
      }
    ]);
    expect(gmailCurrentMessageMetadataHeadersV1).toEqual([
      "Subject",
      "Reply-To",
      "From",
      "Message-ID",
      "References"
    ]);
    expect(gmailCaptureProjectionFieldsV1).toEqual([
      "account.subject",
      "account.label",
      "message.id",
      "thread.id",
      "task.title",
      "draft.reply_to",
      "draft.rfc_message_id",
      "draft.references",
      "source.external_url",
      "source.captured_at",
      "source.provider_version"
    ]);
    expect(gmailReviewedDraftFieldsV1).toEqual([
      "draft.account",
      "draft.to",
      "draft.cc",
      "draft.bcc",
      "draft.subject",
      "draft.body",
      "draft.thread_association"
    ]);
    expect(
      gmailProviderOperationAllowlistV1.some(({ pathTemplate }) =>
        /send|messages|labels|watch|delete|update|list/iu.test(
          pathTemplate.replace("/messages/{messageId}", "")
        )
      )
    ).toBe(false);
  });

  it("exports a parsed, registered, and independently default-off Gmail manifest", () => {
    expect(gmailProviderManifestV1).toMatchObject({
      provider: "gmail",
      manifestVersion: 1,
      durableUrl: {
        kind: "canonical_https",
        allowedOrigins: ["https://mail.google.com"],
        query: "allowlisted",
        allowedQueryKeys: ["view", "th", "search", "source", "tf"]
      },
      gates: {
        platform: gmailGateNamesV1.platform,
        provider: gmailGateNamesV1.provider
      },
      connections: { cardinality: "zero_to_many" },
      delivery: { outbound: { idempotency: "required", defaultEnabled: false } },
      privacy: { deliveryReceiptRetentionDays: null }
    });
    expect(gmailProviderManifestV1.capabilities).toHaveLength(2);
    expect(gmailProviderManifestV1.capabilities[0]).toMatchObject({
      id: "current_message_capture",
      directions: {
        capture_link: {
          support: "supported",
          minimumScopes: gmailAppsScriptCaptureScopesV1,
          escalatedScopes: [],
          providerAccess: "read_only"
        }
      }
    });
    expect(gmailProviderManifestV1.capabilities[1]).toMatchObject({
      id: "reviewed_draft",
      directions: {
        prepare_externally: {
          support: "supported",
          minimumScopes: gmailAddOnCaptureScopesV1,
          escalatedScopes: [gmailDraftScopeV1],
          providerAccess: "provider_write",
          confirmation: "preview_and_confirm"
        }
      }
    });
    expect(Object.isFrozen(gmailProviderManifestV1)).toBe(true);
    expect(Object.isFrozen(gmailProviderManifestV1.capabilities)).toBe(true);
    expect(integrationProviderRegistry.getExact("gmail", 1)).toStrictEqual(gmailProviderManifestV1);
    expect(integrationProviderRegistry.manifests.map(({ provider }) => provider)).toContain(
      "gmail"
    );
    expect(providerManifestHistory.providers).toHaveProperty("gmail");
  });

  it("does not smuggle a rejected Gmail permission into either direction", () => {
    const declaredScopes = gmailProviderManifestV1.capabilities.flatMap(({ directions }) =>
      Object.values(directions).flatMap((direction) =>
        direction.support === "supported"
          ? [...direction.minimumScopes, ...direction.escalatedScopes]
          : []
      )
    );
    for (const scope of gmailExcludedScopesV1) expect(declaredScopes).not.toContain(scope);
  });
});
