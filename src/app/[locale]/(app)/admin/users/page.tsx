import { Badge, MobileCard, Pagination, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { requirePagePermission } from "@/lib/permissions";
import { getTranslations } from "next-intl/server";

import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";

import { CreateUserDialog } from "./create-user-dialog";
import { UserRowActions } from "./user-row-actions";

export const metadata = { robots: { index: false, follow: false } };

const MESSAGE_KEYS = {
  created: "userCreated",
  updated: "userUpdated",
  password: "passwordReset",
} as const;

const ERROR_KEYS = {
  name: "errorNameRequired",
  contact: "errorContactRequired",
  password: "errorPasswordShort",
  roles: "errorRolesRequired",
  duplicate: "errorDuplicate",
  missing: "errorNameRequired",
  self: "errorNameRequired",
} as const;

export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; err?: string; page?: string }>;
}) {
  await requirePagePermission("user.manage");

  const t = await getTranslations("Admin");
  const sp = await searchParams;
  const { msg, err } = sp;
  const page = pageNum(sp);
  const session = await auth();

  const [users, roles, userCount] = await Promise.all([
    prisma.user.findMany({
      orderBy: { createdAt: "asc" },
      skip: skipFor(page),
      take: PAGE_SIZE,
      include: {
        roles: { include: { role: true } },
        permissionOverrides: { include: { permission: true } },
      },
    }),
    prisma.role.findMany({ orderBy: { code: "asc" } }),
    prisma.user.count(),
  ]);

  const message =
    msg && msg in MESSAGE_KEYS ? t(MESSAGE_KEYS[msg as keyof typeof MESSAGE_KEYS]) : null;
  const error = err && err in ERROR_KEYS ? t(ERROR_KEYS[err as keyof typeof ERROR_KEYS]) : null;

  /** Shared by the table row and the mobile card so the two cannot drift. */
  const renderActions = (user: (typeof users)[number], isSelf: boolean) => (
    <UserRowActions
      user={{
        id: user.id,
        name: user.name,
        isActive: user.isActive,
        roleIds: user.roles.map((r) => r.roleId),
        hasRegisterRead: user.permissionOverrides.some(
          (o) => o.permission.code === "register.read" && o.granted,
        ),
        hasReportExport: user.permissionOverrides.some(
          (o) => o.permission.code === "report.export" && o.granted,
        ),
      }}
      roles={roles.map((r) => ({ id: r.id, nameEn: r.nameEn }))}
      isSelf={isSelf}
      labels={{
        manageRoles: t("manageRoles"),
        permissionToggles: t("permissionToggles"),
        toggleRegisterRead: t("toggleRegisterRead"),
        toggleReportExport: t("toggleReportExport"),
        toggleHint: t("toggleHint"),
        deactivate: t("deactivate"),
        activate: t("activate"),
        resetPassword: t("resetPassword"),
        resetPasswordTitle: t("resetPasswordTitle"),
        newPassword: t("newPassword"),
        cancel: t("cancel"),
        save: t("saveChanges"),
        errorPasswordShort: t("errorPasswordShort"),
        errorRolesRequired: t("errorRolesRequired"),
      }}
    />
  );

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("usersTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("usersSubtitle")}</p>
        </div>
        <CreateUserDialog roles={roles} />
      </div>

      {message ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm text-foreground">
          {message}
        </div>
      ) : null}
      {error ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      <div className="hidden overflow-x-auto rounded-2xl border border-border bg-card md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("colName")}</TableHead>
              <TableHead>{t("colContact")}</TableHead>
              <TableHead>{t("colRoles")}</TableHead>
              <TableHead>{t("colStatus")}</TableHead>
              <TableHead>{t("colLastLogin")}</TableHead>
              <TableHead className="text-right">{t("colActions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {users.map((user) => {
              const isSelf = user.id === session?.user?.id;
              return (
                <TableRow key={user.id}>
                  <TableCell>
                    <div className="font-medium">{user.name}</div>
                    {isSelf ? (
                      <span className="text-xs text-muted-foreground">{t("colUserSelf")}</span>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    <div>{user.email ?? "—"}</div>
                    <div>{user.phone ?? ""}</div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1.5">
                      {user.roles.map((ur) => (
                        <Badge key={ur.roleId} variant="secondary">
                          {ur.role.nameEn}
                        </Badge>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant={user.isActive ? "default" : "destructive"}>
                      {user.isActive ? t("statusActive") : t("statusInactive")}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {user.lastLoginAt ? user.lastLoginAt.toLocaleString() : t("neverLoggedIn")}
                  </TableCell>
                  <TableCell className="text-right">
                    {renderActions(user, isSelf)}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {users.length > 0 ? (
        <ul className="flex flex-col gap-3 md:hidden">
          {users.map((user) => {
            const isSelf = user.id === session?.user?.id;
            const contact = [user.email ?? "—", user.phone].filter(Boolean).join(" · ");
            return (
              <MobileCard
                key={user.id}
                title={
                  <>
                    {user.name}
                    {isSelf ? (
                      <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                        {t("colUserSelf")}
                      </span>
                    ) : null}
                  </>
                }
                meta={contact || undefined}
                badge={
                  <Badge variant={user.isActive ? "default" : "destructive"}>
                    {user.isActive ? t("statusActive") : t("statusInactive")}
                  </Badge>
                }
                fields={[
                  {
                    label: t("colRoles"),
                    value: (
                      <div className="flex flex-wrap gap-1.5">
                        {user.roles.map((ur) => (
                          <Badge key={ur.roleId} variant="secondary">
                            {ur.role.nameEn}
                          </Badge>
                        ))}
                      </div>
                    ),
                  },
                  {
                    label: t("colLastLogin"),
                    value: user.lastLoginAt
                      ? user.lastLoginAt.toLocaleString()
                      : t("neverLoggedIn"),
                  },
                ]}
                actions={renderActions(user, isSelf)}
              />
            );
          })}
        </ul>
      ) : null}

      {users.length === 0 ? <p className="text-sm text-muted-foreground">{t("noUsers")}</p> : null}

      <Pagination page={page} total={userCount} pageSize={PAGE_SIZE} params={sp} />
    </div>
  );
}
