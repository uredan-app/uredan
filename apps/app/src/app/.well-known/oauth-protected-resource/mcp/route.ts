import { handleProtectedResourceMetadata } from "@/lib/mcp-server";

export function GET(request: Request): Promise<Response> {
  return handleProtectedResourceMetadata(request, "/.well-known/oauth-protected-resource/mcp");
}

export function OPTIONS(request: Request): Promise<Response> {
  return handleProtectedResourceMetadata(request, "/.well-known/oauth-protected-resource/mcp");
}
