import { NextResponse } from "next/server";

import { auth } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { getReceiptImage } from "@/server/stock/purchases";

/**
 * Purchase receipt image (Stock → Raw Material). Bytes live in MariaDB (so
 * `mysqldump` backups capture them); this route serves them after the
 * session + stock.read check. `Cache-Control: private` keeps a shared cache
 * from handing an authenticated user's receipt to anyone else.
 */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const allowed = await hasPermission(session.user.id, "stock.read");
  if (!allowed) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const image = await getReceiptImage(id);
  if (!image) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  return new NextResponse(new Uint8Array(image.bytes), {
    headers: {
      "Content-Type": image.mime,
      "Content-Disposition": 'inline; filename="receipt"',
      "Cache-Control": "private, max-age=300",
    },
  });
}
