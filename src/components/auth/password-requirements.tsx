import { CheckCircle2Icon, CircleIcon } from "lucide-react";
import { getTranslations } from "next-intl/server";

/**
 * Password policy for the reset flow, mirrored from the product design:
 * min length, one digit, one special char, and not a well-known password.
 *
 * The rules come from the platform settings (Platform Settings → Password
 * Policy) when the caller passes them; the defaults here match the backend
 * defaults. Deliberately NOT `"use client"`: `checkPasswordRules` is a pure
 * function imported by Server Actions for validation, and
 * `PasswordRequirements` is rendered inside the client reset form. The
 * backend remains the acceptance authority.
 */
export interface PasswordRule {
  id: string;
  label: string;
  met: boolean;
}

/** Platform password policy subset (live from GET /public/password-rules). */
export interface PasswordRules {
  min_length?: number;
  require_digit?: boolean;
  require_special?: boolean;
}

/** Small deny-list of the passwords attackers try first. */
const COMMON_PASSWORDS = new Set([
  "password",
  "password1",
  "password123",
  "12345678",
  "123456789",
  "1234567890",
  "qwerty123",
  "qwerty",
  "letmein",
  "letmein123",
  "admin123",
  "welcome1",
  "welcome123",
  "iloveyou",
  "abc123",
  "abc12345",
  "monkey123",
  "dragon123",
  "football",
  "baseball",
  "superman",
  "trustno1",
  "sunshine",
  "princess",
  "passw0rd",
  "p@ssw0rd",
  "master123",
  "starwars",
]);

const MIN_LENGTH = 8;

export function checkPasswordRules(password: string, rules?: PasswordRules): PasswordRule[] {
  const lower = password.toLowerCase();
  const minLength = rules?.min_length ?? MIN_LENGTH;
  const out: PasswordRule[] = [
    { id: "min", label: `Min ${minLength} chars`, met: password.length >= minLength },
  ];
  if (rules?.require_special ?? true) {
    out.push({ id: "special", label: "1 Special Char", met: /[^A-Za-z0-9]/.test(password) });
  }
  if (rules?.require_digit ?? true) {
    out.push({ id: "number", label: "1 Number", met: /\d/.test(password) });
  }
  out.push({
    id: "common",
    label: "No common passwords",
    met: password.length > 0 && !COMMON_PASSWORDS.has(lower),
  });
  return out;
}

/** True when every rule passes; empty input never qualifies. */
export function isPasswordAcceptable(password: string, rules?: PasswordRules): boolean {
  return checkPasswordRules(password, rules).every((rule) => rule.met);
}

/** Live checklist that turns each rule green as the password satisfies it. */
export async function PasswordRequirements({
  password,
  rules,
}: {
  password: string;
  rules?: PasswordRules;
}) {
  const t = await getTranslations("Auth");
  const minLength = rules?.min_length ?? MIN_LENGTH;
  const list = checkPasswordRules(password, rules);

  return (
    <div>
      <p className="text-sm font-medium text-foreground">{t("passwordRequirements")}</p>
      <ul className="mt-3 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
        {list.map((rule) => (
          <li key={rule.id} className="flex items-center gap-2.5 text-sm text-muted-foreground">
            {rule.met ? (
              <CheckCircle2Icon className="size-4 shrink-0 text-success" aria-hidden />
            ) : (
              <CircleIcon className="size-4 shrink-0" aria-hidden />
            )}
            {rule.id === "min"
              ? t("ruleLabels.minWithCount", { count: minLength })
              : t(`ruleLabels.${rule.id}`)}
          </li>
        ))}
      </ul>
    </div>
  );
}
