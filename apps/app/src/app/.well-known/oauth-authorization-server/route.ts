import { handleAuthorizationServerMetadata } from "@/lib/mcp-server";

export function GET(request: Request): Promise<Response> {
  return handleAuthorizationServerMetadata(request);
}

export function OPTIONS(request: Request): Promise<Response> {
  return handleAuthorizationServerMetadata(request);
}
