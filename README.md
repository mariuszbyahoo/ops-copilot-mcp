# Ops-Copilot MCP Server

A self-hosted [MCP](https://modelcontextprotocol.io) server (TypeScript / Node.js) that gives
an AI agent (Claude Code, Claude Desktop) a **governed** interface to local infrastructure.
MVP scope: **Docker only**.

The point is not "an agent can call Docker" — it's the **control model**:

- The agent **reads infrastructure freely** (list containers, read logs).
- The agent **mutates state only with an explicit human-confirmed token** (restart), via a
  two-phase confirm protocol.
- **Deny-by-default**: any operation not explicitly classified is refused.
- **Append-only JSONL audit log**: every invocation (read, preview, allow, deny) is recorded
  as the incident-safe source of truth.

> Status: early build. Current tools: `ping` (health check). Docker tools land in later steps.

## Running locally

Prerequisites: Node.js LTS (>= 20).

```bash
npm install
npm run build      # tsc -> dist/  (optional for dev)
npm run dev        # tsx src/index.ts — runs the server over stdio
```

The server speaks MCP over **stdio**: stdout is the JSON-RPC protocol channel, and **all logs
go to stderr**. You normally don't run it by hand — an MCP client (Claude Code) launches it.

### Point Claude Code at it

A project-scoped [`.mcp.json`](./.mcp.json) at the repo root registers this server:

```json
{
  "mcpServers": {
    "ops-copilot-mcp": {
      "command": "npx",
      "args": ["tsx", "src/index.ts"]
    }
  }
}
```

Claude Code launches the command from the project directory. To use the compiled build
instead of `tsx`, run `npm run build` first and change the entry to:

```json
{ "command": "node", "args": ["dist/index.js"] }
```

Steps:

1. From this project directory, start Claude Code.
2. Approve the project MCP server when prompted (or run `/mcp` to inspect it).
3. Confirm the `ping` tool is listed and calling it returns `pong`.

If the server **won't connect**, the cause is almost always **stdout pollution** — a stray
`console.log` corrupts the protocol stream. Every log line must go to stderr (`console.error`).
