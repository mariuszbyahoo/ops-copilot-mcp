import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerDiagnosticsTools } from "./tools/diagnostics.js";

/**
 * Ops-Copilot MCP server entrypoint.
 *
 * stdio rule: stdout is the JSON-RPC protocol channel. ALL logging MUST go to stderr.
 * A stray console.log writes to stdout and corrupts the stream — the server then
 * "won't connect." Use console.error (stderr) everywhere.
 */
async function main(): Promise<void> {
  const server = new McpServer({
    name: "ops-copilot-mcp",
    version: "0.1.0",
  });

  // Dependency injection by hand happens here (adapter, policy, audit added in later prompts).
  registerDiagnosticsTools(server);

  const transport = new StdioServerTransport();
  await server.connect(transport);

  console.error("[ops-copilot-mcp] server connected over stdio");
}

main().catch((err) => {
  console.error("[ops-copilot-mcp] fatal:", err);
  process.exit(1);
});
