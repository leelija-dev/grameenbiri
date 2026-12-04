import { NextResponse } from "next/server";

import { auth } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { getDownloadableJob, JobError } from "@/server/jobs";

/**
 * Report file download (PLAN M9): report.export gated, bytes streamed from
 * the DB (the hosting filesystem is wiped on redeploy). 7-day expiry is
 * checked in getDownloadableJob.
 */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ locale: string; id: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const allowed = await hasPermission(session.user.id, "report.export");
  if (!allowed) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { id } = await ctx.params;
  try {
    const file = await getDownloadableJob(id);
    return new NextResponse(new Uint8Array(file.bytes), {
      headers: {
        "Content-Type": file.mime,
        "Content-Disposition": `attachment; filename="${file.fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof JobError) {
      return NextResponse.json({ error: e.code }, { status: e.code === "expired" ? 410 : 404 });
    }
    throw e;
  }
}
