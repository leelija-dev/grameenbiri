/**
 * Client identity for login rate limiting (PLAN §8 "rate limits ... trusted-
 * proxy aware").
 *
 * Why this exists: `clientIp()` used to return the literal string `"unknown"`
 * whenever there was no `X-Forwarded-For` header - which is every direct
 * connection. Local dev, LAN testers and anyone hitting the server without a
 * proxy all collapsed into ONE shared bucket, so 10 failed logins in a minute
 * from anybody blocked everybody. The old code also trusted `X-Forwarded-For`
 * unconditionally, which is worse: an attacker rotating that header gets a
 * fresh bucket on every attempt and the limit never fires.
 *
 * Two modes:
 *
 *  - TRUSTED_PROXY=1  (Hostinger: only their reverse proxy can reach the app,
 *                     so the left-most X-Forwarded-For hop really is the
 *                     client) -> key on that address.
 *  - otherwise        (local dev, LAN testers, or proxy not configured) Next
 *                     16 exposes no socket address, and X-Forwarded-For would
 *                     be attacker-controlled -> key on the ACCOUNT BEING
 *                     TARGETED instead. No shared global bucket, and brute
 *                     force on a single account is still capped (on top of
 *                     the per-account lockout in auth.ts).
 *
 * The default is the safe one: forgetting TRUSTED_PROXY costs granularity,
 * never security.
 */

export type ClientIdentity = {
  /** Recorded on sessions/general audit rows ("direct" when not proxying). */
  ip: string;
  /** What the failed-login limiter counts under (audit_logs.ip). */
  rateKey: string;
};

/** True when X-Forwarded-For may be believed. */
export function isTrustedProxy(): boolean {
  return process.env.TRUSTED_PROXY === "1";
}

/**
 * @param headers    request headers
 * @param identifier the login identifier being attempted (email or phone);
 *                   only used for the untrusted key, and only its lowercase
 *                   form is stored, so the key space stays small.
 */
export function clientIdentity(headers: Headers, identifier: string): ClientIdentity {
  if (isTrustedProxy()) {
    const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    const real = headers.get("x-real-ip")?.trim();
    const addr = forwarded || real;
    if (addr) return { ip: addr, rateKey: addr };
    // Trusted proxy but it sent no address - fall through rather than
    // pretend we know who this is.
  }

  const account = identifier.trim().toLowerCase();
  return { ip: "direct", rateKey: account ? `account:${account}` : "account:unknown" };
}
