import { Badge, Pagination } from "@/components";
import { getTranslations } from "next-intl/server";

import { prisma } from "@/lib/db";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { auth } from "@/lib/auth";

import { CreateWarehouseDialog } from "./create-warehouse-dialog";

export const metadata = { robots: { index: false, follow: false } };

export default async function WarehousesPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; err?: string; page?: string }>;
}) {
  await requirePagePermission("stock.read");

  const t = await getTranslations("Stock");
  const sp = await searchParams;
  const { msg, err } = sp;
  const page = pageNum(sp);
  const session = await auth();
  const canManage = session?.user?.id
    ? await hasPermission(session.user.id, "warehouse.manage")
    : false;

  const [warehouses, warehouseCount] = await Promise.all([
    prisma.warehouse.findMany({
      where: { deletedAt: null },
      orderBy: { code: "asc" },
      skip: skipFor(page),
      take: PAGE_SIZE,
      include: { _count: { select: { balances: true } } },
    }),
    prisma.warehouse.count({ where: { deletedAt: null } }),
  ]);

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("warehousesTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("warehousesSubtitle")}</p>
        </div>
        {canManage ? <CreateWarehouseDialog /> : null}
      </div>

      {msg === "created" ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">
          {t("warehouseCreated")}
        </div>
      ) : null}
      {msg === "updated" ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">
          {t("warehouseUpdated")}
        </div>
      ) : null}
      {err ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {err === "dup" ? t("errWDup") : t("errWCode")}
        </div>
      ) : null}

      {warehouses.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("noWarehouses")}</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {warehouses.map((wh) => (
            <div key={wh.id} className="rounded-2xl border border-border bg-card p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs text-muted-foreground">{wh.code}</span>
                <div className="flex items-center gap-2">
                  <Badge variant="outline">
                    {wh._count.balances} {t("colQuantity")}
                  </Badge>
                  {canManage ? (
                    <CreateWarehouseDialog
                      warehouse={{
                        id: wh.id,
                        code: wh.code,
                        nameBn: wh.nameBn,
                        nameEn: wh.nameEn,
                        address: wh.address,
                      }}
                    />
                  ) : null}
                </div>
              </div>
              <p className="mt-2 font-medium">{wh.nameEn}</p>
              <p className="text-sm text-muted-foreground">{wh.nameBn}</p>
              {wh.address ? (
                <p className="mt-1 break-words text-sm text-muted-foreground">{wh.address}</p>
              ) : null}
            </div>
          ))}
        </div>
      )}

      <Pagination page={page} total={warehouseCount} pageSize={PAGE_SIZE} params={sp} />
    </div>
  );
}
