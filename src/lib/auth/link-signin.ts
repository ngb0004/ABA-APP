/**
 * Opening an invite or recovery link: the first sign-in step for someone with no session.
 *
 * Invite, new email: the person chooses their password (the account is created and claims the
 * invite), then sets up their authenticator; the membership is created once that passes.
 * Invite, email that already has an account: nothing about that account changes. The person signs
 * in with their existing password and authenticator (lockout and audit as at the sign-in page), and
 * only then joins the practice.
 * Recovery: the person chooses a new password (the link is used up here), then sets up a new
 * authenticator; their practice reset both.
 */
import type { AccountLink } from "@prisma/client";
import { Prisma } from "@prisma/client";
import { audit } from "../audit";
import { db, withOrg, withUser } from "../db";
import { HttpError } from "../log";
import { ACCOUNT_IN_OTHER_PRACTICE, CURATOR_CANNOT_JOIN } from "./invite-accept";
import { findOpenLink, LINK_INVALID_MESSAGE, type LinkKind } from "./links";
import { authProvider } from "./local";
import {
  attachPendingInvite,
  createPreMfaSession,
  loginWithPassword,
  logout,
  NewPasswordSchema,
} from "./session";

export type LinkView = {
  kind: LinkKind;
  practiceName: string;
  email: string;
  /** Invite to an email that already has an account: the person signs in with it instead. */
  existingAccount: boolean;
  expiresAt: Date;
};

const invalid = () => new HttpError(410, LINK_INVALID_MESSAGE);

async function practiceName(orgId: string) {
  const org = await withOrg({ orgId, userId: null, role: null }, (tx) =>
    tx.org.findUnique({ where: { id: orgId }, select: { name: true } }),
  );
  return org?.name ?? "your practice";
}

/** Recovery links are for current members only: someone removed since then cannot use one. */
async function stillMember(link: AccountLink) {
  if (!link.userId) return null;
  return withUser(link.userId, (tx) =>
    tx.membership.findFirst({ where: { userId: link.userId!, orgId: link.orgId }, select: { role: true } }),
  );
}

/** What the link page shows, or null for any link that cannot be used (one generic message). */
export async function describeLink(
  token: unknown,
  kind: LinkKind,
  now = new Date(),
): Promise<LinkView | null> {
  const link = await findOpenLink(token, now);
  if (!link || link.kind !== kind) return null;
  if (kind === "recovery" && !(await stillMember(link))) return null;
  const existing =
    kind === "invite"
      ? await db().user.findUnique({ where: { email: link.email }, select: { id: true } })
      : null;
  return {
    kind,
    practiceName: await practiceName(link.orgId),
    email: link.email,
    // An account the invite itself created (password chosen, authenticator not yet) counts too:
    // whoever opens the link again must know that password.
    existingAccount: !!existing,
    expiresAt: link.expiresAt,
  };
}

export type LinkStart = { token: string; mfaEnabled: boolean };

/**
 * First step from a link. Returns a pre-MFA sign-in (set it as the session cookie), or null when an
 * existing account's password was wrong (counted toward its lockout, like the sign-in page).
 * Throws 410 with the generic message for a link that cannot be used.
 */
export async function startFromLink(
  token: unknown,
  kind: LinkKind,
  password: string,
  now = new Date(),
): Promise<LinkStart | null> {
  const link = await findOpenLink(token, now);
  if (!link || link.kind !== kind) throw invalid();
  return kind === "invite" ? startInvite(link, password) : startRecovery(link, password, now);
}

async function startInvite(link: AccountLink, password: string): Promise<LinkStart | null> {
  const existing = await db().user.findUnique({ where: { email: link.email }, select: { id: true } });
  if (existing) {
    // Never re-key an existing account from an invite: its owner proves it the usual way.
    const r = await loginWithPassword(link.email, password);
    if (!r) return null;
    // Told only now, after the password: the invite itself never revealed the account elsewhere.
    const curator = await db().user.findUniqueOrThrow({
      where: { id: r.userId },
      select: { isPlatformCurator: true },
    });
    if (curator.isPlatformCurator) {
      await logout(r.token);
      throw new HttpError(409, CURATOR_CANNOT_JOIN);
    }
    const others = await withUser(r.userId, (tx) =>
      tx.membership.count({ where: { userId: r.userId, orgId: { not: link.orgId } } }),
    );
    if (others) {
      await logout(r.token);
      throw new HttpError(409, ACCOUNT_IN_OTHER_PRACTICE);
    }
    await attachPendingInvite(r.token, link.tokenHash);
    return { token: r.token, mfaEnabled: r.mfaEnabled };
  }
  const pw = NewPasswordSchema.parse(password);
  let userId: string;
  try {
    ({ userId } = await authProvider().createUser({
      email: link.email,
      name: link.name ?? "",
      password: pw,
    }));
  } catch (e) {
    // Someone created this account a moment ago (the same link, twice): they sign in with it instead.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw invalid();
    throw e;
  }
  // The invite remembers which account it created, so the audit row can tell new from existing.
  await withOrg({ orgId: link.orgId, userId, role: null }, (tx) =>
    tx.accountLink.updateMany({ where: { id: link.id, usedAt: null }, data: { userId } }),
  );
  return {
    token: await createPreMfaSession(userId, { pendingInviteHash: link.tokenHash }),
    mfaEnabled: false,
  };
}

async function startRecovery(link: AccountLink, password: string, now: Date): Promise<LinkStart> {
  const pw = NewPasswordSchema.parse(password);
  const m = await stillMember(link);
  if (!m || !link.userId) throw invalid();
  const userId = link.userId;
  await withOrg({ orgId: link.orgId, userId, role: m.role }, async (tx) => {
    const used = await tx.accountLink.updateMany({
      where: { id: link.id, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (!used.count) throw invalid();
    await audit(tx, {
      action: "recovery:accept",
      entityType: "User",
      entityId: userId,
      meta: { linkId: link.id },
    });
  });
  await authProvider().setPassword(userId, pw);
  // Any sign-in started before the recovery ends.
  await db().authSession.deleteMany({ where: { userId } });
  const u = await db().user.findUniqueOrThrow({ where: { id: userId }, select: { mfaEnabled: true } });
  return { token: await createPreMfaSession(userId), mfaEnabled: u.mfaEnabled };
}
