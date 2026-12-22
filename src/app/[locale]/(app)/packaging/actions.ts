"use server";

import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";

import { auth } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { localizeHref } from "@/i18n/routing";
import { parseNum } from "@/lib/format";
import {
  createPackagingEntry,
  correctPackagingEntry,
  PackagingError,
} from "@/server/packaging";

/** Where a save lands when the form posts no usable `returnTo`: the entry's
 *  own agent statement (entries are agent-wise now), or the management list
 *  when the posted agent id is unusable. */
function backFallback(formData: FormData): string {
  // cuid-style ids: letters, digits, hyphen, underscore (no dots/slashes).
  const agent = String(formData.get("packagingAgentId") ?? "");
  return /^[A-Za-z0-9_-]+$/.test(agent)
    ? `/packaging-agents/${agent}?tab=entries`
    : "/packaging-agents";
}

/** Where a save lands: whatever the form posts as `returnTo` (the page's
 *  current filters + pager, never `edit`), falling back to `backFallback`.
 *  Same-origin absolute paths only - never scheme-relative or backslash. */
function backTo(formData: FormData, locale: string): string {
  const raw = String(formData.get("returnTo") ?? "");
  const path = raw.startsWith("/") && !raw.startsWith("//") && !raw.includes("\\") ? raw : backFallback(formData);
  return localizeHref(path, locale);
}

/** Append `?`/`&` params to an already-localised (possibly filtered) path. */
function withParams(base: string, params: Record<string, string>): string {
  const qs = new URLSearchParams(params).toString();
  if (!qs) return base;
  return `${base}${base.includes("?") ? "&" : "?"}${qs}`;
}

/** Accepts Latin OR Bengali digits (type=decimal inputs send raw strings). */
function num(v: FormDataEntryValue | null): number {
  return parseNum(String(v ?? "").trim());
}

/**
 * Failure -> `?err=` code. Every code here has a message on the agent
 * statement (this register renders as its `?tab=entries` panel); an
 * unmapped code would render nothing (silent failure), so anything unknown
 * is rethrown rather than guessed at.
 */
function mapCreateError(e: unknown): string {
  if (e instanceof PackagingError) {
    switch (e.code) {
      case "bad_date":
        return "date";
      case "missing":
        return "not_found";
      case "bad_agent":
        return "agent";
      default:
        return "qty";
    }
  }
  throw e;
}

export async function createPackagingAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "packaging.entry");
  const locale = await getLocale();
  const base = backTo(formData, locale);

  try {
    await createPackagingEntry({
      entryDateIso: String(formData.get("entryDate") ?? ""),
      // The agent of the statement the form was opened on (hidden field).
      packagingAgentId: String(formData.get("packagingAgentId") ?? ""),
      // The dialog no longer asks for brand counts or bags - the columns stay
      // on the register (0 on new rows) until the brand split is added. A
      // missing field parses to NaN, so default it rather than reject it.
      bindu: num(formData.get("bindu")) || 0,
      gram: num(formData.get("gram")) || 0,
      filter: num(formData.get("filter")) || 0,
      other: num(formData.get("other")) || 0,
      bag: num(formData.get("bag")) || 0,
      work: num(formData.get("work")),
      payDateIso: String(formData.get("payDate") ?? "") || null,
      payAmount: num(formData.get("payAmount")) || 0,
      remarks: String(formData.get("remarks") ?? "").trim() || null,
      actorId: session.user.id,
    });
  } catch (e) {
    redirect(withParams(base, { err: mapCreateError(e) }));
  }
  redirect(withParams(base, { msg: "created" }));
}

export async function correctPackagingAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  // Corrections are admin-only (PLAN M10): data.correct is seeded admin-only.
  await requirePermission(session.user.id, "data.correct");
  const locale = await getLocale();
  const base = backTo(formData, locale);

  const id = String(formData.get("id") ?? "");
  // A failed correction stays IN edit mode (the id rides on the error
  // redirect); a successful one lands on `returnTo`, which never carries it.
  const editParam: Record<string, string> = id ? { edit: id } : {};
  if (!id) redirect(withParams(base, { err: "qty" }));

  try {
    await correctPackagingEntry(
      id,
      {
        entryDateIso: String(formData.get("entryDate") ?? "") || undefined,
        bindu: num(formData.get("bindu")),
        gram: num(formData.get("gram")),
        filter: num(formData.get("filter")),
        other: num(formData.get("other")),
        bag: num(formData.get("bag")),
        work: num(formData.get("work")),
        payDateIso: String(formData.get("payDate") ?? "") || null,
        payAmount: num(formData.get("payAmount")),
        remarks: String(formData.get("remarks") ?? "").trim() || null,
      },
      session.user.id,
    );
  } catch (e) {
    if (e instanceof PackagingError) {
      redirect(
        withParams(base, {
          err: e.code === "bad_date" ? "date" : e.code === "missing" ? "not_found" : "qty",
          ...editParam,
        }),
      );
    }
    throw e;
  }
  redirect(withParams(base, { msg: "corrected" }));
}
