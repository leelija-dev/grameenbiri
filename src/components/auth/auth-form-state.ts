/**
 * Result contract of every auth form Server Action, shared with the client
 * form components in this folder. Structurally identical to the apps'
 * ActionState (see apps' src/lib/action-state.ts), so an app action typed
 * with its local helper is assignable here without an import cycle.
 *
 * Actions never throw - a failure is a value the form renders.
 */
export type AuthActionState =
  | { status: "idle" }
  | { status: "success"; message: string }
  | { status: "error"; message: string; fieldErrors?: Record<string, string[]> };

export const AUTH_IDLE: AuthActionState = { status: "idle" };

/** Signature of a form action passed into `useActionState` by these forms. */
export type AuthFormAction = (
  state: AuthActionState,
  formData: FormData,
) => AuthActionState | Promise<AuthActionState>;

/** First message for a field, if the action reported one. */
export function fieldError(state: AuthActionState, field: string): string | undefined {
  if (state.status !== "error") return undefined;
  return state.fieldErrors?.[field]?.[0];
}
