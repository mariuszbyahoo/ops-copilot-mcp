import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { DockerAdapter, ContainerInfo } from "../adapters/docker.js";
import type { AuditLog } from "../audit/audit.js";

export interface DockerToolsDeps {
  adapter: DockerAdapter;
  audit: AuditLog;
}

/**
 * Registers the Docker tools. This module is a thin wrapper: it shapes text for the LLM and
 * writes audit lines, but holds no business logic. It knows the Adapter and the Audit log;
 * it never imports dockerode.
 *
 * Prompt 4 adds the two READ tools (list_containers, get_container_logs). The mutating
 * restart_container tool lands in a later prompt.
 */
export function registerDockerTools(server: McpServer, deps: DockerToolsDeps): void {
  const { adapter, audit } = deps;

  server.registerTool(
    "list_containers",
    {
      title: "List containers",
      description:
        "READ-ONLY. List Docker containers as a compact text table. By default shows only " +
        "running containers; pass all=true to include stopped ones. No side effects.",
      inputSchema: {
        all: z.boolean().default(false).describe("Include stopped containers (default false)."),
      },
    },
    async ({ all }) => {
      const containers = await adapter.listContainers(all);
      await audit.write({
        ts: new Date().toISOString(),
        tool: "list_containers",
        operation: "list",
        target: "-",
        decision: "allowed",
        tokenIssued: null,
        tokenConsumed: false,
        result: `${containers.length} container(s)`,
        error: null,
      });
      return { content: [{ type: "text", text: renderTable(containers, all) }] };
    },
  );

  server.registerTool(
    "get_container_logs",
    {
      title: "Get container logs",
      description:
        "READ-ONLY. Fetch the last N lines of a container's logs. Resolve the container by " +
        "id-prefix or exact name. No side effects.",
      inputSchema: {
        container: z.string().describe("Container id-prefix or exact name."),
        tail: z
          .number()
          .int()
          .positive()
          .default(100)
          .describe("Number of trailing log lines to return (default 100)."),
      },
    },
    async ({ container, tail }) => {
      const found = await adapter.find(container);

      if (!found) {
        const error = `No container matches "${container}" (by id-prefix or exact name).`;
        await audit.write({
          ts: new Date().toISOString(),
          tool: "get_container_logs",
          operation: "logs",
          target: container,
          decision: "denied",
          tokenIssued: null,
          tokenConsumed: false,
          result: null,
          error,
        });
        return { content: [{ type: "text", text: `Error: ${error}` }], isError: true };
      }

      const logs = await adapter.getLogs(found.id, tail);
      await audit.write({
        ts: new Date().toISOString(),
        tool: "get_container_logs",
        operation: "logs",
        target: auditTarget(found),
        decision: "allowed",
        tokenIssued: null,
        tokenConsumed: false,
        result: `${logs.length} char(s)`,
        error: null,
      });

      const header = `Logs for ${found.name} (${found.id}), last ${tail} line(s):\n`;
      return { content: [{ type: "text", text: header + (logs.length ? logs : "(no output)") }] };
    },
  );
}

/** "name (idshort)" — the canonical audit target string. */
function auditTarget(c: ContainerInfo): string {
  return `${c.name} (${c.id})`;
}

/** Render a compact, fixed-width text table for the LLM. */
function renderTable(containers: ContainerInfo[], all: boolean): string {
  const scope = all ? "all" : "running";
  if (containers.length === 0) {
    return `No ${scope} containers.`;
  }

  const rows = containers.map((c) => [c.id, c.state, c.name, c.image, c.status]);
  const headers = ["ID", "STATE", "NAME", "IMAGE", "STATUS"];
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => r[i]!.length)),
  );

  const fmt = (cells: string[]) =>
    cells.map((cell, i) => cell.padEnd(widths[i]!)).join("  ").trimEnd();

  const lines = [fmt(headers), ...rows.map(fmt)];
  return `${containers.length} ${scope} container(s):\n${lines.join("\n")}`;
}
