/**
 * "View as": an admin sees the app exactly as another member sees it (same clients, menus, pages
 * and fields), read only.
 *
 * It is an attribute of the admin's own session (auth_session.viewAsUserId), never a sign-in as the
 * other person. While it is on:
 *  - the request context carries the viewed member's userId, role and admin flag, so every scope rule
 *    is theirs, and `viewAs` names the admin (src/lib/db.ts OrgCtx);
 *  - every mutating API request is refused (src/lib/server/api.ts), and every database transaction is
 *    READ ONLY (withOrg), so nothing can be changed even by a page or a GET;
 *  - every page and API read is audit-logged under the admin's name with the viewed member
 *    (view_as:page, view_as:read, plus the automatic rows, all carrying meta.viewedAs);
 *  - it ends on Exit, sign-out, idle timeout (the whole session ends), after VIEW_AS_MAX_MINUTES, or
 *    as soon as either person's membership no longer allows it.
 * An admin may view as a member only when that member sees nothing the admin may not (field groups
 * and permissions), so view-as never reveals more than the admin's own access.
 */
import type { Role } from "@prisma/client";
import { audit } from "../audit";
import { db, withOrg, type OrgCtx, type PracticePlan } from "../db";
import { HttpError } from "../log";
import { can, ACTIONS, type Who } from "../permissions";
import { ROLE_FIELD_GROUPS } from "../sensitivity";

/** The longest a view-as lasts, whatever the activity. */
export const VIEW_AS_MAX_MINUTES = 30;

export const viewAsReadOnlyMessage = (name: string) =>
  `You're viewing as ${name}, which is read only. Nothing was changed. Exit "View as" to make changes.`;

/** A mutating request while viewing as someone: 403, already audited (view_as:refused). */
export class ViewAsReadOnlyError extends HttpError {
  readonly audited = true;
  constructor(name: string) {
    super(403, viewAsReadOnlyMessage(name), undefined, { viewAs: true });
  }
}

export type ViewAsMember = {
  userId: string;
  role: Role;
  isAdmin: boolean;
  name: string;
  isPlatformCurator: boolean;
};

/**
 * Why `actor` may not view as `target` (a plain sentence), or null when they may. The target must see
 * nothing the actor may not: every field group and every permission of theirs is the actor's too.
 */
export function viewAsRefusal(
  actor: { userId: string; role: Role | null; isAdmin: boolean },
  target: ViewAsMember,
  plan: PracticePlan,
): string | null {
  if (plan !== "organization") return "The Solo plan has one account, so there is no one else to view as.";
  if (!actor.isAdmin || !actor.role) return "Only an admin can view the app as someone else.";
  if (target.userId === actor.userId) return "You can't view as yourself.";
  if (target.role === "PARENT") return "Parent accounts have no staff pages to view.";
  if (target.isPlatformCurator) return "This is a Yoma support account, not a member of your team.";
  const mine = ROLE_FIELD_GROUPS[actor.role];
  const fieldsBeyond = ROLE_FIELD_GROUPS[target.role].some((g) => !mine.includes(g));
  const actorWho: Who = { role: actor.role, isAdmin: actor.isAdmin };
  const targetWho: Who = { role: target.role, isAdmin: target.isAdmin };
  const actionsBeyond = ACTIONS.some((a) => can(targetWho, a) && !can(actorWho, a));
  if (fieldsBeyond || actionsBeyond)
    return `${target.name} can see information your own role can't, so you can't view the app as them.`;
  return null;
}

/** The viewed member, read in the admin's practice (null when no longer a member). */
export async function viewAsMember(ctx: OrgCtx, userId: string): Promise<ViewAsMember | null> {
  const m = await withOrg({ ...ctx, viewAs: undefined }, (tx) =>
    tx.membership.findFirst({
      where: { orgId: ctx.orgId, userId },
      select: { role: true, isAdmin: true, user: { select: { name: true, isPlatformCurator: true } } },
    }),
  );
  if (!m) return null;
  return {
    userId,
    role: m.role,
    isAdmin: m.isAdmin,
    name: m.user.name,
    isPlatformCurator: m.user.isPlatformCurator,
  };
}

/**
 * Starts viewing as the member `membershipId` on the admin's session `sessionId`. `ctx` is the admin's
 * own context (not already viewing as someone). Audited as view_as:start.
 */
export async function startViewAs(ctx: OrgCtx, sessionId: string, membershipId: string, now = new Date()) {
  if (ctx.viewAs) throw new HttpError(409, 'Exit the current "View as" first.');
  if (!ctx.userId || !ctx.role) throw new HttpError(401, "Not authenticated");
  const m = await withOrg(ctx, (tx) =>
    tx.membership.findFirst({ where: { id: membershipId, orgId: ctx.orgId }, select: { userId: true } }),
  );
  if (!m) throw new HttpError(404, "Not found");
  const target = await viewAsMember(ctx, m.userId);
  const plan = await practicePlanOf(ctx);
  const refusal = target
    ? viewAsRefusal({ userId: ctx.userId, role: ctx.role, isAdmin: !!ctx.isAdmin }, target, plan)
    : "Not found";
  if (refusal) throw new HttpError(target ? 403 : 404, refusal);
  await db().authSession.update({
    where: { id: sessionId },
    data: { viewAsUserId: target!.userId, viewAsStartedAt: now },
  });
  await withOrg(ctx, (tx) =>
    audit(tx, {
      action: "view_as:start",
      entityType: "Membership",
      entityId: membershipId,
      meta: {
        viewedAs: target!.userId,
        viewedAsRole: target!.role,
        maxMinutes: VIEW_AS_MAX_MINUTES,
        sessionId,
      },
    }),
  );
  return {
    name: target!.name,
    role: target!.role,
    endsAt: new Date(now.getTime() + VIEW_AS_MAX_MINUTES * 60_000),
  };
}

export type ViewAsEndReason = "exit" | "expired" | "not_allowed" | "signed_out";

/**
 * Ends a view-as on a session (no-op when there is none) and records view_as:end under the admin.
 * `actor` is the admin's own membership in the practice.
 */
export async function endViewAs(
  sessionId: string,
  actor: { orgId: string; userId: string; role: Role | null; isAdmin?: boolean },
  reason: ViewAsEndReason,
) {
  const row = await db().authSession.findUnique({
    where: { id: sessionId },
    select: { viewAsUserId: true, viewAsStartedAt: true },
  });
  if (!row?.viewAsUserId) return false;
  const cleared = await db().authSession.updateMany({
    where: { id: sessionId, viewAsUserId: row.viewAsUserId },
    data: { viewAsUserId: null, viewAsStartedAt: null },
  });
  if (!cleared.count) return false;
  await withOrg(
    { orgId: actor.orgId, userId: actor.userId, role: actor.role, isAdmin: actor.isAdmin },
    (tx) =>
      audit(tx, {
        action: "view_as:end",
        entityType: "User",
        entityId: row.viewAsUserId,
        meta: {
          viewedAs: row.viewAsUserId,
          reason,
          startedAt: row.viewAsStartedAt?.toISOString() ?? null,
          sessionId,
        },
      }),
  );
  return true;
}

async function practicePlanOf(ctx: OrgCtx): Promise<PracticePlan> {
  const org = await withOrg({ ...ctx, viewAs: undefined }, (tx) =>
    tx.org.findUniqueOrThrow({ where: { id: ctx.orgId }, select: { plan: true } }),
  );
  return org.plan === "solo" ? "solo" : "organization";
}
