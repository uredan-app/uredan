import { describe, expect, it, vi } from "vitest";

import type { WorkosMcpConfig } from "../src/config";
import {
  completeStandaloneConnect,
  deleteStandaloneConnectUser,
  listAuthorizedMcpApplications,
  resolveStandaloneConnectAuthorization,
  resolveStandaloneConnectOwnerId,
  revokeAuthorizedMcpApplication
} from "../src/workos";

const config: WorkosMcpConfig = {
  apiKey: "sk_test",
  appOrigin: "https://app.uredan.test",
  authKitDomain: "https://auth.uredan.test",
  authMode: "workos",
  enabled: true,
  grantHashSecret: "g".repeat(32),
  issuer: "https://auth.uredan.test",
  jwksUrl: "https://auth.uredan.test/oauth2/jwks",
  rolloutOwnerIds: null,
  resourceUrl: "https://app.uredan.test/mcp"
};

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status });
}

describe("WorkOS Standalone Connect adapter", () => {
  it("completes from the validated Uredan owner and validates the redirect origin", async () => {
    const request = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      json({
        redirect_uri: "https://auth.uredan.test/oauth/authorize/complete?state=opaque"
      })
    );
    await expect(
      completeStandaloneConnect(
        config,
        {
          email: "person@example.com",
          externalAuthId: "ext_auth_123",
          ownerId: "674025ac-5930-46d2-98e1-4fb9f6b61c8d"
        },
        request
      )
    ).resolves.toBe("https://auth.uredan.test/oauth/authorize/complete?state=opaque");

    const [, init] = request.mock.calls[0]!;
    const body = JSON.parse(String(init?.body));
    expect(body).toEqual({
      external_auth_id: "ext_auth_123",
      user: {
        id: "674025ac-5930-46d2-98e1-4fb9f6b61c8d",
        email: "person@example.com"
      }
    });
    expect(init?.headers).toMatchObject({
      Authorization: "Bearer sk_test",
      "Content-Type": "application/json"
    });
  });

  it("resolves a verified WorkOS user subject to its Uredan external owner ID", async () => {
    const request = vi.fn(async () =>
      json({
        id: "user_workos",
        external_id: "674025ac-5930-46d2-98e1-4fb9f6b61c8d"
      })
    );

    await expect(resolveStandaloneConnectOwnerId(config, "user_workos", request)).resolves.toBe(
      "674025ac-5930-46d2-98e1-4fb9f6b61c8d"
    );
    expect(request).toHaveBeenCalledWith(
      "https://api.workos.com/user_management/users/user_workos",
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({ Authorization: "Bearer sk_test" })
      })
    );
  });

  it("fails closed when the WorkOS user has no valid Uredan external owner ID", async () => {
    await expect(
      resolveStandaloneConnectOwnerId(config, "user_workos", async () =>
        json({ id: "user_workos", external_id: "not-an-owner-uuid" })
      )
    ).rejects.toMatchObject({
      name: "McpProviderError",
      operation: "get-user-response",
      status: 200
    });
  });

  it("resolves scopes only from the exact owner, client, and resource authorization", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        json({
          id: "user_workos",
          external_id: "674025ac-5930-46d2-98e1-4fb9f6b61c8d"
        })
      )
      .mockResolvedValueOnce(
        json({
          data: [
            {
              granted_scopes: ["tasks:read", "offline_access"],
              oauth_resource: "https://app.uredan.test/mcp",
              application: {
                id: "conn_app_123",
                client_id: "client_123",
                name: "Codex"
              }
            },
            {
              granted_scopes: ["tasks:write"],
              oauth_resource: "https://another-resource.test/mcp",
              application: {
                id: "conn_app_456",
                client_id: "client_123",
                name: "Other"
              }
            }
          ]
        })
      );

    await expect(
      resolveStandaloneConnectAuthorization(
        config,
        { ownerId: "674025ac-5930-46d2-98e1-4fb9f6b61c8d", clientId: "client_123" },
        request
      )
    ).resolves.toEqual({
      ownerId: "674025ac-5930-46d2-98e1-4fb9f6b61c8d",
      scopes: ["tasks:read", "offline_access"]
    });
    expect(request.mock.calls.map(([url]) => String(url))).toEqual([
      "https://api.workos.com/user_management/users/external_id/674025ac-5930-46d2-98e1-4fb9f6b61c8d",
      "https://api.workos.com/user_management/users/user_workos/authorized_applications?limit=100"
    ]);
  });

  it("fails closed when the exact provider authorization is missing or ambiguous", async () => {
    const user = {
      id: "user_workos",
      external_id: "674025ac-5930-46d2-98e1-4fb9f6b61c8d"
    };
    const grant = {
      granted_scopes: ["tasks:read"],
      oauth_resource: "https://app.uredan.test/mcp",
      application: {
        id: "conn_app_123",
        client_id: "client_123",
        name: "Codex"
      }
    };

    for (const data of [
      [{ ...grant, application: { ...grant.application, client_id: "other_client" } }],
      [{ ...grant, oauth_resource: "https://another-resource.test/mcp" }],
      [grant, { ...grant, application: { ...grant.application, id: "conn_app_456" } }]
    ]) {
      const request = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(json(user))
        .mockResolvedValueOnce(json({ data }));
      await expect(
        resolveStandaloneConnectAuthorization(
          config,
          { ownerId: "674025ac-5930-46d2-98e1-4fb9f6b61c8d", clientId: "client_123" },
          request
        )
      ).rejects.toMatchObject({
        name: "McpProviderError",
        operation: "resolve-authorization-response",
        status: 200
      });
    }
  });

  it("uses one resource-less authorization only when no exact resource match exists", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        json({
          id: "user_workos",
          external_id: "674025ac-5930-46d2-98e1-4fb9f6b61c8d"
        })
      )
      .mockResolvedValueOnce(
        json({
          data: [
            {
              granted_scopes: ["openid", "offline_access"],
              oauth_resource: null,
              application: {
                id: "conn_app_123",
                client_id: "client_123",
                name: "ChatGPT"
              }
            },
            {
              granted_scopes: ["tasks:delete"],
              oauth_resource: "https://another-resource.test/mcp",
              application: {
                id: "conn_app_other",
                client_id: "client_123",
                name: "Other"
              }
            }
          ]
        })
      );

    await expect(
      resolveStandaloneConnectAuthorization(
        config,
        { ownerId: "674025ac-5930-46d2-98e1-4fb9f6b61c8d", clientId: "client_123" },
        request
      )
    ).resolves.toEqual({
      ownerId: "674025ac-5930-46d2-98e1-4fb9f6b61c8d",
      scopes: ["openid", "offline_access"]
    });
  });

  it("prefers one exact resource authorization over a resource-less record", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        json({
          id: "user_workos",
          external_id: "674025ac-5930-46d2-98e1-4fb9f6b61c8d"
        })
      )
      .mockResolvedValueOnce(
        json({
          data: [
            {
              granted_scopes: ["openid"],
              oauth_resource: null,
              application: {
                id: "conn_app_123",
                client_id: "client_123",
                name: "ChatGPT"
              }
            },
            {
              granted_scopes: ["tasks:read"],
              oauth_resource: "https://app.uredan.test/mcp",
              application: {
                id: "conn_app_123",
                client_id: "client_123",
                name: "ChatGPT"
              }
            }
          ]
        })
      );

    await expect(
      resolveStandaloneConnectAuthorization(
        config,
        { ownerId: "674025ac-5930-46d2-98e1-4fb9f6b61c8d", clientId: "client_123" },
        request
      )
    ).resolves.toMatchObject({ scopes: ["tasks:read"] });
  });

  it("rejects ambiguous resource-less authorizations", async () => {
    const application = {
      id: "conn_app_123",
      client_id: "client_123",
      name: "ChatGPT"
    };
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        json({
          id: "user_workos",
          external_id: "674025ac-5930-46d2-98e1-4fb9f6b61c8d"
        })
      )
      .mockResolvedValueOnce(
        json({
          data: [
            { granted_scopes: ["openid"], oauth_resource: null, application },
            { granted_scopes: ["offline_access"], application }
          ]
        })
      );

    await expect(
      resolveStandaloneConnectAuthorization(
        config,
        { ownerId: "674025ac-5930-46d2-98e1-4fb9f6b61c8d", clientId: "client_123" },
        request
      )
    ).rejects.toMatchObject({ operation: "resolve-authorization-response" });
  });

  it("lists one exact or resource-less Uredan authorization per application", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ id: "user_workos" }))
      .mockResolvedValueOnce(
        json({
          data: [
            {
              granted_scopes: ["openid"],
              oauth_resource: null,
              application: {
                id: "conn_app_chatgpt",
                client_id: "client_chatgpt",
                name: "ChatGPT"
              }
            },
            {
              granted_scopes: ["tasks:read"],
              oauth_resource: "https://another-resource.test/mcp",
              application: {
                id: "conn_app_other",
                client_id: "client_other",
                name: "Other"
              }
            }
          ]
        })
      );

    await expect(
      listAuthorizedMcpApplications(config, "674025ac-5930-46d2-98e1-4fb9f6b61c8d", request)
    ).resolves.toEqual([
      {
        applicationId: "conn_app_chatgpt",
        clientId: "client_chatgpt",
        name: "ChatGPT",
        scopes: ["openid"]
      }
    ]);
  });

  it("fails closed when the signed owner has no WorkOS external user", async () => {
    const request = vi.fn(async () => json({ message: "not found" }, 404));

    await expect(
      resolveStandaloneConnectAuthorization(
        config,
        { ownerId: "674025ac-5930-46d2-98e1-4fb9f6b61c8d", clientId: "client_123" },
        request
      )
    ).rejects.toMatchObject({
      name: "McpProviderError",
      operation: "get-user",
      status: 404
    });
    expect(request).toHaveBeenCalledWith(
      "https://api.workos.com/user_management/users/external_id/674025ac-5930-46d2-98e1-4fb9f6b61c8d",
      expect.objectContaining({ method: "GET" })
    );
  });

  it("rejects a provider-controlled off-origin redirect", async () => {
    await expect(
      completeStandaloneConnect(
        config,
        {
          email: "person@example.com",
          externalAuthId: "ext_auth_123",
          ownerId: "674025ac-5930-46d2-98e1-4fb9f6b61c8d"
        },
        async () => json({ redirect_uri: "https://attacker.test/finish" })
      )
    ).rejects.toMatchObject({
      name: "McpProviderError",
      operation: "unsafe-redirect"
    });
  });

  it("retains only allowlisted completion error metadata", async () => {
    let caught: unknown;
    try {
      await completeStandaloneConnect(
        config,
        {
          email: "person@example.com",
          externalAuthId: "ext_auth_123",
          ownerId: "674025ac-5930-46d2-98e1-4fb9f6b61c8d"
        },
        async () =>
          Response.json(
            {
              code: "user_consent_options_not_supported",
              message: "Sensitive provider detail for person@example.com"
            },
            {
              status: 400,
              headers: { "X-Request-ID": "request_01KZXQSAFE" }
            }
          )
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toMatchObject({
      name: "McpProviderError",
      operation: "complete",
      status: 400,
      code: "user_consent_options_not_supported",
      requestId: "request_01KZXQSAFE"
    });
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe(
      "AI access is temporarily unavailable. Please try again later."
    );
    expect(JSON.stringify(caught)).not.toContain("person@example.com");
    expect(JSON.stringify(caught)).not.toContain("Sensitive provider detail");
  });

  it("discards unrecognized completion error metadata", async () => {
    await expect(
      completeStandaloneConnect(
        config,
        {
          email: "person@example.com",
          externalAuthId: "ext_auth_123",
          ownerId: "674025ac-5930-46d2-98e1-4fb9f6b61c8d"
        },
        async () =>
          Response.json(
            {
              code: "secret_person_example_com",
              message: "Sensitive provider detail"
            },
            {
              status: 400,
              headers: { "X-Request-ID": "secret.person@example.com" }
            }
          )
      )
    ).rejects.toMatchObject({
      name: "McpProviderError",
      operation: "complete",
      status: 400,
      code: null,
      requestId: null
    });
  });

  it("revokes an authorized application by owner external ID and provider application ID", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ id: "user_workos" }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    await revokeAuthorizedMcpApplication(
      config,
      {
        ownerId: "674025ac-5930-46d2-98e1-4fb9f6b61c8d",
        applicationId: "conn_app_123"
      },
      request
    );

    expect(request.mock.calls.map(([url, init]) => [String(url), init?.method])).toEqual([
      [
        "https://api.workos.com/user_management/users/external_id/674025ac-5930-46d2-98e1-4fb9f6b61c8d",
        "GET"
      ],
      [
        "https://api.workos.com/user_management/users/user_workos/authorized_applications/conn_app_123",
        "DELETE"
      ]
    ]);
  });

  it("treats a missing remote user as idempotent account deletion", async () => {
    const request = vi.fn(async () => json({ error: "not found" }, 404));
    await expect(
      deleteStandaloneConnectUser(config, "674025ac-5930-46d2-98e1-4fb9f6b61c8d", request)
    ).resolves.toBeUndefined();
    expect(request).toHaveBeenCalledTimes(1);
  });
});
