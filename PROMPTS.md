# Claude Code Prompt Series — Ops-Copilot MCP Server (TypeScript / Node.js)

Run these in order. Each is self-contained and ends in something you can verify before
moving on. Paste one prompt, let Claude Code work, run the **Check** yourself, then go to
the next. Keep `PLAN.md` in the repo root — the prompts assume Claude Code can read it.

> Start the session with: *"Read PLAN.md first and follow its architecture, tech
> decisions, and constraints for every step. We are using the v1
> `@modelcontextprotocol/sdk`, NOT v2."* Then feed the prompts below.

---

## Prompt 0 — Scaffold + transport skeleton

```
Read PLAN.md. Create a TypeScript/Node MCP server project "ops-copilot-mcp" that runs over
stdio using the v1 @modelcontextprotocol/sdk (McpServer + StdioServerTransport).

Requirements:
- package.json: "type": "module"; scripts: dev (tsx src/index.ts), build (tsc),
  start (node dist/index.js), test (vitest). Deps: @modelcontextprotocol/sdk (v1), zod,
  dockerode. Dev deps: typescript, tsx, vitest, @types/node, @types/dockerode.
- tsconfig.json: NodeNext module + moduleResolution, target ES2022, strict, outDir dist,
  rootDir src.
- src/index.ts: construct McpServer, connect a StdioServerTransport. Configure ALL logging
  to stderr (console.error or a stderr logger) — stdout is the protocol channel; a
  console.log to stdout breaks it.
- One trivial tool `ping` (returns "pong") registered via server.registerTool in
  src/tools/diagnostics.ts, exporting registerDiagnosticsTools(server). Call it from index.
- .gitignore: node_modules, dist, audit.

Run `npm install` and `npm run build`; fix any version/ESM issues. Do not add Docker yet.
```

**Check:** `npm run build` clean; `npm run dev` starts without crashing (Ctrl-C to stop).

---

## Prompt 1 — Wire into Claude Code, verify the loop

```
Add a `.mcp.json` at the repo root registering this server for Claude Code: command "npx"
with args ["tsx", "src/index.ts"] (or node dist/index.js after build), cwd this project.
Add a README "Running locally" section: how to start it and point Claude Code at it.
Confirm the `ping` tool is reachable.
```

**Check:** restart Claude Code, confirm `ping` shows up and returns `pong`. If it won't
connect, the cause is almost always stdout pollution — verify every log goes to stderr.

---

## Prompt 2 — Audit log (build this before any real operation)

```
Read PLAN.md "Audit entry shape". Implement src/audit/types.ts (an AuditEntry type with
exactly: ts, tool, operation, target, decision, tokenIssued, tokenConsumed, result, error)
and src/audit/audit.ts — an AuditLog class:
- reads AUDIT_DIR from env (default "audit"), ensures the dir, writes
  audit-${yyyyMMddUTC}.jsonl.
- write(entry): appends ONE JSON object per line. Serialize writes through a promise-chain
  mutex so concurrent calls never interleave. JSONL, never a JSON array.
Construct one AuditLog in index.ts and have `ping` write an audit line per call to prove
the wiring.
```

**Check:** call `ping` twice → `audit/audit-<today>.jsonl` has two valid one-line JSON
objects.

---

## Prompt 3 — Docker adapter (read-only first)

```
Read PLAN.md "Architecture". Create src/adapters/docker.ts using dockerode. This is the
ONLY module that imports dockerode and must not import any MCP/SDK type. Implement a
DockerAdapter class:
- a ContainerInfo type { id (short), name, image, state, status }
- listContainers(all: boolean): Promise<ContainerInfo[]>
- find(idOrName: string): Promise<ContainerInfo | null>  (match by id prefix or exact name)
- getLogs(id: string, tail: number): Promise<string>
- (restart added later)
Use dockerode's default constructor (auto-detect socket/named pipe). For logs, handle the
multiplexed non-TTY framing correctly (demux or strip 8-byte headers) and keep that read
isolated so it can be adjusted without touching anything else.
```

**Check:** add a throwaway temp tool (or a tiny script) that lists containers from your
real Docker; confirm names/states look right. If logs show binary prefixes, fix the demux
here only.

---

## Prompt 4 — Read tools

