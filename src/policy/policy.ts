import { ConfirmTokenStore } from "./tokenStore.js";

/**
 * Deny-by-default policy engine.
 *
 * Classifies operations into READ (allowed freely) and MUTATE (require a human-confirmed,
 * single-use token). Anything not explicitly classified is unknown → the caller must refuse.
 * Knows nothing about MCP or Docker; it only reasons about operation names and targets.
 */

const READ_OPS = new Set(["list", "logs"]);
const MUTATE_OPS = new Set(["restart"]);

export class PolicyEngine {
  constructor(private readonly tokens: ConfirmTokenStore = new ConfirmTokenStore()) {}

  /** Is this a classified operation at all? Unknown ops must be refused (deny-by-default). */
  isKnown(op: string): boolean {
    return READ_OPS.has(op) || MUTATE_OPS.has(op);
  }

  /** Does this operation mutate state (and therefore require a confirm token)? */
  isMutating(op: string): boolean {
    return MUTATE_OPS.has(op);
  }

  /**
   * Issue a confirmation token for a mutating operation against a specific target.
   * Throws if asked to confirm a non-mutating operation — only mutations are gated this way.
   */
  issueConfirmation(op: string, target: string): string {
    if (!this.isMutating(op)) {
      throw new Error(`Refusing to issue a confirm token for non-mutating operation "${op}".`);
    }
    return this.tokens.issue(op, target);
  }

  /** Consume a confirm token; true only on an exact, unexpired, unused (op, target) match. */
  consume(token: string, op: string, target: string): boolean {
    return this.tokens.consume(token, op, target);
  }
}
