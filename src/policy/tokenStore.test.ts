import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmTokenStore, DEFAULT_TTL_MS } from "./tokenStore.js";

describe("ConfirmTokenStore", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("happy path: a freshly issued token consumes once for the matching (op, target)", () => {
    const store = new ConfirmTokenStore();
    const token = store.issue("restart", "web-1");

    expect(token).toMatch(/^[0-9a-f]{32}$/); // 16 random bytes -> 32 hex chars
    expect(store.consume(token, "restart", "web-1")).toBe(true);
  });

  it("expired: a token past its TTL is refused (fake timers)", () => {
    vi.useFakeTimers();
    const store = new ConfirmTokenStore();
    const token = store.issue("restart", "web-1");

    vi.advanceTimersByTime(DEFAULT_TTL_MS + 1);

    expect(store.consume(token, "restart", "web-1")).toBe(false);
  });

  it("not-yet-expired: a token just inside its TTL still consumes", () => {
    vi.useFakeTimers();
    const store = new ConfirmTokenStore();
    const token = store.issue("restart", "web-1");

    vi.advanceTimersByTime(DEFAULT_TTL_MS - 1);

    expect(store.consume(token, "restart", "web-1")).toBe(true);
  });

  it("reused: a token is single-use — the second consume fails", () => {
    const store = new ConfirmTokenStore();
    const token = store.issue("restart", "web-1");

    expect(store.consume(token, "restart", "web-1")).toBe(true);
    expect(store.consume(token, "restart", "web-1")).toBe(false);
  });

  it("wrong-target: a token for A cannot restart B, and does not burn the token", () => {
    const store = new ConfirmTokenStore();
    const token = store.issue("restart", "web-1");

    // Wrong target is refused...
    expect(store.consume(token, "restart", "web-2")).toBe(false);
    // ...and the legitimate target still works afterwards (the token wasn't burned).
    expect(store.consume(token, "restart", "web-1")).toBe(true);
  });

  it("wrong-op: a token bound to one op cannot be used for another", () => {
    const store = new ConfirmTokenStore();
    const token = store.issue("restart", "web-1");

    expect(store.consume(token, "stop", "web-1")).toBe(false);
  });

  it("unknown token: a never-issued token is refused", () => {
    const store = new ConfirmTokenStore();
    expect(store.consume("deadbeef", "restart", "web-1")).toBe(false);
  });
});
