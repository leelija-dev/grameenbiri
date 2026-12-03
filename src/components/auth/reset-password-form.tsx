"use client";

import { CheckIcon, CopyIcon } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";

import { Button } from "../ui/button";
import { AuthError } from "./auth-error";
import { AuthPasswordField, AuthTextField } from "./auth-fields";
import { AUTH_IDLE, type AuthFormAction, fieldError } from "./auth-form-state";
import {
  isPasswordAcceptable,
  PasswordRequirements,
  type PasswordRules,
} from "./password-requirements";

export interface ResetPasswordFormProps {
  /** Server Action returning `AuthActionState`. */
  action: AuthFormAction;
  /** Token pre-filled from the email link's `?token=` query param. */
  defaultToken?: string;
  /** Live platform password policy (Platform Settings); defaults apply. */
  rules?: PasswordRules;
}

/**
 * Token + new password + confirm, with the live requirements checklist. The
 * action lives in the app; this owns presentation, the copy affordance, and
 * the controlled password value the checklist reacts to. Client checks are a
 * convenience - the action re-validates everything (and the backend after it).
 */
export function ResetPasswordForm({ action, defaultToken = "", rules }: ResetPasswordFormProps) {
  const t = useTranslations("Auth");
  const [state, formAction, pending] = useActionState(action, AUTH_IDLE);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [copied, setCopied] = useState(false);
  const tokenValue = defaultToken;

  if (state.status === "success") {
    return (
      <div role="status" className="flex flex-col gap-4">
        <p className="rounded-xl border border-border bg-card px-4 py-3 text-sm font-medium text-success">
          {state.message}
        </p>
        <Link
          href="/login"
          className="text-center text-sm font-semibold text-primary hover:underline"
        >
          {t("backToSignIn")}
        </Link>
      </div>
    );
  }

  async function copyToken() {
    if (!tokenValue) return;
    try {
      await navigator.clipboard.writeText(tokenValue);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard can be denied; the field is still selectable manually.
    }
  }

  // Blocks the submit button only - the action re-checks, so a bypassed
  // client (no-JS, crafted POST) still hits server-side validation.
  const canSubmit =
    isPasswordAcceptable(password, rules) && password === confirm && confirm.length > 0;

  return (
    <form action={formAction} className="flex w-full flex-col gap-4">
      {state.status === "error" ? <AuthError>{state.message}</AuthError> : null}

      <AuthTextField
        name="token"
        label={t("resetToken")}
        placeholder={t("resetTokenPlaceholder")}
        autoComplete="off"
        defaultValue={tokenValue}
        mono
        action={
          tokenValue ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={copied ? t("tokenCopied") : t("copyToken")}
              onClick={copyToken}
              className="shrink-0 text-muted-foreground hover:text-foreground"
            >
              {copied ? <CheckIcon className="size-5" /> : <CopyIcon className="size-5" />}
            </Button>
          ) : undefined
        }
      />
      {fieldError(state, "token") ? <AuthError>{fieldError(state, "token")}</AuthError> : null}

      <AuthPasswordField
        name="password"
        label={t("newPassword")}
        placeholder={t("newPasswordPlaceholder")}
        autoComplete="new-password"
        labelAbove
        value={password}
        onChange={setPassword}
      />
      {fieldError(state, "password") ? (
        <AuthError>{fieldError(state, "password")}</AuthError>
      ) : null}

      <AuthPasswordField
        name="confirm"
        label={t("confirmPassword")}
        placeholder={t("confirmPasswordPlaceholder")}
        autoComplete="new-password"
        labelAbove
        value={confirm}
        onChange={setConfirm}
      />
      {fieldError(state, "confirm") ? <AuthError>{fieldError(state, "confirm")}</AuthError> : null}

      <PasswordRequirements password={password} rules={rules} />

      <Button
        type="submit"
        disabled={pending || !canSubmit}
        className="mt-2 h-14 w-full text-base font-semibold"
      >
        {pending ? t("updating") : t("updatePassword")}
      </Button>
    </form>
  );
}
