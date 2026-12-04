"use client";

import {
  Badge,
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
import { useState } from "react";

import {
  resetPasswordAction,
  setUserActiveAction,
  updateUserRolesAction,
} from "./actions";

type UserRow = {
  id: string;
  name: string;
  isActive: boolean;
  roleIds: string[];
  hasRegisterRead: boolean;
  hasReportExport: boolean;
};

type RoleOpt = { id: string; nameEn: string };

type Labels = {
  manageRoles: string;
  permissionToggles: string;
  toggleRegisterRead: string;
  toggleReportExport: string;
  toggleHint: string;
  deactivate: string;
  activate: string;
  resetPassword: string;
  resetPasswordTitle: string;
  newPassword: string;
  cancel: string;
  save: string;
  errorPasswordShort: string;
  errorRolesRequired: string;
};
/**
 * Per-row admin controls (PLAN M10): role assignment + the two per-user
 * permission toggles (PLAN §6), activate/deactivate (kills live sessions),
 * password reset (revokes sessions).
 *
 * Everything posts to server actions with native forms - works without JS
 * except the dialog chrome.
 */
export function UserRowActions({
  user,
  roles,
  isSelf,
  labels: t,
}: {
  user: UserRow;
  roles: RoleOpt[];
  isSelf: boolean;
  labels: Labels;
}) {
  const [rolesOpen, setRolesOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);

  return (
    <div className="flex justify-end gap-1.5">
      {/* ---- Roles + permission toggles ---- */}
      <Dialog open={rolesOpen} onOpenChange={setRolesOpen}>
        <DialogTrigger
          render={<Button size="sm" variant="outline">{t.manageRoles}</Button>}
        />
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {t.manageRoles} — {user.name}
            </DialogTitle>
          </DialogHeader>
          <form action={updateUserRolesAction} className="flex flex-col gap-4">
            <input type="hidden" name="userId" value={user.id} />
            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium">{t.manageRoles}</legend>
              {roles.map((role) => (
                <label key={role.id} className="flex cursor-pointer items-center gap-2.5 text-sm">
                  <input
                    type="checkbox"
                    name="roles"
                    value={role.id}
                    defaultChecked={user.roleIds.includes(role.id)}
                    className="size-4 accent-primary"
                  />
                  {role.nameEn}
                </label>
              ))}
            </fieldset>

            <fieldset className="flex flex-col gap-3 rounded-xl border border-border p-3">
              <legend className="px-1 text-sm font-medium">{t.permissionToggles}</legend>
              {/* Hidden "current" flags so the action only writes changes */}
              <input type="hidden" name="has_register_read" value={user.hasRegisterRead ? "1" : "0"} />
              <input type="hidden" name="has_report_export" value={user.hasReportExport ? "1" : "0"} />
              <label className="flex cursor-pointer items-center justify-between gap-3 text-sm">
                <span>{t.toggleRegisterRead}</span>
                <input
                  type="checkbox"
                  name="toggle_register_read"
                  defaultChecked={user.hasRegisterRead}
                  className="size-4 accent-primary"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-3 text-sm">
                <span>{t.toggleReportExport}</span>
                <input
                  type="checkbox"
                  name="toggle_report_export"
                  defaultChecked={user.hasReportExport}
                  className="size-4 accent-primary"
                />
              </label>
              <p className="text-xs text-muted-foreground">{t.toggleHint}</p>
            </fieldset>

            <div className="flex justify-end gap-2 pt-1">
              <DialogClose render={<Button type="button" variant="ghost">{t.cancel}</Button>} />
              <Button type="submit">{t.save}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* ---- Activate / deactivate ---- */}
      {!isSelf ? (
        <form action={setUserActiveAction} className="inline">
          <input type="hidden" name="userId" value={user.id} />
          <input type="hidden" name="active" value={user.isActive ? "0" : "1"} />
          <Button size="sm" variant="ghost" type="submit">
            {user.isActive ? t.deactivate : t.activate}
          </Button>
        </form>
      ) : null}

      {/* ---- Reset password ---- */}
      {!isSelf ? (
        <Dialog open={pwOpen} onOpenChange={setPwOpen}>
          <DialogTrigger
            render={<Button size="sm" variant="ghost">{t.resetPassword}</Button>}
          />
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle>
                {t.resetPasswordTitle} — {user.name}
              </DialogTitle>
            </DialogHeader>
            <form action={resetPasswordAction} className="flex flex-col gap-4">
              <input type="hidden" name="userId" value={user.id} />
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`pw-${user.id}`}>{t.newPassword}</Label>
                <Input
                  id={`pw-${user.id}`}
                  name="password"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                />
                <p className="text-xs text-muted-foreground">{t.errorPasswordShort}</p>
              </div>
              <div className="flex justify-end gap-2">
                <DialogClose render={<Button type="button" variant="ghost">{t.cancel}</Button>} />
                <Button type="submit">{t.save}</Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}

      {isSelf ? <Badge variant="outline">{user.name}</Badge> : null}
    </div>
  );
}
