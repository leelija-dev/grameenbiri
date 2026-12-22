"use client";

import { useState } from "react";

import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Input,
  Label,
} from "@/components";
import { useTranslations } from "next-intl";

import { createItemAction, updateItemAction } from "./actions";

type UomOption = { id: string; code: string };

/** Draft/active recipes offered to a blend item (page filters the list). */
type RecipeOption = { id: string; code: string; version: number; nameEn: string };

type ExistingItem = {
  id: string;
  code: string;
  nameBn: string;
  nameEn: string;
  uomId: string;
  kind: string;
  recipeId: string | null;
  reorderLevel: number | null;
  consumptionPerPic: number | null;
  isActive: boolean;
};

const KINDS = ["raw", "brand", "blend", "finished", "packaging_material"] as const;

/** Create (no `item`) or edit (`item` given) dialog for a stock item. */
export function ItemDialog({
  uoms,
  recipes,
  item,
}: {
  uoms: UomOption[];
  recipes: RecipeOption[];
  item?: ExistingItem;
}) {
  const t = useTranslations("Stock");
  const editing = item !== undefined;
  // kind is settable only at creation, but it has to be reactive: picking
  // "blend" reveals the required recipe select.
  const [kind, setKind] = useState<string>(item?.kind ?? "raw");
  const isBlend = kind === "blend";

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
    <Dialog>
      <DialogTrigger
        render={
          editing ? (
            <Button size="sm" variant="outline">
              {t("saveChanges")}
            </Button>
          ) : (
            <Button>{t("createItem")}</Button>
          )
        }
      />
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? item.code : t("createItemTitle")}</DialogTitle>
        </DialogHeader>
        <form action={editing ? updateItemAction : createItemAction} className="flex flex-col gap-4">
          {editing ? <input type="hidden" name="id" value={item.id} /> : null}

          <div className="grid gap-4 sm:grid-cols-2">
            {editing ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="it-code">{t("fieldCode")}</Label>
                <Input id="it-code" name="code" defaultValue={item.code} disabled autoComplete="off" />
              </div>
            ) : (
              // No field to fill in: createItem mints the next free ITM-###
              // (client request 2026-12-22 - every code column is generated).
              <div className="flex flex-col gap-1.5">
                <span className="flex select-none items-center gap-2 text-sm leading-none font-medium">
                  {t("fieldCode")}
                </span>
                <p className="text-xs text-muted-foreground">{t("codeAuto", { pattern: "ITM-001" })}</p>
              </div>
            )}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="it-kind">{t("fieldKind")}</Label>
              <select
                id="it-kind"
                name="kind"
                value={kind}
                onChange={(e) => setKind(e.target.value)}
                disabled={editing}
                className="h-10 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-60"
              >
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {kindLabel(k)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {isBlend ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="it-recipe">{t("fieldRecipe")}</Label>
              <select
                id="it-recipe"
                name="recipeId"
                // An archived recipe is not an option, so a stale value would
                // leave the select with no selection at all: fall back to the
                // placeholder and let `required` demand a fresh pick.
                defaultValue={
                  item?.recipeId && recipes.some((r) => r.id === item.recipeId) ? item.recipeId : ""
                }
                required
                disabled={recipes.length === 0}
                className="h-10 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-60"
              >
                <option value="">{t("recipePlaceholder")}</option>
                {recipes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.code} v{r.version} — {r.nameEn}
                  </option>
                ))}
              </select>
              {recipes.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t("noRecipes")}</p>
              ) : null}
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="it-name-en">{t("fieldNameEn")}</Label>
              <Input id="it-name-en" name="nameEn" required defaultValue={item?.nameEn} autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="it-name-bn">{t("fieldNameBn")}</Label>
              <Input id="it-name-bn" name="nameBn" required defaultValue={item?.nameBn} autoComplete="off" />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="it-uom">{t("fieldUom")}</Label>
              <select
                id="it-uom"
                name="uomId"
                defaultValue={item?.uomId ?? ""}
                disabled={editing}
                required
                className="h-10 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-60"
              >
                {uoms.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.code}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="it-reorder">{t("fieldReorder")}</Label>
              <Input
                id="it-reorder"
                name="reorderLevel"
                type="text" inputMode="decimal"
                min={0}
                step="any"
                defaultValue={item?.reorderLevel ?? ""}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="it-rate">{t("fieldRate")}</Label>
            <Input
              id="it-rate"
              name="consumptionPerPic"
              type="text" inputMode="decimal"
              min={0}
              step="any"
              defaultValue={item?.consumptionPerPic ?? ""}
            />
          </div>

          {editing ? (
            <label className="flex cursor-pointer items-center gap-2.5 text-sm">
              <input
                type="checkbox"
                name="isActive"
                value="1"
                defaultChecked={item.isActive}
                className="size-4 accent-primary"
              />
              {t("activeLabel")}
            </label>
          ) : null}

          <div className="flex justify-end gap-2 pt-1">
            <DialogClose render={<Button type="button" variant="ghost">{t("cancel")}</Button>} />
            <Button type="submit" disabled={isBlend && recipes.length === 0}>
              {editing ? t("saveChanges") : t("create")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
