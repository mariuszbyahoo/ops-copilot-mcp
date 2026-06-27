import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { AuditLog } from "./audit/audit.js";
import { DockerAdapter } from "./adapters/docker.js";
import { ConfirmTokenStore } from "./policy/tokenStore.js";
import { PolicyEngine } from "./policy/policy.js";
import { registerDiagnosticsTools } from "./tools/diagnostics.js";
import { registerDockerTools } from "./tools/docker.js";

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

  // Dependency injection by hand: construct shared deps here, pass them into each register fn.
  const audit = new AuditLog();
  const adapter = new DockerAdapter();
  const policy = new PolicyEngine(new ConfirmTokenStore());

  registerDiagnosticsTools(server, { audit });
  registerDockerTools(server, { adapter, audit });

  // `policy` is consumed by the mutating restart tool in the next prompt.
  void policy;

  const transport = new StdioServerTransport();
  await server.connect(transport);

  console.error("[ops-copilot-mcp] server connected over stdio");
}

main().catch((err) => {
  console.error("[ops-copilot-mcp] fatal:", err);
  process.exit(1);
});
