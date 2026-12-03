import type { ReactNode } from "react";

/**
 * Inline form error for auth screens. Each page keeps its own error copy map;
 * this only owns the presentation so every screen reports failures the same
 * way (screen readers announce it via `role="alert"`).
 */
export function AuthError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-sm font-medium text-destructive">
      {children}
    </p>
  );
}
