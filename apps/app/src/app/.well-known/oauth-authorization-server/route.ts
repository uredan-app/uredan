import { handleAuthorizationServerMetadata } from "@/lib/mcp-metadata";

export function GET(request: Request): Promise<Response> {
  return handleAuthorizationServerMetadata(request);
}

export function OPTIONS(request: Request): Promise<Response> {
  return handleAuthorizationServerMetadata(request);
}
