import { beforeEach, describe, expect, it, vi } from "vitest";

const metadataRouteMocks = vi.hoisted(() => ({
  authorization: vi.fn(),
  protectedResource: vi.fn()
}));

vi.mock("@/lib/mcp-server", () => ({
  handleAuthorizationServerMetadata: metadataRouteMocks.authorization,
  handleProtectedResourceMetadata: metadataRouteMocks.protectedResource
}));

import {
  GET as getAuthorization,
  OPTIONS as optionsAuthorization
} from "./oauth-authorization-server/route";
import {
  GET as getProtectedRoot,
  OPTIONS as optionsProtectedRoot
} from "./oauth-protected-resource/route";
import {
  GET as getProtectedMcp,
  OPTIONS as optionsProtectedMcp
} from "./oauth-protected-resource/mcp/route";

describe("OAuth discovery route wrappers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    metadataRouteMocks.authorization.mockResolvedValue(Response.json({ issuer: "provider" }));
    metadataRouteMocks.protectedResource.mockResolvedValue(
      Response.json({ resource: "https://app.uredan.test/mcp" })
    );
  });

  it.each([
    [
      getProtectedRoot,
      "https://app.uredan.test/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource"
    ],
    [
      optionsProtectedRoot,
      "https://app.uredan.test/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource"
    ],
    [
      getProtectedMcp,
      "https://app.uredan.test/.well-known/oauth-protected-resource/mcp",
      "/.well-known/oauth-protected-resource/mcp"
    ],
    [
      optionsProtectedMcp,
      "https://app.uredan.test/.well-known/oauth-protected-resource/mcp",
      "/.well-known/oauth-protected-resource/mcp"
    ]
  ])("passes the exact protected-resource path", async (handler, url, path) => {
    const request = new Request(url);
    await handler(request);
    expect(metadataRouteMocks.protectedResource).toHaveBeenCalledWith(request, path);
  });

  it.each([getAuthorization, optionsAuthorization])(
    "delegates authorization metadata without local interpretation",
    async (handler) => {
      const request = new Request("https://app.uredan.test/.well-known/oauth-authorization-server");
      await handler(request);
      expect(metadataRouteMocks.authorization).toHaveBeenCalledWith(request);
    }
  );
});
