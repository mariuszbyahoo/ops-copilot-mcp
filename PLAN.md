# Ops-Copilot MCP Server (TypeScript / Node.js) — Implementation Reference

Master reference for building the project with Claude Code. Keep this open in the repo
root; each prompt in `PROMPTS.md` maps to a phase below.

---

## What this is

A self-hosted MCP server (TypeScript / Node.js) that gives an AI agent (Claude Code,
Claude Desktop) a controlled interface to local infrastructure. MVP scope: **Docker only**.

The differentiator is not "agent can call Docker" — it's the **control model**:

- The agent **reads infrastructure freely** (list containers, read logs).
- The agent **mutates state only with an explicit human-confirmed token** (restart),
  via a two-phase confirm protocol.
- **Deny-by-default**: any operation not explicitly classified is refused.
- **Append-only JSONL audit log**: every invocation is recorded — read, preview,
  allow, deny — as the incident-safe source of truth.

This is the portfolio story: not raw capability, but *governed* capability.

---

## Tech decisions (locked)

| Decision            | Choice                                                      |
|---------------------|-------------------------------------------------------------|
| Language / runtime  | TypeScript on Node.js (LTS)                                 |
| MCP SDK             | `@modelcontextprotocol/sdk` — **v1** (stable). NOT `@modelcontextprotocol/server` (v2, in flux) |
| Schema validation   | `zod`                                                       |
| Docker access       | `dockerode` (+ `@types/dockerode`)                          |
| Dev runner          | `tsx`                                                        |
| Build               | `tsc` (ESM output, `"type": "module"`)                      |
| Tests               | `vitest`                                                    |
| Transport (now)     | stdio (`StdioServerTransport`)                              |
| Transport (later)   | Streamable HTTP (`StreamableHTTPServerTransport`), config-switched |
| First adapter       | Docker (list / logs / restart)                             |
| Audit primary store | JSONL append-only file (per UTC day)                       |

> **stdio rule:** stdout is the JSON-RPC protocol channel. ALL logging goes to stderr
> (`console.error`, or a logger configured to stderr). A stray `console.log` writes to
> stdout and corrupts the stream — the server then "won't connect." This is the #1 footgun.

> **SDK import paths (v1):** subpath imports with the `.js` extension even in TS, e.g.
> `import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"` and
> `import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"`.
> Requires ESM (`"type": "module"`, `"module": "NodeNext"` in tsconfig).

---

## Architecture (layers, top → bottom)

```
MCP Tools           src/tools/docker.ts (+ diagnostics.ts)
  thin registerTool wrappers; no business logic; receive deps; shape text for the LLM
        │
Policy              src/policy/policy.ts + src/policy/tokenStore.ts
  deny-by-default classification; issues + consumes confirm tokens for mutations
        │
Adapter             src/adapters/docker.ts
  the only module that talks to Docker (dockerode); returns plain types, no MCP/SDK types
        │
Audit               src/audit/audit.ts + src/audit/types.ts
  append-only JSONL; called by tools at every decision point (cross-cutting)
```

Dependency rule: **tools** know Policy, Adapter, Audit. **Adapter** knows only dockerode.
**Policy/Audit** know nothing about MCP or Docker. Keep SDK/`McpServer` types out of every
module except `src/index.ts` and `src/tools/*`. That is what makes the HTTP swap trivial
and the core unit-testable with no transport.

**DI is by hand:** construct adapter, policy, token store, audit in `src/index.ts`; pass
them into each `registerXxxTools(server, deps)`. No decorators, no container.

---

## The confirm-token protocol (core mechanic)

For any mutating tool (`restart_container`):

1. **Phase 1 — preview.** Agent calls the tool *without* a `confirmToken`.
   - Resolve target (find container by id-prefix or exact name). Missing → error, audit `denied`.
   - Policy issues a single-use token bound to `(operation, target)` with a short TTL
     (120s). Audit `preview`.
   - Tool returns a human-readable preview + the token: *"About to restart `<name>`
     (`<id>`). This causes downtime. Re-call with confirmToken=`<token>` within 120s."*
