import { handleMcpUnsupportedMethod } from "@/lib/mcp-http";

export const maxDuration = 30;

export async function POST(request: Request): Promise<Response> {
  // GET, DELETE, and OPTIONS should not load the application runtime.
  const { handleMcpPost } = await import("@/lib/mcp-server");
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
