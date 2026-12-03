import { InfoIcon } from "lucide-react";
import type { ReactNode } from "react";

/**
 * Small info line under an auth form (token expiry, audit-trail notices).
 * Presentation only - the copy and the decision to show it belong to the page.
 */
export function AuthNote({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-sm text-muted-foreground">
      <InfoIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}
