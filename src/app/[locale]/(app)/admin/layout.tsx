import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";

import { auth } from "@/lib/auth";
import { getEffectivePermissions } from "@/lib/permissions";

const ADMIN_PERMISSIONS = ["user.manage", "audit.read", "settings.manage"] as const;

/**
 * Admin section gate (PLAN M10): at least ONE admin permission, checked
 * server-side (layer 3 of §6.2). Per-page guards layer on top for writes.
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const perms = await getEffectivePermissions(session.user.id);
  const allowed = ADMIN_PERMISSIONS.some((code) => perms.has(code));
  if (!allowed) {
    // Not an admin page for this user - bounce to the dashboard (404-style
    // silence rather than advertising the route exists).
    redirect("/dashboard");
  }

  await getTranslations("Admin"); // ensures namespace exists for children
  return <div className="flex flex-1 flex-col">{children}</div>;
}
