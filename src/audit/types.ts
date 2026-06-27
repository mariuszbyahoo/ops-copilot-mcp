/**
 * The audit record. One AuditEntry == one line in the JSONL audit file.
 *
 * This is the incident-safe source of truth: every tool invocation writes one of these at
 * each decision point (read, preview, allow, deny). Keep the shape stable — downstream
 * tooling (and a future Postgres mirror) reads these fields by name.
 */

/** A policy decision recorded for an invocation. */
export type AuditDecision = "preview" | "allowed" | "denied";

export interface AuditEntry {
  /** ISO-8601 UTC timestamp of the decision, e.g. "2026-06-28T09:12:33.512Z". */
  ts: string;
  /** The MCP tool name, e.g. "restart_container". */
  tool: string;
  /** The logical operation, e.g. "list" | "logs" | "restart" | "ping". */
  operation: string;
  /** Human-readable target, e.g. "web-1 (a1b2c3)" — or "-" when not applicable. */
  target: string;
  /** Which way the policy went. */
  decision: AuditDecision;
  /** The confirm token issued (preview phase), else null. */
  tokenIssued: string | null;
  /** Whether a confirm token was consumed by this call. */
  tokenConsumed: boolean;
  /** Result summary on success (e.g. "ok"), else null. */
  result: string | null;
  /** Error message when the call failed/was denied, else null. */
  error: string | null;
}
