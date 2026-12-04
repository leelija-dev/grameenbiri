import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

import { cleanupExpiredJobs, processPendingJobs } from "@/server/jobs";

/**
 * Cron drain (PLAN §3/§9): Hostinger cron hits this every few minutes with
 * ?token=<CRON_SECRET>. Drains pending report jobs (inline attempts in the
 * app may have missed) and drops expired payloads.
 *
 * No auth session here - the shared secret IS the gate. Keep it long and
 * rotate by changing CRON_SECRET in hPanel env vars.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token") ?? "";
  const expected = process.env.CRON_SECRET ?? "";

  if (!expected || token.length !== expected.length) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  if (!timingSafeEqual(a, b)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const [processed, expired] = await Promise.all([processPendingJobs(10), cleanupExpiredJobs()]);
  return NextResponse.json({
    ok: true,
    processed,
    expiredRemoved: expired,
    ts: Date.now(),
  });
}
