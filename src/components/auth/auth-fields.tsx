"use client";

import { EyeIcon, EyeOffIcon, LockIcon, MailIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";

const FIELD_SHELL =
  "flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-2.5 transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30";

const INPUT_CLASS =
  "w-full min-w-0 bg-transparent py-0.5 text-base text-foreground outline-none placeholder:text-muted-foreground/70";

interface AuthFieldProps {
  /** Fixed id when the caller needs one; a generated id otherwise. */
  id?: string;
  name?: string;
  label?: string;
  placeholder?: string;
  autoComplete?: string;
  required?: boolean;
}

function FieldShell({
  icon,
  label,
  htmlFor,
  action,
  labelAbove = false,
  children,
}: {
  icon?: React.ReactNode;
  label: string;
  htmlFor: string;
  action?: React.ReactNode;
  labelAbove?: boolean;
  children: React.ReactNode;
}) {
  if (labelAbove) {
    return (
      <div className="flex flex-col gap-2">
        <label htmlFor={htmlFor} className="text-sm font-medium text-foreground">
          {label}
        </label>
        <div className={FIELD_SHELL}>
          <div className="flex min-w-0 flex-1 flex-col">{children}</div>
          {action}
        </div>
      </div>
    );
  }

  return (
    <div className={FIELD_SHELL}>
      <span className="shrink-0 text-muted-foreground" aria-hidden>
        {icon}
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <label htmlFor={htmlFor} className="text-xs font-medium text-muted-foreground">
          {label}
        </label>
        {children}
      </div>
      {action}
    </div>
  );
}

/** Email field in the boxed auth style: icon, small label, bare input. */
export function AuthEmailField({
  id,
  name = "email",
  label,
  placeholder,
  autoComplete = "email",
  required = true,
}: AuthFieldProps) {
  const t = useTranslations("Auth");
  const generatedId = useId();
  const inputId = id ?? generatedId;

  return (
    <FieldShell
      icon={<MailIcon className="size-5" />}
      label={label ?? t("emailLabel")}
      htmlFor={inputId}
    >
      <input
        id={inputId}
        name={name}
        type="email"
        autoComplete={autoComplete}
        required={required}
        placeholder={placeholder ?? t("emailPlaceholder")}
        className={INPUT_CLASS}
      />
    </FieldShell>
  );
}

interface AuthPasswordFieldProps extends AuthFieldProps {
  minLength?: number;
  defaultValue?: string;
  /** Move the label above the box (forgot/reset screens). */
  labelAbove?: boolean;
  /** Controlled value; pair with `onChange` (e.g. live requirements). */
  value?: string;
  onChange?: (value: string) => void;
}

/**
 * Password field with a visibility toggle.
 *
 * The toggle never reveals the value in the DOM beyond the input itself and
 * always starts masked - it is a usability affordance, not a state that is
 * persisted or submitted.
 *
 * The control is the design-system `Button` with an explicit `type="button"`,
 * because this renders inside a Server Action `<form>` where a bare `<button>`
 * defaults to `type="submit"` and would fire the sign-in action instead of
 * toggling. `onMouseDown` preventDefault keeps caret focus in the input so
 * typing continues after a toggle.
 */
export function AuthPasswordField({
  id,
  name = "password",
  label,
  placeholder,
  autoComplete = "current-password",
  required = true,
  minLength,
  defaultValue,
  labelAbove = false,
  value,
  onChange,
}: AuthPasswordFieldProps) {
  const t = useTranslations("Auth");
  const [visible, setVisible] = useState(false);
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const toggleLabel = visible ? t("hidePassword") : t("showPassword");

  return (
    <FieldShell
      icon={labelAbove ? undefined : <LockIcon className="size-5" />}
      label={label ?? t("passwordLabel")}
      htmlFor={inputId}
      labelAbove={labelAbove}
      action={
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={toggleLabel}
          aria-pressed={visible}
          tabIndex={0}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setVisible((v) => !v)}
          className="shrink-0 text-muted-foreground hover:text-foreground"
        >
          {visible ? <EyeOffIcon className="size-5" /> : <EyeIcon className="size-5" />}
        </Button>
      }
    >
      <input
        id={inputId}
        name={name}
        type={visible ? "text" : "password"}
        autoComplete={autoComplete}
        required={required}
        minLength={minLength}
        defaultValue={defaultValue}
        value={value}
        onChange={onChange ? (event) => onChange(event.target.value) : undefined}
        placeholder={placeholder ?? t("passwordPlaceholder")}
        className={INPUT_CLASS}
      />
    </FieldShell>
  );
}

interface AuthTextFieldProps extends AuthFieldProps {
  defaultValue?: string;
  /** Monospace face for tokens / codes. */
  mono?: boolean;
  /** Trailing control inside the box (e.g. a copy button). */
  action?: React.ReactNode;
}

/** Bare text field in the boxed auth style, label above the box. */
export function AuthTextField({
  id,
  name,
  label,
  placeholder,
  autoComplete,
  required = true,
  defaultValue,
  mono = false,
  action,
}: AuthTextFieldProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;

  return (
    <FieldShell label={label ?? ""} htmlFor={inputId} labelAbove action={action}>
      <input
        id={inputId}
        name={name}
        type="text"
        autoComplete={autoComplete}
        required={required}
        defaultValue={defaultValue}
        placeholder={placeholder}
        className={cn(INPUT_CLASS, mono && "font-mono text-sm")}
      />
    </FieldShell>
  );
}

/**
 * "Keep me signed in" - submitted as `remember=1` when checked and nothing at
 * all when unchecked (unchecked checkboxes never reach the form data). The
 * sign-in action turns it into persistent vs. session-scoped cookies.
 */
export function RememberMeCheckbox({
  label,
  name = "remember",
  defaultChecked = false,
}: {
  label?: string;
  name?: string;
  defaultChecked?: boolean;
}) {
  const t = useTranslations("Auth");
  return (
    // The label wraps the control, so activation forwards to the checkbox that
    // `Checkbox` renders internally - the rule cannot see through the primitive.
    // biome-ignore lint/a11y/noLabelWithoutControl: control is rendered inside <Checkbox>
    <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-foreground">
      <Checkbox name={name} value="1" defaultChecked={defaultChecked} className="size-[18px]" />
      {label ?? t("rememberMe")}
    </label>
  );
}
