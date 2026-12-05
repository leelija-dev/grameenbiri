import { afterEach, describe, expect, it } from "vitest";

import { clientIdentity, isTrustedProxy } from "./client-identity";

/**
 * Regression tests for the rate-limit key (PLAN §8 "trusted-proxy aware").
 *
 * The old `clientIp()` had two bugs that these pin down:
 *   1. no X-Forwarded-For -> the literal "unknown", so every direct client
 *      (local dev, LAN testers) shared ONE bucket and 10 failures from
 *      anybody blocked everybody;
 *   2. X-Forwarded-For trusted unconditionally -> an attacker rotating the
 *      header got a fresh bucket per attempt and the limit never fired.
 */

const H = (init: Record<string, string>) => new Headers(init);

afterEach(() => {
  delete process.env.TRUSTED_PROXY;
});

describe("clientIdentity - direct connection (default, TRUSTED_PROXY unset)", () => {
  it("keys on the account, never on a shared 'unknown' bucket", () => {
    const id = clientIdentity(H({}), "Admin@Example.com");
    expect(id.rateKey).toBe("account:admin@example.com");
    expect(id.ip).toBe("direct");
    expect(id.rateKey).not.toBe("unknown");
  });

  it("gives two different accounts two different buckets", () => {
    const a = clientIdentity(H({}), "a@x.com");
    const b = clientIdentity(H({}), "b@x.com");
    expect(a.rateKey).not.toBe(b.rateKey);
  });

  it("IGNORES a spoofed X-Forwarded-For (the old bypass)", () => {
    const one = clientIdentity(H({ "x-forwarded-for": "1.2.3.4" }), "a@x.com");
    const two = clientIdentity(H({ "x-forwarded-for": "5.6.7.8" }), "a@x.com");
    // Same account -> same bucket, whatever the header claims.
    expect(one.rateKey).toBe(two.rateKey);
    expect(one.rateKey).toBe("account:a@x.com");
    expect(one.ip).toBe("direct");
  });

  it("ignores X-Real-IP too when the proxy is not trusted", () => {
    const id = clientIdentity(H({ "x-real-ip": "9.9.9.9" }), "a@x.com");
    expect(id.rateKey).toBe("account:a@x.com");
    expect(id.ip).toBe("direct");
  });

  it("trims and lowercases so the key space stays small", () => {
    expect(clientIdentity(H({}), "  A@X.com  ").rateKey).toBe("account:a@x.com");
  });

  it("still produces a key when the identifier is empty", () => {
    expect(clientIdentity(H({}), "").rateKey).toBe("account:unknown");
  });
});

describe("clientIdentity - behind a trusted proxy (TRUSTED_PROXY=1)", () => {
  it("is not trusted unless explicitly enabled", () => {
    expect(isTrustedProxy()).toBe(false);
    process.env.TRUSTED_PROXY = "1";
    expect(isTrustedProxy()).toBe(true);
  });

  it("uses the left-most X-Forwarded-For hop as the client", () => {
    process.env.TRUSTED_PROXY = "1";
    const id = clientIdentity(H({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }), "a@x.com");
    expect(id.rateKey).toBe("203.0.113.7");
    expect(id.ip).toBe("203.0.113.7");
  });

  it("falls back to X-Real-IP when X-Forwarded-For is absent", () => {
    process.env.TRUSTED_PROXY = "1";
    const id = clientIdentity(H({ "x-real-ip": "198.51.100.4" }), "a@x.com");
    expect(id.rateKey).toBe("198.51.100.4");
  });

  it("does not invent an address when the trusted proxy sends none", () => {
    process.env.TRUSTED_PROXY = "1";
    const id = clientIdentity(H({}), "a@x.com");
    // Falls back to account keying rather than claiming a fake IP.
    expect(id.rateKey).toBe("account:a@x.com");
    expect(id.ip).toBe("direct");
  });

  it("treats a blank X-Forwarded-For as absent", () => {
    process.env.TRUSTED_PROXY = "1";
    const id = clientIdentity(H({ "x-forwarded-for": "   " }), "a@x.com");
    expect(id.rateKey).toBe("account:a@x.com");
  });
});
