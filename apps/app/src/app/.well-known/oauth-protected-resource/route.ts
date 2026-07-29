import { handleProtectedResourceMetadata } from "@/lib/mcp-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET(request: Request): Promise<Response> {
  return handleProtectedResourceMetadata(request, "/.well-known/oauth-protected-resource");
}

export function OPTIONS(request: Request): Promise<Response> {
  return handleProtectedResourceMetadata(request, "/.well-known/oauth-protected-resource");
}