```
Implement src/tools/docker.ts exporting registerDockerTools(server, { adapter, audit }),
with two READ tools using zod input schemas:
- list_containers { all?: boolean=false }: returns a compact text table.
- get_container_logs { container: string, tail?: number=100 }: resolve via adapter.find;
  if not found return a clear error AND audit decision="denied"; else return logs and audit
  decision="allowed".
Descriptions state these are read-only. Every call writes an audit line. Remove the
throwaway tool from Prompt 3. Wire registerDockerTools into index.ts.
```

**Check:** via Claude Code, `list_containers` and `get_container_logs` return real data;
each call appears in the audit file with the right decision.

---

## Prompt 5 — Policy engine + confirm-token store

```
Read PLAN.md "confirm-token protocol". Implement src/policy/tokenStore.ts and
src/policy/policy.ts. Neither imports MCP/SDK or dockerode types.

ConfirmTokenStore:
- in-memory Map; 120s TTL; single-use.
- issue(op, target): token from crypto.randomBytes(16).toString("hex"), stored with
  (op, target, expiresAt).
- consume(token, op, target): returns true only if the token exists, is not expired, not
  already used, and (op, target) match EXACTLY. Consuming deletes it.

PolicyEngine (deny-by-default):
- READ_OPS = new Set(["list","logs"]); MUTATE_OPS = new Set(["restart"]).
- isKnown(op), isMutating(op), issueConfirmation(op, target), consume(token, op, target).

Add Vitest tests for the token store: happy path, expired (fake timers), reused,
wrong-target. Construct both in index.ts.
```

**Check:** `npm test` passes; token tests cover expired / reused / wrong-target.

---

## Prompt 6 — Mutating tool (two-phase restart)

```
Read PLAN.md "confirm-token protocol". Add a restart_container tool to src/tools/docker.ts
{ container: string, confirmToken?: string }, using adapter, policy, audit. Mark the
description MUTATING and explain the two-phase flow.

Logic:
1. Resolve via adapter.find. Not found -> error, audit denied. Use "name (idshort)" as the
   audit target.
2. confirmToken absent -> policy.issueConfirmation("restart", id); audit decision="preview",
   tokenIssued=token; return a preview message instructing the caller to re-call with
   confirmToken within 120s. No side effect.
3. confirmToken present -> policy.consume(token, "restart", id). Fail -> error, audit
   denied, tokenConsumed=false, no side effect. Success -> adapter.restart(id); audit
   decision="allowed", tokenConsumed=true, result="ok".

Add restart(id) to the adapter now.
```

**Check (all four):**
1. `restart_container web` (no token) → preview + token; container NOT restarted.
2. re-call with that token → container restarts; audit shows preview then allowed.
3. re-call same token again → refused (single-use).
4. wait >120s, use a token → refused (expired). Every path audited correctly.

---

## Prompt 7 — Harden + document

```
Read PLAN.md "Definition of done".
- Clean, LLM-friendly tool outputs (short tables, explicit errors).
- Verify nothing writes to stdout; all logs stderr.
- Finish README: what the server is, the control model (read freely / mutate only with
  confirm token / deny-by-default / append-only audit), how to run (dev + build),
  Claude Code wiring, security note (stdio inherits local user trust), and a "Roadmap"
  listing the post-MVP items from PLAN as explicitly NOT yet built.
- Tighten tsconfig strictness; ensure `npm run build` and `npm test` are green.
```

**Check:** every Definition-of-Done box ticks. This is the publishable cut.

---

## Prompt 8 (LATER — not part of MVP) — Streamable HTTP, config-switched

```
Read PLAN "post-MVP". Add a TRANSPORT env (stdio|http). On stdio keep current behavior. On
http, serve via StreamableHTTPServerTransport behind a minimal Node/Express handler at
/mcp. Transport choice must be the ONLY thing that changes — tools, policy, adapter, audit
untouched. Document both run modes.
```

---

## Working rhythm

- One prompt → verify its Check → commit → next. Don't batch; the Checks are the point.
- If Claude Code drifts from PLAN (SDK v2, dockerode types leaking into policy, logs to
  stdout, missing `.js` in imports), point it back at the specific PLAN section instead of
  re-explaining.
- Commit after each green Check so you always have a working fallback.
- Record a 60–90s screencap at Prompt 6 (the confirm-token flow in action) — that clip is
  the portfolio money shot and the README demo.

## Why this build pulls double duty

Shipping this in TypeScript/Node with Vitest tests produces, as byproducts, the exact
credentials that gate you out of mid-level listings: **Node.js**, **TypeScript**, **Vitest**,
plus a non-trivial codebase you own and extend. Put it on Contra and link it in the OttoBet
intro.
