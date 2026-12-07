import { audit } from "../audit";
import { db, withOrg, withUser } from "../db";
import { HttpError } from "../log";
import { practicePlan } from "../services/practice-plan";
import { findOpenLinkByHash, LINK_INVALID_MESSAGE } from "./links";

/** The practice is on the Solo plan (one account). Shown only to someone who has already signed in. */
export const SOLO_PRACTICE_FULL =
  "This practice is on the Solo plan, which has one account, so this invite can't be used. Ask the practice to contact Yoma.";

/** v1.0: an account belongs to one practice. Shown only to someone who has already signed in. */
export const ACCOUNT_IN_OTHER_PRACTICE =
  "This account already belongs to another practice, so it can't join this one. Ask the practice to invite a different email address.";

/** A platform curator's account is Yoma staff, never a practice member. Shown only after sign-in. */
export const CURATOR_CANNOT_JOIN =
  "This account is a Yoma support account, so it can't join a practice. Ask the practice to invite a different email address.";

/**
 * Turns an invite into a membership for `userId`, once that person has passed every sign-in step.
 * The invite must still be open and bound to this account's email; it is used exactly once (a
 * conditional update, so two sign-ins racing on one invite cannot both join). Audited as
 * member:invite_accept in the practice's log.
 */
export async function acceptInvite(inviteHash: string, userId: string, now = new Date()) {
  const link = await findOpenLinkByHash(inviteHash, now);
  const user = await db().user.findUnique({
    where: { id: userId },
    select: { email: true, isPlatformCurator: true },
  });
  if (!link || link.kind !== "invite" || !link.role || !user || user.email !== link.email)
    throw new HttpError(410, LINK_INVALID_MESSAGE, undefined, { restart: true });
  if (user.isPlatformCurator) throw new HttpError(409, CURATOR_CANNOT_JOIN, undefined, { restart: true });
  const memberships = await withUser(userId, (tx) =>
    tx.membership.findMany({ where: { userId }, select: { orgId: true } }),
  );
  if (memberships.some((m) => m.orgId !== link.orgId))
    throw new HttpError(409, ACCOUNT_IN_OTHER_PRACTICE, undefined, { restart: true });
  const role = link.role;
  return withOrg({ orgId: link.orgId, userId, role }, async (tx) => {
    // A practice that moved to the Solo plan after inviting has room for no one else.
    if ((await practicePlan(tx, link.orgId)) === "solo")
      throw new HttpError(409, SOLO_PRACTICE_FULL, undefined, { restart: true });
    const used = await tx.accountLink.updateMany({
      where: { id: link.id, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now, userId },
    });
    if (!used.count) throw new HttpError(410, LINK_INVALID_MESSAGE, undefined, { restart: true });
    const existing = await tx.membership.findFirst({ where: { orgId: link.orgId, userId } });
    const m =
      existing ??
      (await tx.membership.create({ data: { orgId: link.orgId, userId, role }, select: { id: true } }));
    await audit(tx, {
      action: "member:invite_accept",
      entityType: "Membership",
      entityId: m.id,
      meta: {
        inviteId: link.id,
        userId,
        role,
        // Whether the person joined with an account they already had (they signed in with it).
        existingAccount: link.userId !== userId,
      },
    });
    return { membershipId: m.id, orgId: link.orgId };
  });
}
