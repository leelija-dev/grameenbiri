import { NextResponse } from "next/server";

/**
 * Liveness probe for UptimeRobot (5-min ping) and Hostinger's own checks.
 * Deliberately dependency-free: it must answer even while the DB is down so
 * monitoring can distinguish "app dead" from "database down" (the latter is
 * surfaced by a separate deep check once P2 lands).
 */
export function GET() {
  return NextResponse.json({ status: "ok", service: "grameenbiri", ts: Date.now() });
}
