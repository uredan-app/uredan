import { handleMcpPost, mcpMethodNotAllowedResponse } from "@/lib/mcp-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

export function POST(request: Request): Promise<Response> {
  return handleMcpPost(request);
}

export function GET(): Response {
  return mcpMethodNotAllowedResponse();
}

export function DELETE(): Response {
  return mcpMethodNotAllowedResponse();
}

export function OPTIONS(): Response {
  return mcpMethodNotAllowedResponse();
}
