import { Badge, MobileCard, Pagination } from "@/components";
import { getTranslations } from "next-intl/server";

import { prisma } from "@/lib/db";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { auth } from "@/lib/auth";

import { ItemDialog } from "./item-dialog";
import { RateHistory } from "./rate-history";

export const metadata = { robots: { index: false, follow: false } };

export default async function ItemsPage({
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

  const [items, uoms, itemCount] = await Promise.all([
    prisma.stockItem.findMany({
      where: { deletedAt: null },
      orderBy: { code: "asc" },
      skip: skipFor(page),
      take: PAGE_SIZE,
      include: {
        uom: { select: { id: true, code: true } },
        rates: { orderBy: { effectiveFrom: "desc" }, take: 1 },
      },
    }),
    prisma.uom.findMany({ orderBy: { code: "asc" } }),
    prisma.stockItem.count({ where: { deletedAt: null } }),
  ]);

  const errText =
    err === "dup" ? t("errDup") : err === "rate" ? t("errRate") : err ? t("errCode") : null;
  const msgText = msg === "created" ? t("itemCreated") : msg === "updated" ? t("itemUpdated") : null;

  const kindLabel = (kind: string) =>
    kind === "raw"
      ? t("kindRaw")
      : kind === "brand"
        ? t("kindBrand")
        : kind === "blend"
          ? t("kindBlend")
          : kind === "finished"
            ? t("kindFinished")
            : t("kindPackaging");

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("itemsTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("itemsSubtitle")}</p>
        </div>
        {canManage ? <ItemDialog uoms={uoms} /> : null}
      </div>

      {msgText ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">{msgText}</div>
      ) : null}
      {errText ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {errText}
        </div>
      ) : null}

      <div className="hidden overflow-x-auto rounded-2xl border border-border bg-card md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-3">{t("fieldCode")}</th>
              <th className="px-4 py-3">{t("fieldNameEn")}</th>
              <th className="px-4 py-3">{t("colUom")}</th>
              <th className="px-4 py-3">{t("colKind")}</th>
              <th className="px-4 py-3">{t("fieldRate")}</th>
              <th className="px-4 py-3">{t("rateHistory")}</th>
              <th className="px-4 py-3 text-right">{canManage ? "" : ""}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="border-b border-border/50 last:border-0">
                <td className="px-4 py-2.5 font-mono text-xs">{item.code}</td>
                <td className="px-4 py-2.5">
                  <div className="font-medium">{item.nameEn}</div>
                  <div className="text-xs text-muted-foreground">{item.nameBn}</div>
                </td>
                <td className="px-4 py-2.5 font-mono text-xs">{item.uom.code}</td>
                <td className="px-4 py-2.5">
                  <Badge variant="outline">{kindLabel(item.kind)}</Badge>
                  {!item.isActive ? (
                    <Badge variant="destructive" className="ml-1.5">
                      {t("kindFinished")}
                    </Badge>
                  ) : null}
                </td>
                <td className="px-4 py-2.5">
                  {item.consumptionPerPic !== null ? (
                    <span className="font-mono">{Number(item.consumptionPerPic)}</span>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="px-4 py-2.5">
                  <RateHistory rates={item.rates} />
                </td>
                <td className="px-4 py-2.5 text-right">
                  {canManage ? (
                    <ItemDialog
                      uoms={uoms}
                      item={{
                        id: item.id,
                        code: item.code,
                        nameBn: item.nameBn,
                        nameEn: item.nameEn,
                        uomId: item.uomId,
                        kind: item.kind,
                        reorderLevel: item.reorderLevel === null ? null : Number(item.reorderLevel),
                        consumptionPerPic:
                          item.consumptionPerPic === null ? null : Number(item.consumptionPerPic),
                        isActive: item.isActive,
                      }}
                    />
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {items.length === 0 ? (
        <p className="rounded-2xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
          {t("noBalances")}
        </p>
      ) : (
        <ul className="flex flex-col gap-3 md:hidden">
          {items.map((item) => (
            <MobileCard
              key={item.id}
              title={item.nameEn}
              meta={
                <>
                  <span className="font-mono">{item.code}</span> · {item.nameBn}
                </>
              }
              badge={
                <>
                  <Badge variant="outline">{kindLabel(item.kind)}</Badge>
                  {!item.isActive ? (
                    <Badge variant="destructive">{t("kindFinished")}</Badge>
                  ) : null}
                </>
              }
              fields={[
                { label: t("colUom"), value: <span className="font-mono">{item.uom.code}</span> },
                {
                  label: t("fieldRate"),
                  value:
                    item.consumptionPerPic !== null ? (
                      <span className="font-mono">{Number(item.consumptionPerPic)}</span>
                    ) : (
                      "—"
                    ),
                },
                { label: t("rateHistory"), value: <RateHistory rates={item.rates} />, full: true },
              ]}
              actions={
                canManage ? (
                  <ItemDialog
                    uoms={uoms}
                    item={{
                      id: item.id,
                      code: item.code,
                      nameBn: item.nameBn,
                      nameEn: item.nameEn,
                      uomId: item.uomId,
                      kind: item.kind,
                      reorderLevel: item.reorderLevel === null ? null : Number(item.reorderLevel),
                      consumptionPerPic:
                        item.consumptionPerPic === null ? null : Number(item.consumptionPerPic),
                      isActive: item.isActive,
                    }}
                  />
                ) : undefined
              }
            />
          ))}
        </ul>
      )}

      <Pagination page={page} total={itemCount} pageSize={PAGE_SIZE} params={sp} />
    </div>
  );
}
