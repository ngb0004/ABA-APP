import type { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { actorId, currentCtx, db, holdAudit, viewAsMeta, type Tx } from "./db";

/**
 * Explicit, semantic audit events (login, approve, AI call, export...).
 * Data reads/writes are audited automatically by withOrg(). Meta must hold IDs
 * and hashes only, never PHI.
 */
export async function audit(
  tx: Tx | null,
  e: {
    action: string;
    entityType: string;
    entityId?: string | null;
    meta?: Prisma.InputJsonValue;
    orgId?: string | null;
    userId?: string | null;
  },
) {
  const ctx = currentCtx();
  const client = tx ?? db();
  // While an admin views as someone, the row names the admin and whose view it was.
  const extra = ctx ? viewAsMeta(ctx) : {};
  const meta =
    e.meta && typeof e.meta === "object" && !Array.isArray(e.meta) && Object.keys(extra).length
      ? { ...(e.meta as Record<string, Prisma.InputJsonValue>), ...extra }
      : (e.meta ?? (Object.keys(extra).length ? extra : {}));
  const row = {
    orgId: e.orgId !== undefined ? e.orgId : (ctx?.orgId ?? null),
    userId: e.userId !== undefined ? e.userId : actorId(ctx),
    action: e.action,
    entityType: e.entityType,
    entityId: e.entityId ?? null,
    meta,
  };
  // A view-as transaction is read only: its explicit rows are written with its trail afterwards.
  if (tx && holdAudit(row)) return;
  // createMany issues no RETURNING, so org-less auth events are not blocked by the SELECT policy.
  await client.auditEvent.createMany({ data: row });
}

export function sha256(s: string | Buffer): string {
  return createHash("sha256").update(s).digest("hex");
}
