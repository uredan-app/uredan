import { handleAuthorizationServerMetadata } from "@/lib/mcp-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET(request: Request): Promise<Response> {
  return handleAuthorizationServerMetadata(request);
}

export function OPTIONS(request: Request): Promise<Response> {
  return handleAuthorizationServerMetadata(request);
}
