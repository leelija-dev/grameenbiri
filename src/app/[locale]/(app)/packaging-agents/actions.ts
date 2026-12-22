"use server";

import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";

import { auth } from "@/lib/auth";
import { requirePermission } from "@/lib/permissions";
import { localizeHref } from "@/i18n/routing";
import {
  PackagingAgentError,
  createPackagingAgent,
  setPackagingAgentActive,
  updatePackagingAgent,
} from "@/server/packaging-agents";

/** The pages that host the create/edit dialogs: the management page and its
 *  per-agent statement (client request 2026-12-22 removed the quick-create
 *  dialogs from the two stock menus). Anything else falls back to the
 *  management page - never an arbitrary URL. */
const HOSTS = ["/packaging-agents"];
const BACK = "/packaging-agents";

function backTo(formData: FormData, locale: string): string {
  const raw = String(formData.get("returnTo") ?? "");
  // Compare the PATH only, so `?tab=`/filters ride along - that is what keeps
  // a tabbed view (and the statement's pager) where it was after a save. Any
  // sub-path of a host counts: the statement lives at /packaging-agents/<id>.
  const path = raw.split("?")[0] ?? "";
  const known =
    !raw.includes("\\") &&
    !path.includes("..") &&
    HOSTS.some((h) => path === h || path.startsWith(`${h}/`));
  return localizeHref(known ? raw : BACK, locale);
}

/** Append `?`/`&` params to an already-localised (possibly filtered) path. */
function withParams(base: string, params: Record<string, string>): string {
  const qs = new URLSearchParams(params).toString();
  if (!qs) return base;
  return `${base}${base.includes("?") ? "&" : "?"}${qs}`;
}

/** Failure -> `?err=` code; every page maps the codes it can see. */
function mapError(e: unknown): string {
  if (e instanceof PackagingAgentError) {
    switch (e.code) {
      case "dup":
        return "dup";
      case "missing":
        return "missing";
      default:
        return "bad_input";
    }
  }
  throw e;
}

/** Create from the management page's header dialog (and the statement page's). */
export async function createPackagingAgentAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "agent.manage");
  const locale = await getLocale();
  const base = backTo(formData, locale);

  try {
    await createPackagingAgent({
      // `code` is deliberately NOT read from the form: it is minted as the
      // next free PA-### (client request 2026-12-22 - every code column is
      // generated), so a crafted POST cannot pick one either.
      name: String(formData.get("name") ?? ""),
      phone: String(formData.get("phone") ?? "") || null,
      actorId: session.user.id,
    });
  } catch (e) {
    redirect(withParams(base, { err: mapError(e) }));
  }
  redirect(withParams(base, { msg: "agentCreated" }));
}

/** Edit name/phone from the management page's per-row dialog. The code is
 *  the immutable handle: the dialog posts it read-only and this ignores it. */
export async function updatePackagingAgentAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "agent.manage");
  const locale = await getLocale();
  const base = backTo(formData, locale);

  const id = String(formData.get("id") ?? "");
  if (!id) redirect(withParams(base, { err: "missing" }));

  try {
    await updatePackagingAgent({
      id,
      name: String(formData.get("name") ?? ""),
      phone: String(formData.get("phone") ?? "") || null,
      actorId: session.user.id,
    });
  } catch (e) {
    redirect(withParams(base, { err: mapError(e) }));
  }
  redirect(withParams(base, { msg: "agentUpdated" }));
}

/** Activate / deactivate from the management page's row toggle. Inactive
 *  agents stay on every old receipt and assignment but leave the pickers. */
export async function setPackagingAgentActiveAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "agent.manage");
  const locale = await getLocale();
  const base = backTo(formData, locale);

  const id = String(formData.get("id") ?? "");
  const isActive = String(formData.get("isActive") ?? "") === "1";
  if (!id) redirect(withParams(base, { err: "missing" }));

  try {
    await setPackagingAgentActive(id, isActive, session.user.id);
  } catch (e) {
    redirect(withParams(base, { err: mapError(e) }));
  }
  redirect(withParams(base, { msg: isActive ? "agentActivated" : "agentDeactivated" }));
}
