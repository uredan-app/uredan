import { assertSameOrigin, UnsafeRequestError } from "@/lib/http";

export const mcpSettingsRequestHeader = "x-uredan-settings-request";
export const mcpSettingsRequestValue = "mcp-grants";

export function assertMcpSettingsRequest(request: Request, mutation: boolean): void {
  if (request.headers.get(mcpSettingsRequestHeader) !== mcpSettingsRequestValue) {
    throw new UnsafeRequestError();
  }

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin") {
    throw new UnsafeRequestError();
  }

  if (mutation || request.headers.has("origin")) {
    assertSameOrigin(request);
  }
}
