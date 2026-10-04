import { handleMcpPost, handleMcpUnsupportedMethod } from "@/lib/mcp-server";

export const maxDuration = 30;

export function POST(request: Request): Promise<Response> {
  return handleMcpPost(request);
}

export function GET(): Response {
  return handleMcpUnsupportedMethod();
}

export function DELETE(): Response {
  return handleMcpUnsupportedMethod();
}

export function OPTIONS(): Response {
  return handleMcpUnsupportedMethod();
}
