import { afterEach, describe, expect, it } from "vitest";
import {
  envLimit,
  rateLimit,
  resetRateLimits,
} from "@/server/auth/rate-limit";

afterEach(() => {
  resetRateLimits();
  delete process.env.TEST_LIMIT;
});

describe("rateLimit", () => {
  it("erlaubt Anfragen bis zum Limit", () => {
    for (let i = 0; i < 3; i += 1) {
      const result = rateLimit("k1", { limit: 3, windowMs: 60_000 });
      expect(result.ok).toBe(true);
    }
    const blocked = rateLimit("k1", { limit: 3, windowMs: 60_000 });
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("führt Keys unabhängig", () => {
    expect(rateLimit("a", { limit: 1, windowMs: 60_000 }).ok).toBe(true);
    expect(rateLimit("a", { limit: 1, windowMs: 60_000 }).ok).toBe(false);
    expect(rateLimit("b", { limit: 1, windowMs: 60_000 }).ok).toBe(true);
  });

  it("setzt nach Ablauf des Fensters zurück", () => {
    expect(rateLimit("c", { limit: 1, windowMs: 1 }).ok).toBe(true);
    expect(rateLimit("c", { limit: 1, windowMs: 1 }).ok).toBe(false);
    // Fenster abwarten
    const start = Date.now();
    while (Date.now() - start < 5) {
      /* kurz warten */
    }
    expect(rateLimit("c", { limit: 1, windowMs: 1 }).ok).toBe(true);
  });

  it("resetRateLimits leert den Zustand", () => {
    expect(rateLimit("d", { limit: 1, windowMs: 60_000 }).ok).toBe(true);
    expect(rateLimit("d", { limit: 1, windowMs: 60_000 }).ok).toBe(false);
    resetRateLimits();
    expect(rateLimit("d", { limit: 1, windowMs: 60_000 }).ok).toBe(true);
  });
});

describe("envLimit", () => {
  it("nutzt den Fallback, wenn die Variable fehlt oder ungültig ist", () => {
    delete process.env.TEST_LIMIT;
    expect(envLimit("TEST_LIMIT", 5)).toBe(5);
    process.env.TEST_LIMIT = "abc";
    expect(envLimit("TEST_LIMIT", 5)).toBe(5);
    process.env.TEST_LIMIT = "-3";
    expect(envLimit("TEST_LIMIT", 5)).toBe(5);
  });

  it("liest gültige Werte", () => {
    process.env.TEST_LIMIT = "42";
    expect(envLimit("TEST_LIMIT", 5)).toBe(42);
    process.env.TEST_LIMIT = "7.9";
    expect(envLimit("TEST_LIMIT", 5)).toBe(7);
  });
});
