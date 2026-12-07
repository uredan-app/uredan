import { handleProtectedResourceMetadata } from "@/lib/mcp-metadata";

export function GET(request: Request): Promise<Response> {
  return handleProtectedResourceMetadata(request, "/.well-known/oauth-protected-resource/mcp");
}

export function OPTIONS(request: Request): Promise<Response> {
  return handleProtectedResourceMetadata(request, "/.well-known/oauth-protected-resource/mcp");
}
