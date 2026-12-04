import { prisma } from "@/lib/db";

type AuditInput = {
  accountId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  requestId?: string | null;
};

/**
 * Write an immutable audit row (PLAN §6.6). Never throws into the caller's
 * path - an audit failure is logged but must not break the business action
 * that triggered it... EXCEPT login events where the caller awaits it
 * directly. Failures are swallowed + console.error'd to stay non-fatal.
 */
export async function recordAudit(input: AuditInput): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        accountId: input.accountId ?? null,
        action: input.action,
        entity: input.entity,
        entityId: input.entityId ?? null,
        before: (input.before as object | undefined) ?? undefined,
        after: (input.after as object | undefined) ?? undefined,
        ip: input.ip ?? null,
        requestId: input.requestId ?? null,
      },
    });
  } catch (err) {
    console.error("[audit] failed to write audit row", err);
  }
}
