/**
 * The care team: which staff are assigned to a client. Assignment decides which clients a BCaBA or
 * RBT sees (src/lib/access/clients.ts); only a BCBA changes it. Every change is audited
 * (client_assignment:create / :delete, plus the automatic ClientAssignment rows). Admins assign on
 * any client too. The Solo plan has no care team (refused with a plain message).
 */
import { z } from "zod";
import { ASSIGNABLE_ROLES, assertClientIdAccess, ctxClientScope } from "../access/clients";
import { audit } from "../audit";
import { withOrg, type OrgCtx } from "../db";
import { HttpError } from "../log";
import { can, requirePermission } from "../permissions";
import { assertOrganizationPlan, practicePlan, SOLO_NO_CARE_TEAM } from "./practice-plan";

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

/**
 * The client's care team, and (for someone who may assign) the practice's staff who could be added.
 * On the Solo plan there is no care team: the one BCBA is all of it (`solo: true`, nothing listed).
 * Platform curators (Yoma support) are never offered.
 */
export async function careTeam(ctx: OrgCtx, clientId: string) {
  requirePermission(ctx, "client:read");
  // Nothing is assigned while viewing as someone (read only).
  const canAssign = can(ctx, "client:assign") && !ctx.viewAs;
  return withOrg(ctx, async (tx) => {
    await assertClientIdAccess(tx, ctx, clientId);
    await tx.client.findUniqueOrThrow({ where: { id: clientId }, select: { id: true } });
    if ((await practicePlan(tx, ctx.orgId)) === "solo")
      return { members: [], candidates: [], canAssign: false, solo: true as const };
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
      /** False for a BCBA, auth coordinator or admin: they see every client, assigned or not. */
      grantsAccess: ctxClientScope(r.membership) === "assigned",
    }));
    const taken = new Set(rows.map((r) => r.membershipId));
    const candidates = canAssign
      ? (
          await tx.membership.findMany({
            where: {
              orgId: ctx.orgId,
              role: { in: [...ASSIGNABLE_ROLES] },
              user: { isPlatformCurator: false },
            },
            include: { user: { select: { name: true } } },
          })
        )
          .filter((m) => !taken.has(m.id))
          .map((m) => ({ membershipId: m.id, name: m.user.name, role: m.role }))
          .sort((a, b) => a.name.localeCompare(b.name))
      : [];
    return { members, candidates, canAssign, solo: false as const };
  });
}

export async function assignStaff(ctx: OrgCtx, clientId: string, input: unknown) {
  requirePermission(ctx, "client:assign");
  const v = AssignInput.parse(input);
  return withOrg(ctx, async (tx) => {
    await assertOrganizationPlan(tx, ctx.orgId, SOLO_NO_CARE_TEAM);
    await assertClientIdAccess(tx, ctx, clientId);
    await tx.client.findUniqueOrThrow({ where: { id: clientId }, select: { id: true } });
    const m = await tx.membership.findFirst({
      where: { id: v.membershipId, orgId: ctx.orgId },
      include: { user: { select: { isPlatformCurator: true } } },
    });
    if (!m) throw new HttpError(404, "Not found");
    if (m.user.isPlatformCurator)
      throw new HttpError(422, "A Yoma support account can't be assigned to a client's care team");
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
  requirePermission(ctx, "client:assign");
  return withOrg(ctx, async (tx) => {
    await assertOrganizationPlan(tx, ctx.orgId, SOLO_NO_CARE_TEAM);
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

export const NEEDS_CARE_TEAM = "Needs a care team: no staff are assigned to this client yet.";

/**
 * Active clients with nobody on their care team, for the admins' caseload alert ("Needs a care
 * team"), until someone is assigned. Empty for non-admins and on the Solo plan (no care teams).
 */
export async function clientsNeedingCareTeam(ctx: OrgCtx): Promise<string[]> {
  if (!can(ctx, "org:manage")) return [];
  return withOrg(ctx, async (tx) => {
    if ((await practicePlan(tx, ctx.orgId)) === "solo") return [];
    const rows = await tx.client.findMany({
      where: { orgId: ctx.orgId, status: "active", assignments: { none: {} } },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  });
}
