import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

/**
 * Registers trivial diagnostic tools used to verify the transport/loop is alive.
 * Kept dependency-free so it can prove the server wiring before any real adapter exists.
 */
export function registerDiagnosticsTools(server: McpServer): void {
  server.registerTool(
    "ping",
    {
      title: "Ping",
      description: "Health check. Returns 'pong'. Read-only, no side effects.",
    },
    async () => {
      return {
        content: [{ type: "text", text: "pong" }],
      };
    },
  );
}
