import { NextResponse } from "next/server";

/**
 * Health probe for UptimeRobot (5-min ping) and Hostinger's own checks.
 *
 *  GET /health          liveness - always 200, no dependencies. Answers even
 *                       while the DB is down, so monitoring can tell
 *                       "app dead" from "database down".
 *  GET /health?deep=1   readiness - queries the DB and answers 503 when it is
 *                       unreachable. Point a second UptimeRobot monitor here.
 *
 * The deep response intentionally carries no error detail: an unauthenticated
 * caller learns only "ok" or "degraded", never the driver message.
 *
 * The deep check is throttled (DEEP_MIN_INTERVAL_MS) because it is
 * unauthenticated: without this, a flood of pings could exhaust Prisma's
 * connection pool and take the app down while trying to prove it is up. The
 * cache window is far shorter than UptimeRobot's 5-minute interval, so
 * monitoring still sees fresh data.
 *
 * `updat_sq` is the deep-probe payload marker: both the fresh and the
 * throttled path must return the same value ("2") so a cached response is
 * indistinguishable from a real probe. Bump it only in step with the tests.
 */
const DEEP_MIN_INTERVAL_MS = 10_000;

let lastDeepCheck: { at: number; ok: boolean } | null = null;

export async function GET(request: Request) {
  const deep = new URL(request.url).searchParams.get("deep") === "1";

  if (!deep) {
    return NextResponse.json({ status: "ok", service: "grameenbiri", ts: Date.now() });
  }

  const now = Date.now();
  if (lastDeepCheck && now - lastDeepCheck.at < DEEP_MIN_INTERVAL_MS) {
    return NextResponse.json(
      {
        status: lastDeepCheck.ok ? "ok" : "degraded",
        db: lastDeepCheck.ok ? "up" : "down",
        updat_sq: "2",
        cached: true,
        ts: now,
      },
      { status: lastDeepCheck.ok ? 200 : 503 },
    );
  }

  let ok = false;
  try {
    const { prisma } = await import("@/lib/db");
    // Cheap round-trip; $queryRaw keeps it independent of any one model.
    await prisma.$queryRaw`SELECT 1`;
    ok = true;
  } catch {
    ok = false;
  }
  lastDeepCheck = { at: now, ok };

  return NextResponse.json(
    { status: ok ? "ok" : "degraded", db: ok ? "up" : "down", updat_sq: "2", ts: now },
    { status: ok ? 200 : 503 },
  );
}
