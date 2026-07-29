export const mcpTransportCompatibility = Object.freeze({
  activeAdapter: "mcp-handler with bounded JSON response normalization",
  sdkVersion: "1.29.0",
  mcpHandlerVersion: "1.1.0",
  mcpHandlerActive: true,
  reason:
    "Uredan wraps mcp-handler 1.1.0 with authenticated request handling and converts its bounded Streamable HTTP SSE framing to JSON before responding."
});