2. **Phase 2 — execute.** Agent calls again *with* the `confirmToken`.
   - Policy consumes the token: must exist, not expired, not already used, and match
     `(operation, target)` exactly. Mismatch → error, audit `denied`.
   - On success → adapter restarts. Audit `allowed` + result.

Token store: in-memory `Map`, single-use (delete on consume), token from
`crypto.randomBytes(16).toString("hex")`, exact `(op, target)` match so a token issued for
container A can never restart container B.

---

## Audit entry shape (JSONL, one object per line)

```json
{
  "ts": "2026-06-28T09:12:33.512Z",
  "tool": "restart_container",
  "operation": "restart",
  "target": "web-1 (a1b2c3)",
  "decision": "preview",
  "tokenIssued": "9f3a...",
  "tokenConsumed": false,
  "result": null,
  "error": null
}
```

`decision` ∈ `preview | allowed | denied`. File path:
`${AUDIT_DIR}/audit-${yyyyMMddUTC}.jsonl`, dir from env `AUDIT_DIR` (default `./audit`).
JSONL (not a JSON array) so a crash mid-write never corrupts prior entries — each line is
independently valid. This is deliberately the *primary* record, not a DB mirror.

**Write safety:** Node is single-threaded but concurrent tool calls can interleave
`appendFile`. Serialize writes through a simple promise-chain mutex in the AuditLog so
lines never interleave.

---

## MVP tool surface

| Tool                 | Type   | Input (zod)                                           | Notes |
|----------------------|--------|-------------------------------------------------------|-------|
| `list_containers`    | read   | `{ all?: boolean = false }`                           | running, or all incl. stopped |
| `get_container_logs` | read   | `{ container: string, tail?: number = 100 }`          | by id or name |
| `restart_container`  | mutate | `{ container: string, confirmToken?: string }`        | two-phase |

Tool descriptions matter — the LLM routes on them. Mark mutating tools explicitly:
*"MUTATING: call once without confirmToken to preview, then again with the token."*
Return shape is always `{ content: [{ type: "text", text }] }`.

---

## Known footguns / version notes

- **stdout discipline** (above) — #1 cause of "server won't connect." Never `console.log`.
- **ESM + `.js` import specifiers** — v1 SDK needs `"type": "module"` and NodeNext
  resolution; importing without the `.js` suffix fails at runtime.
- **Pin the SDK to v1** — do not install `@modelcontextprotocol/server` (v2). If
  `registerTool`'s signature looks different from this doc, you're on the wrong major.
- **dockerode log framing** — non-TTY container logs are multiplexed with 8-byte frame
  headers. Use dockerode's demux (`modem.demuxStream`) or strip headers; if logs come back
  with binary junk prefixes, that's this. Keep it isolated in the adapter.
- **Docker socket** — Linux `/var/run/docker.sock`, Windows named pipe. dockerode's default
  constructor auto-detects; if the server itself runs in a container, mount the socket.

---

## Definition of done (MVP, publishable)

- [ ] `npm run build` (tsc) clean; `npm run dev` (tsx) starts the server.
- [ ] Server runs over stdio; logs on stderr only.
- [ ] Wired into Claude Code via `.mcp.json`; tools discoverable.
- [ ] `list_containers` and `get_container_logs` return real data.
- [ ] `restart_container` without token → preview + token, no side effect.
- [ ] `restart_container` with valid token → restart happens.
- [ ] Expired / wrong / reused token → refused, no side effect.
- [ ] Every call writes a correct JSONL audit line.
- [ ] `vitest` green, covering the token store (happy / expired / reused / wrong-target).
- [ ] README explains the control model + how to run + the stdio→HTTP path.

## Post-MVP (do NOT build now — backlog only)

- Streamable HTTP transport, config-switched (`TRANSPORT=stdio|http`).
- GitHub adapter (PRs, workflow runs), Traefik adapter (routers, health).
- Postgres as a *queryable mirror* of the JSONL audit (NOT the primary store).
- Scoped policy per operation/target patterns; richer preview diffs.
