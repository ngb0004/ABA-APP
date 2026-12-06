/**
 * The care team: which staff are assigned to a client. Assignment decides which clients a BCaBA or
 * RBT sees (src/lib/access/clients.ts); only a BCBA changes it. Every change is audited
 * (client_assignment:create / :delete, plus the automatic ClientAssignment rows).
 */
import { z } from "zod";
import { ASSIGNABLE_ROLES, assertClientIdAccess, clientScope } from "../access/clients";
import { audit } from "../audit";
import { withOrg, type OrgCtx } from "../db";
import { HttpError } from "../log";
import { can, requirePermission } from "../permissions";

export const CASE_ROLES = ["supervising", "direct", "backup"] as const;
export const CASE_ROLE_LABEL: Record<(typeof CASE_ROLES)[number], string> = {
  supervising: "Supervising",
  direct: "Direct care",
  backup: "Backup",
};

export const AssignInput = z
  .object({
    membershipId: z.uuid("Choose a team member"),
    caseRole: z.enum(CASE_ROLES).nullish(),
  })
  .strict();

/** The client's care team, and (for a BCBA) the practice's staff who could be added. */
export async function careTeam(ctx: OrgCtx, clientId: string) {
  requirePermission(ctx.role, "client:read");
  const canAssign = can(ctx.role, "client:assign");
  return withOrg(ctx, async (tx) => {
    await assertClientIdAccess(tx, ctx, clientId);
    await tx.client.findUniqueOrThrow({ where: { id: clientId }, select: { id: true } });
    const rows = await tx.clientAssignment.findMany({
      where: { clientId },
      include: { membership: { include: { user: { select: { name: true } } } } },
      orderBy: { assignedAt: "asc" },
    });
    const members = rows.map((r) => ({
      id: r.id,
      membershipId: r.membershipId,
      name: r.membership.user.name,
      role: r.membership.role,
      caseRole: r.caseRole as (typeof CASE_ROLES)[number] | null,
      assignedAt: r.assignedAt,
      /** False for a BCBA or auth coordinator: they see every client, assigned or not. */
      grantsAccess: clientScope(r.membership.role) === "assigned",
    }));
    const taken = new Set(rows.map((r) => r.membershipId));
    const candidates = canAssign
      ? (
          await tx.membership.findMany({
            where: { orgId: ctx.orgId, role: { in: [...ASSIGNABLE_ROLES] } },
            include: { user: { select: { name: true } } },
          })
        )
          .filter((m) => !taken.has(m.id))
          .map((m) => ({ membershipId: m.id, name: m.user.name, role: m.role }))
          .sort((a, b) => a.name.localeCompare(b.name))
      : [];
    return { members, candidates, canAssign };
  });
}

export async function assignStaff(ctx: OrgCtx, clientId: string, input: unknown) {
  requirePermission(ctx.role, "client:assign");
  const v = AssignInput.parse(input);
  return withOrg(ctx, async (tx) => {
    await assertClientIdAccess(tx, ctx, clientId);
    await tx.client.findUniqueOrThrow({ where: { id: clientId }, select: { id: true } });
    const m = await tx.membership.findFirst({ where: { id: v.membershipId, orgId: ctx.orgId } });
    if (!m) throw new HttpError(404, "Not found");
    if (!ASSIGNABLE_ROLES.includes(m.role))
      throw new HttpError(422, "Only staff can be assigned to a client's care team");
    if (await tx.clientAssignment.count({ where: { clientId, membershipId: m.id } }))
      throw new HttpError(409, "This person is already on the care team");
    const row = await tx.clientAssignment.create({
      data: {
        orgId: ctx.orgId,
        clientId,
        membershipId: m.id,
        caseRole: v.caseRole ?? null,
        assignedById: ctx.userId,
      },
      select: { id: true },
    });
    await audit(tx, {
      action: "client_assignment:create",
      entityType: "ClientAssignment",
      entityId: row.id,
      meta: { clientId, membershipId: m.id, memberRole: m.role, caseRole: v.caseRole ?? null },
    });
    return row;
  });
}

export async function unassignStaff(ctx: OrgCtx, clientId: string, assignmentId: string) {
  requirePermission(ctx.role, "client:assign");
  return withOrg(ctx, async (tx) => {
    await assertClientIdAccess(tx, ctx, clientId);
    const row = await tx.clientAssignment.findFirst({
      where: { id: assignmentId, clientId },
      include: { membership: { select: { role: true } } },
    });
    if (!row) throw new HttpError(404, "Not found");
    await tx.clientAssignment.delete({ where: { id: row.id } });
    await audit(tx, {
      action: "client_assignment:delete",
      entityType: "ClientAssignment",
      entityId: row.id,
      meta: { clientId, membershipId: row.membershipId, memberRole: row.membership.role },
    });
  });
}
