"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";

import { Button } from "../ui/button";
import { AuthError } from "./auth-error";
import { AuthEmailField } from "./auth-fields";
import { AUTH_IDLE, type AuthFormAction, fieldError } from "./auth-form-state";

export interface ForgotPasswordFormProps {
  /** Server Action returning `AuthActionState`. */
  action: AuthFormAction;
  /** Submit label; defaults to "Send Reset Link". */
  submitLabel?: string;
}

/**
 * The shared "send me a reset token" form: one email field and a submit
 * button. The action lives in the app (it calls that app's `api`), this owns
 * the presentation and the pending/success/error states. On success the
 * action's message replaces the form - the address is never echoed back, so
 * the anti-enumeration guarantee of the backend survives the UI.
 */
export function ForgotPasswordForm({ action, submitLabel }: ForgotPasswordFormProps) {
  const t = useTranslations("Auth");
  const [state, formAction, pending] = useActionState(action, AUTH_IDLE);

  if (state.status === "success") {
    return (
      <p
        role="status"
        className="rounded-xl border border-border bg-card px-4 py-3 text-sm font-medium text-success"
      >
        {state.message}
      </p>
    );
  }

  return (
    <form action={formAction} className="flex w-full flex-col gap-3.5">
      {state.status === "error" ? <AuthError>{state.message}</AuthError> : null}

      <AuthEmailField />

      {fieldError(state, "email") ? <AuthError>{fieldError(state, "email")}</AuthError> : null}

      <Button type="submit" disabled={pending} className="mt-3 h-14 w-full text-base font-semibold">
        {pending ? t("sending") : (submitLabel ?? t("sendResetLink"))}
      </Button>
    </form>
  );
}
