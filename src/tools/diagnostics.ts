import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AuditLog } from "../audit/audit.js";

export interface DiagnosticsDeps {
  audit: AuditLog;
}

/**
 * Registers trivial diagnostic tools used to verify the transport/loop is alive.
 * `ping` also writes an audit line per call, proving the audit wiring end-to-end.
 */
export function registerDiagnosticsTools(server: McpServer, deps: DiagnosticsDeps): void {
  const { audit } = deps;

  server.registerTool(
    "ping",
    {
      title: "Ping",
      description: "Health check. Returns 'pong'. Read-only, no side effects.",
    },
    async () => {
      await audit.write({
        ts: new Date().toISOString(),
        tool: "ping",
        operation: "ping",
        target: "-",
        decision: "allowed",
        tokenIssued: null,
        tokenConsumed: false,
        result: "pong",
        error: null,
      });

      return {
        content: [{ type: "text", text: "pong" }],
      };
    },
  );
}
