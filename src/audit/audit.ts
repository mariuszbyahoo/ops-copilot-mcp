import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { AuditEntry } from "./types.js";

/**
 * Append-only JSONL audit log.
 *
 * - One JSON object per line (JSONL, NEVER a JSON array) so a crash mid-write can never
 *   corrupt prior entries — each line is independently valid.
 * - File rolls per UTC day: `${dir}/audit-${yyyyMMddUTC}.jsonl`.
 * - Writes are serialized through a promise-chain mutex: Node is single-threaded but
 *   concurrent `appendFile` calls can interleave, which would mangle lines. The chain
 *   guarantees one append completes before the next begins.
 *
 * Knows nothing about MCP or Docker — it is a cross-cutting sink.
 */
export class AuditLog {
  private readonly dir: string;
  /** Serializes all writes. Each write appends a link; errors are isolated so the chain
   * survives a single failed write. */
  private queue: Promise<void> = Promise.resolve();
  /** Cached dir-ensure so we mkdir at most once per process. */
  private ensured: Promise<void> | null = null;

  constructor(dir?: string) {
    this.dir = dir ?? process.env.AUDIT_DIR ?? "audit";
  }

  /** Append one entry as a single JSONL line. Resolves when the line is on disk. */
  write(entry: AuditEntry): Promise<void> {
    const run = this.queue.then(() => this.append(entry));
    // Keep the chain alive even if this write rejects; caller still sees the rejection.
    this.queue = run.catch(() => {});
    return run;
  }

  private async append(entry: AuditEntry): Promise<void> {
    await this.ensureDir();
    const file = join(this.dir, `audit-${utcDayStamp(new Date(entry.ts))}.jsonl`);
    await appendFile(file, JSON.stringify(entry) + "\n", "utf8");
  }

  private ensureDir(): Promise<void> {
    if (!this.ensured) {
      this.ensured = mkdir(this.dir, { recursive: true }).then(() => undefined);
    }
    return this.ensured;
  }
}

/** Format a Date as yyyyMMdd in UTC. */
function utcDayStamp(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}${m}${day}`;
}
