import { randomBytes } from "node:crypto";

/**
 * Single-use, short-TTL confirmation tokens for mutating operations.
 *
 * In-memory only (a Map). A token is bound to an exact (op, target) pair so a token issued to
 * restart container A can never be replayed to restart container B. Knows nothing about MCP
 * or Docker.
 */

interface TokenEntry {
  op: string;
  target: string;
  /** Epoch ms after which the token is expired. */
  expiresAt: number;
}

/** Default token lifetime: 120 seconds (per PLAN). */
export const DEFAULT_TTL_MS = 120_000;

export class ConfirmTokenStore {
  private readonly tokens = new Map<string, TokenEntry>();

  constructor(private readonly ttlMs: number = DEFAULT_TTL_MS) {}

  /** Issue a fresh single-use token bound to (op, target). Returns the token string. */
  issue(op: string, target: string): string {
    const token = randomBytes(16).toString("hex");
    this.tokens.set(token, { op, target, expiresAt: Date.now() + this.ttlMs });
    return token;
  }

  /**
   * Consume a token. Returns true ONLY if the token exists, is not expired, not already used,
   * and matches (op, target) EXACTLY. A successful consume deletes the token (single-use).
   *
   * Expired tokens are evicted on contact. A wrong (op, target) does NOT burn the token — the
   * legitimate confirmation can still succeed.
   */
  consume(token: string, op: string, target: string): boolean {
    const entry = this.tokens.get(token);
    if (!entry) return false;

    if (Date.now() > entry.expiresAt) {
      this.tokens.delete(token);
      return false;
    }

    if (entry.op !== op || entry.target !== target) {
      return false;
    }

    this.tokens.delete(token);
    return true;
  }
}
