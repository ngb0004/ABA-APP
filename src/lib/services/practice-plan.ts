/**
 * The practice's plan: Solo or Organization.
 *
 *  - Solo: exactly one account, a BCBA, who is the whole care team and sees every client. Adding
 *    staff, care teams, admins and "view as" are locked (refused here and in the services, and by a
 *    database trigger as a backstop).
 *  - Organization: a team. Admins (membership.isAdmin) manage it; at least one always remains.
 *
 * changePracticePlan() is the one way the plan changes: it is the seam for billing later (a payment
 * webhook would call it with source "billing"). The only UI path today is "Upgrade to Organization"
 * on a Solo practice, which goes through requestUpgrade() and does so only where this deployment
 * allows self-serve upgrades (local and the demo); production shows "contact us" instead.
 */
import { z } from "zod";
import { audit } from "../audit";
import { withOrg, type OrgCtx, type PracticePlan, type Tx } from "../db";
import { env } from "../env";
import { HttpError } from "../log";
import { requirePermission } from "../permissions";

export const PRACTICE_PLANS = ["solo", "organization"] as const;

export const PLAN_LABEL: Record<PracticePlan, string> = { solo: "Solo", organization: "Organization" };

export const SOLO_NO_TEAM =
  "Your practice is on the Solo plan, which has one account. Upgrade to Organization to add team members.";
export const SOLO_NO_CARE_TEAM =
  "On the Solo plan you are the whole care team, so there is no one else to assign.";
export const SOLO_NO_ADMINS = "The Solo plan has one account, which is already the practice's admin.";
export const CONTACT_TO_UPGRADE =
  "To move to the Organization plan, contact us and we'll upgrade your practice. Nothing was changed.";

/** The plan as stored (anything unexpected reads as organization, the stricter-checked plan). */
export async function practicePlan(tx: Tx, orgId: string): Promise<PracticePlan> {
  const org = await tx.org.findUniqueOrThrow({ where: { id: orgId }, select: { plan: true } });
  return org.plan === "solo" ? "solo" : "organization";
}

/** Refuses (409, the given plain message) on a Solo practice. */
export async function assertOrganizationPlan(tx: Tx, orgId: string, message: string) {
  if ((await practicePlan(tx, orgId)) === "solo") throw new HttpError(409, message);
}

/** How this deployment handles "Upgrade to Organization": change it now, or ask them to contact us. */
export function upgradeMode(): "self_serve" | "contact" {
  const e = env();
  return e.PLAN_UPGRADE ?? (e.DEPLOYMENT === "production" ? "contact" : "self_serve");
}

export type PlanChangeSource = "self_serve" | "billing" | "operator";

/**
 * Changes the practice's plan (admin only; on Solo the one BCBA is the admin). Audited as
 * org:plan_change. To Solo: only with exactly one account, a BCBA (open invites are revoked). To
 * Organization: the Solo BCBA stays the admin.
 */
export async function changePracticePlan(ctx: OrgCtx, plan: unknown, source: PlanChangeSource) {
  requirePermission(ctx, "org:manage");
  const to = z.enum(PRACTICE_PLANS).parse(plan);
  return withOrg(ctx, async (tx) => {
    const from = await practicePlan(tx, ctx.orgId);
    if (from === to) return { plan: to, changed: false };
    let revokedInvites = 0;
    if (to === "solo") {
      const members = await tx.membership.findMany({
        where: { orgId: ctx.orgId },
        select: { id: true, role: true },
      });
      if (members.length !== 1 || members[0]!.role !== "BCBA")
        throw new HttpError(
          409,
          "The Solo plan has one account, a BCBA. Remove the other team members before moving to Solo.",
        );
      revokedInvites = (
        await tx.accountLink.updateMany({
          where: { orgId: ctx.orgId, kind: "invite", usedAt: null, revokedAt: null },
          data: { revokedAt: new Date() },
        })
      ).count;
      await tx.membership.update({ where: { id: members[0]!.id }, data: { isAdmin: true } });
    }
    await tx.org.update({ where: { id: ctx.orgId }, data: { plan: to } });
    if (to === "organization") {
      // Whoever ran the Solo practice is its first admin.
      const admins = await tx.membership.count({ where: { orgId: ctx.orgId, isAdmin: true } });
      if (!admins)
        await tx.membership.updateMany({
          where: { orgId: ctx.orgId, role: "BCBA" },
          data: { isAdmin: true },
        });
    }
    await audit(tx, {
      action: "org:plan_change",
      entityType: "Org",
      entityId: ctx.orgId,
      meta: { from, to, source, revokedInvites },
    });
    return { plan: to, changed: true };
  });
}

/** "Upgrade to Organization" from Settings: only where this deployment allows self-serve upgrades. */
export async function requestUpgrade(ctx: OrgCtx) {
  requirePermission(ctx, "org:manage");
  if (upgradeMode() !== "self_serve") throw new HttpError(403, CONTACT_TO_UPGRADE);
  return changePracticePlan(ctx, "organization", "self_serve");
}
