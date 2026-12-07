/**
 * Team members: invites, roles, removal, and getting back in (practice-run sign-in reset, unlock).
 *
 * New members are invited by link, never given a password: the admin never holds a working
 * credential for someone else. The invite row is the practice's pending membership; the membership
 * itself exists only once the invitee has set their password and authenticator (src/lib/auth/
 * invite-accept.ts). Links are delivered by email (src/lib/email); where this deployment sends no
 * email (local, the demo) the creator is shown the link once instead, never in production.
 */
import type { Role } from "@prisma/client";
import { z } from "zod";
import { audit } from "../audit";
import { createLink, linkHours, linkUrl, openLinkWhere, type LinkKind } from "../auth/links";
import { authProvider } from "../auth/local";
import { identifierHash } from "../auth/rate-limit";
import { stepUpCode } from "../auth/session";
import { APP_NAME } from "../brand";
import { ASSIGNABLE_ROLES } from "../access/clients";
import { withOrg, withUser, type OrgCtx, type Tx } from "../db";
import { emailLinkShownToAdmin, emailProvider, EmailNotConfiguredError } from "../email";
import { HttpError } from "../log";
import { requirePermission } from "../permissions";
import { assertOrganizationPlan, SOLO_NO_ADMINS, SOLO_NO_TEAM } from "./practice-plan";

export const MEMBER_ROLES = ["BCBA", "BCaBA", "RBT", "AUTH_COORDINATOR"] as const;

export const NewMemberSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(120),
  name: z.string().trim().min(1).max(80),
  role: z.enum(MEMBER_ROLES),
});

export const STEP_UP_FAILED =
  "That code didn't match. Enter the current 6-digit code from your own authenticator app.";

export const EMAIL_NOT_SET_UP =
  "Email isn't set up for this site yet, so no link was created. Nothing was changed.";

/** What the admin gets back after creating a link: the link itself only where no email is sent. */
export type LinkDelivery = { id: string; link?: string; expiresInHours: number };

const emailHash = (email: string) => identifierHash(email);

async function assertKeepsABcba(tx: Tx, orgId: string, membershipId: string) {
  const bcbas = await tx.membership.findMany({ where: { orgId, role: "BCBA" }, select: { id: true } });
  if (bcbas.length === 1 && bcbas[0]!.id === membershipId)
    throw new HttpError(409, "The practice needs at least one BCBA");
}

async function practiceName(tx: Tx, orgId: string) {
  return (await tx.org.findUniqueOrThrow({ where: { id: orgId }, select: { name: true } })).name;
}

function message(kind: LinkKind, practice: string, url: string, hours: number) {
  if (kind === "invite")
    return {
      subject: `You're invited to ${practice} on ${APP_NAME}`,
      text: [
        `${practice} has invited you to ${APP_NAME}.`,
        `Open this link to choose your password and set up your authenticator app: ${url}`,
        `The link works once and expires in ${hours} hours. If you weren't expecting this, ignore this email.`,
      ].join("\n\n"),
    };
  return {
    subject: `Set up your ${APP_NAME} sign-in again`,
    text: [
      `${practice} reset your ${APP_NAME} sign-in. Your old password and authenticator no longer work.`,
      `Open this link to choose a new password and set up your authenticator app again: ${url}`,
      `The link works once and expires in ${hours} hours. If you didn't ask for this, tell your practice right away.`,
    ].join("\n\n"),
  };
}

/**
 * Emails a new link (inside the caller's transaction: if sending fails, nothing was created) and
 * returns it to the creator only where this deployment sends no real email.
 */
async function deliver(
  tx: Tx,
  input: { kind: LinkKind; orgId: string; to: string; token: string; linkId: string; origin: string },
): Promise<LinkDelivery> {
  const url = linkUrl(input.origin, input.kind, input.token);
  const hours = linkHours(input.kind);
  const provider = emailProvider();
  try {
    await provider.send({
      kind: input.kind,
      to: input.to,
      ...message(input.kind, await practiceName(tx, input.orgId), url, hours),
    });
  } catch (e) {
    if (e instanceof EmailNotConfiguredError) throw new HttpError(503, EMAIL_NOT_SET_UP);
    throw e;
  }
  return {
    id: input.linkId,
    expiresInHours: hours,
    ...(emailLinkShownToAdmin(provider) ? { link: url } : {}),
  };
}

// ---------------------------------------------------------------- invites

/** Invites a new member: an emailed, single-use, expiring link (no password from the admin). */
export async function addMember(
  ctx: OrgCtx,
  input: unknown,
  origin: string,
): Promise<LinkDelivery & { name: string; email: string }> {
  requirePermission(ctx, "org:manage");
  const v = NewMemberSchema.parse(input);
  return withOrg(ctx, async (tx) => {
    await assertOrganizationPlan(tx, ctx.orgId, SOLO_NO_TEAM);
    const existing = await tx.user.findUnique({ where: { email: v.email }, select: { id: true } });
    if (existing) {
      // Only this practice's own team is told apart here. Any other account (one in another
      // practice, a platform curator's) gets an invite like a new person, so the answer never
      // reveals that the email has an account elsewhere. An existing account is never re-keyed:
      // its owner accepts by signing in with their own password and authenticator, and only then
      // learns if it can't join (src/lib/auth/invite-accept.ts).
      const here = await tx.membership.count({ where: { orgId: ctx.orgId, userId: existing.id } });
      if (here) throw new HttpError(409, "That person is already on the team");
    }
    const pending = await tx.accountLink.findFirst({
      where: { orgId: ctx.orgId, kind: "invite", email: v.email, ...openLinkWhere(new Date()) },
      select: { id: true },
    });
    if (pending)
      throw new HttpError(409, "That person already has an invite. Resend it from their ⋯ menu instead.");
    const { link, token } = await createLink(tx, {
      orgId: ctx.orgId,
      kind: "invite",
      email: v.email,
      name: v.name,
      role: v.role,
      createdById: ctx.userId,
    });
    await audit(tx, {
      action: "member:invite",
      entityType: "AccountLink",
      entityId: link.id,
      // Whether the email has an account is not recorded: the practice can read its own audit log.
      meta: { role: v.role, emailHash: emailHash(v.email) },
    });
    const sent = await deliver(tx, {
      kind: "invite",
      orgId: ctx.orgId,
      to: v.email,
      token,
      linkId: link.id,
      origin,
    });
    return { ...sent, name: v.name, email: v.email };
  });
}

async function findInvite(tx: Tx, orgId: string, inviteId: string) {
  const inv = await tx.accountLink.findFirst({
    where: { id: inviteId, orgId, kind: "invite", usedAt: null, revokedAt: null },
  });
  if (!inv) throw new HttpError(404, "Not found");
  return inv;
}

/** A new link for a pending (or expired) invite. The previous link stops working. */
export async function resendInvite(ctx: OrgCtx, inviteId: string, origin: string): Promise<LinkDelivery> {
  requirePermission(ctx, "org:manage");
  return withOrg(ctx, async (tx) => {
    await assertOrganizationPlan(tx, ctx.orgId, SOLO_NO_TEAM);
    const inv = await findInvite(tx, ctx.orgId, inviteId);
    const { link, token, revokedIds } = await createLink(tx, {
      orgId: ctx.orgId,
      kind: "invite",
      email: inv.email,
      name: inv.name,
      role: inv.role,
      createdById: ctx.userId,
    });
    await audit(tx, {
      action: "member:invite_resend",
      entityType: "AccountLink",
      entityId: link.id,
      meta: { previousId: inv.id, revokedIds, role: inv.role, emailHash: emailHash(inv.email) },
    });
    return deliver(tx, { kind: "invite", orgId: ctx.orgId, to: inv.email, token, linkId: link.id, origin });
  });
}

export async function revokeInvite(ctx: OrgCtx, inviteId: string) {
  requirePermission(ctx, "org:manage");
  return withOrg(ctx, async (tx) => {
    const inv = await findInvite(tx, ctx.orgId, inviteId);
    await tx.accountLink.update({ where: { id: inv.id }, data: { revokedAt: new Date() } });
    await audit(tx, {
      action: "member:invite_revoke",
      entityType: "AccountLink",
      entityId: inv.id,
      meta: { role: inv.role, emailHash: emailHash(inv.email) },
    });
  });
}

// ---------------------------------------------------------------- roles and removal

export async function changeMemberRole(ctx: OrgCtx, membershipId: string, role: unknown) {
  requirePermission(ctx, "org:manage");
  const r = z.enum(MEMBER_ROLES).parse(role);
  return withOrg(ctx, async (tx) => {
    await assertOrganizationPlan(tx, ctx.orgId, "On the Solo plan the one account is a BCBA.");
    const m = await staffMember(tx, ctx.orgId, membershipId);
    if (m.userId === ctx.userId) throw new HttpError(409, "You cannot change your own role");
    // Parent accounts are linked to their own child's documents, never staff.
    if (m.role === "PARENT") throw new HttpError(409, "A parent account cannot be given a staff role");
    if (m.role === "BCBA" && r !== "BCBA") await assertKeepsABcba(tx, ctx.orgId, m.id);
    await tx.membership.update({ where: { id: m.id }, data: { role: r } });
    // The person's open sessions carry the old role: sign them out.
    await tx.authSession.deleteMany({ where: { userId: m.userId, orgId: ctx.orgId } });
    await audit(tx, {
      action: "member:role",
      entityType: "Membership",
      entityId: m.id,
      meta: { from: m.role, to: r },
    });
  });
}

/**
 * A member of this practice who is on its team: never a platform curator's account (Yoma support,
 * shown nowhere on the team and changed only by Yoma).
 */
async function staffMember(tx: Tx, orgId: string, membershipId: string) {
  const m = await tx.membership.findFirst({
    where: { id: membershipId, orgId },
    include: { user: { select: { isPlatformCurator: true, name: true } } },
  });
  if (!m) throw new HttpError(404, "Not found");
  if (m.user.isPlatformCurator)
    throw new HttpError(409, "This is a Yoma support account. It is managed by Yoma, not from a practice.");
  return m;
}

/**
 * At least one admin must always remain: refuses taking the admin add-on from the last one. A platform
 * curator's account never counts (it is hidden from the team and has no admin powers in a practice).
 *
 * The practice's admin memberships are locked first (FOR UPDATE, in id order), so two admins taking
 * the add-on from each other at the same moment are serialized: the second waits for the first to
 * commit, then sees it and is refused. A plain count at READ COMMITTED would let both pass.
 */
async function assertKeepsAnAdmin(tx: Tx, orgId: string, membershipId: string, message: string) {
  const admins = await tx.$queryRaw<{ id: string; curator: boolean }[]>`
    SELECT m.id::text AS id, u."isPlatformCurator" AS curator
    FROM "membership" m JOIN "user" u ON u.id = m."userId"
    WHERE m.org_id = ${orgId}::uuid AND m."isAdmin"
    ORDER BY m.id
    FOR UPDATE OF m`;
  if (!admins.some((a) => a.id !== membershipId && !a.curator)) throw new HttpError(409, message);
}

export const LAST_ADMIN_MESSAGE = "The practice needs at least one admin. Make someone else an admin first.";

/**
 * Turns the admin add-on on or off for a member (Organization plan; any staff role, never a parent).
 * The last admin keeps it. Audited as member:admin. The change applies on the person's next request;
 * a "view as" they have on ends then.
 */
export async function setMemberAdmin(ctx: OrgCtx, membershipId: string, isAdmin: unknown) {
  requirePermission(ctx, "org:manage");
  const on = z.boolean().parse(isAdmin);
  return withOrg(ctx, async (tx) => {
    await assertOrganizationPlan(tx, ctx.orgId, SOLO_NO_ADMINS);
    const m = await staffMember(tx, ctx.orgId, membershipId);
    if (m.role === "PARENT") throw new HttpError(409, "A parent account cannot be an admin");
    if (m.isAdmin === on) return { isAdmin: on, changed: false };
    if (!on)
      await assertKeepsAnAdmin(
        tx,
        ctx.orgId,
        m.id,
        m.userId === ctx.userId ? `You're the last admin. ${LAST_ADMIN_MESSAGE}` : LAST_ADMIN_MESSAGE,
      );
    await tx.membership.update({ where: { id: m.id }, data: { isAdmin: on } });
    await audit(tx, {
      action: "member:admin",
      entityType: "Membership",
      entityId: m.id,
      meta: { userId: m.userId, role: m.role, from: m.isAdmin, to: on },
    });
    return { isAdmin: on, changed: true };
  });
}

export const RemoveMemberInput = z
  .object({
    /** clientId -> the member who takes this person's place on that client's care team (null: later). */
    reassign: z.record(z.uuid(), z.uuid().nullable()).default({}),
  })
  .strict();

/** The clients a member is assigned to, and who could take each over, for the removal dialog. */
export async function memberCaseload(ctx: OrgCtx, membershipId: string) {
  requirePermission(ctx, "org:manage");
  return withOrg(ctx, async (tx) => {
    const m = await staffMember(tx, ctx.orgId, membershipId);
    const rows = await tx.clientAssignment.findMany({
      where: { membershipId: m.id },
      include: { client: { select: { id: true, firstName: true, lastName: true, preferredName: true } } },
    });
    const others = await tx.membership.findMany({
      where: {
        orgId: ctx.orgId,
        id: { not: m.id },
        role: { in: [...ASSIGNABLE_ROLES] },
        user: { isPlatformCurator: false },
      },
      include: { user: { select: { name: true } } },
    });
    return {
      name: m.user.name,
      clients: rows
        .map((r) => ({
          clientId: r.clientId,
          name: `${r.client.preferredName || r.client.firstName} ${r.client.lastName}`,
          caseRole: r.caseRole,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      candidates: others
        .map((o) => ({ membershipId: o.id, name: o.user.name, role: o.role }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  });
}

/**
 * Removes a member (no reason asked). Their care-team places can each go to another member (same
 * case role) or be left for later; a client left with no care team shows "Needs a care team" to the
 * admins. Every session of theirs ends now, and a "view as" of them ends too. Their past work stays
 * attributed to them (records keep their user id). The last admin and the last BCBA stay.
 */
export async function removeMember(ctx: OrgCtx, membershipId: string, input: unknown = {}) {
  requirePermission(ctx, "org:manage");
  const { reassign } = RemoveMemberInput.parse(input ?? {});
  return withOrg(ctx, async (tx) => {
    const m = await staffMember(tx, ctx.orgId, membershipId);
    if (m.userId === ctx.userId) throw new HttpError(409, "You cannot remove yourself");
    await assertKeepsABcba(tx, ctx.orgId, m.id);
    if (m.isAdmin) await assertKeepsAnAdmin(tx, ctx.orgId, m.id, LAST_ADMIN_MESSAGE);
    const places = await tx.clientAssignment.findMany({ where: { membershipId: m.id } });
    const unknown = Object.keys(reassign).filter((c) => !places.some((p) => p.clientId === c));
    if (unknown.length) throw new HttpError(422, "A client in the list isn't on this person's caseload.");
    // Who takes over each client, checked before anything changes.
    const takers = new Map<string, { id: string; role: (typeof ASSIGNABLE_ROLES)[number] }>();
    for (const to of new Set(Object.values(reassign).filter((x): x is string => !!x))) {
      if (to === m.id) throw new HttpError(422, "Choose someone other than the person being removed.");
      const t = await tx.membership.findFirst({
        where: { id: to, orgId: ctx.orgId, user: { isPlatformCurator: false } },
        select: { id: true, role: true },
      });
      if (!t || !ASSIGNABLE_ROLES.includes(t.role))
        throw new HttpError(422, "Only staff of this practice can take over a client.");
      takers.set(to, t as { id: string; role: (typeof ASSIGNABLE_ROLES)[number] });
    }
    const reassigned: { clientId: string; to: string; assignmentId: string }[] = [];
    for (const p of places) {
      const to = reassign[p.clientId];
      if (!to) continue;
      if (await tx.clientAssignment.count({ where: { clientId: p.clientId, membershipId: to } })) continue;
      const row = await tx.clientAssignment.create({
        data: {
          orgId: ctx.orgId,
          clientId: p.clientId,
          membershipId: to,
          caseRole: p.caseRole,
          assignedById: ctx.userId,
        },
        select: { id: true },
      });
      reassigned.push({ clientId: p.clientId, to, assignmentId: row.id });
      await audit(tx, {
        action: "client_assignment:create",
        entityType: "ClientAssignment",
        entityId: row.id,
        meta: {
          clientId: p.clientId,
          membershipId: to,
          memberRole: takers.get(to)!.role,
          caseRole: p.caseRole,
          reassignedFrom: m.id,
        },
      });
    }
    // Their care-team places go with the membership (deleted here, so the audit hook records them).
    await tx.clientAssignment.deleteMany({ where: { membershipId: m.id } });
    await tx.membership.delete({ where: { id: m.id } });
    const sessions = await tx.authSession.deleteMany({ where: { userId: m.userId, orgId: ctx.orgId } });
    // An admin viewing the app as them stops now.
    await tx.authSession.updateMany({
      where: { orgId: ctx.orgId, viewAsUserId: m.userId },
      data: { viewAsUserId: null, viewAsStartedAt: null },
    });
    // A recovery link this practice issued stops working with the membership.
    await tx.accountLink.updateMany({
      where: { orgId: ctx.orgId, userId: m.userId, kind: "recovery", usedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const left = places.filter((p) => !reassign[p.clientId]).map((p) => p.clientId);
    await audit(tx, {
      action: "member:remove",
      entityType: "Membership",
      entityId: m.id,
      meta: {
        role: m.role,
        userId: m.userId,
        wasAdmin: m.isAdmin,
        sessionsEnded: sessions.count,
        clientIds: places.map((p) => p.clientId),
        reassigned: reassigned.map((r) => ({ clientId: r.clientId, to: r.to })),
        leftForLater: left,
      },
    });
    return { reassigned: reassigned.length, leftForLater: left.length };
  });
}

// ---------------------------------------------------------------- getting back in

export const ResetSignInSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Enter the 6-digit code from your authenticator app"),
});

/**
 * Who may have their sign-in reset by this practice, or why not. The practice's only BCBA cannot
 * (no one else could approve it: that is the operator path, scripts/recover-account.ts), nor can
 * the person resetting, a platform curator, or an account that also belongs to another practice.
 */
async function resetTarget(tx: Tx, ctx: OrgCtx, membershipId: string) {
  const m = await tx.membership.findFirst({
    where: { id: membershipId, orgId: ctx.orgId },
    include: { user: { select: { id: true, email: true, isPlatformCurator: true } } },
  });
  if (!m) throw new HttpError(404, "Not found");
  if (m.userId === ctx.userId)
    throw new HttpError(409, "You can't reset your own sign-in. Ask another BCBA, or Yoma support.");
  if (m.role === "BCBA") {
    const bcbas = await tx.membership.count({ where: { orgId: ctx.orgId, role: "BCBA" } });
    if (bcbas <= 1)
      throw new HttpError(
        409,
        "The practice's only BCBA can't be reset from here. Yoma support can do it after checking who is asking.",
      );
  }
  if (m.user.isPlatformCurator)
    throw new HttpError(409, "This account is reset by Yoma support, not from a practice.");
  const elsewhere = await withUser(m.userId, (u) =>
    u.membership.count({ where: { userId: m.userId, orgId: { not: ctx.orgId } } }),
  );
  if (elsewhere) throw new HttpError(409, "This account also belongs to another practice. Ask Yoma support.");
  return m;
}

/**
 * A BCBA resets another member's sign-in (lost phone, forgotten password). The BCBA confirms with
 * their own current authenticator code first. Then the member's password and authenticator stop
 * working, every session they have ends, and they get a recovery link (24 hours, single use) to set
 * both again. Audited as member:signin_reset.
 */
export async function resetMemberSignIn(
  ctx: OrgCtx,
  membershipId: string,
  input: unknown,
  origin: string,
): Promise<LinkDelivery> {
  requirePermission(ctx, "org:manage");
  if (ctx.role !== "BCBA" || !ctx.userId) throw new HttpError(403, "Only a BCBA can reset a sign-in");
  const { code } = ResetSignInSchema.parse(input);
  // Checked before the code, so a refusal does not cost the BCBA an attempt.
  await withOrg(ctx, (tx) => resetTarget(tx, ctx, membershipId));
  if (!(await stepUpCode(ctx.userId, code))) throw new HttpError(403, STEP_UP_FAILED);
  return withOrg(ctx, async (tx) => {
    const m = await resetTarget(tx, ctx, membershipId);
    // In this transaction, so a failed link or email undoes the whole reset. Credentials first, then
    // sessions: a sign-in with the old password in between cannot leave a session behind.
    await authProvider().clearCredentials(m.userId, tx);
    const sessions = await tx.authSession.deleteMany({ where: { userId: m.userId } });
    const { link, token, revokedIds } = await createLink(tx, {
      orgId: ctx.orgId,
      kind: "recovery",
      email: m.user.email,
      userId: m.userId,
      createdById: ctx.userId,
    });
    await audit(tx, {
      action: "member:signin_reset",
      entityType: "Membership",
      entityId: m.id,
      meta: {
        userId: m.userId,
        role: m.role,
        linkId: link.id,
        revokedLinkIds: revokedIds,
        sessionsEnded: sessions.count,
        stepUp: true,
      },
    });
    return deliver(tx, {
      kind: "recovery",
      orgId: ctx.orgId,
      to: m.user.email,
      token,
      linkId: link.id,
      origin,
    });
  });
}

/** Ends a member's lockout early (they still need their password and authenticator). */
export async function unlockMember(ctx: OrgCtx, membershipId: string, now = new Date()) {
  requirePermission(ctx, "org:manage");
  return withOrg(ctx, async (tx) => {
    const m = await tx.membership.findFirst({
      where: { id: membershipId, orgId: ctx.orgId },
      include: { user: { select: { lockedUntil: true } } },
    });
    if (!m) throw new HttpError(404, "Not found");
    // Wrong step-up codes count toward your own lockout: unlocking yourself would undo that limit.
    if (m.userId === ctx.userId)
      throw new HttpError(409, "You can't unlock your own sign-in. Ask another BCBA, or wait for it to end.");
    if (!m.user.lockedUntil || m.user.lockedUntil <= now)
      throw new HttpError(409, "This person's sign-in is not locked");
    await tx.user.update({
      where: { id: m.userId },
      data: { lockedUntil: null, failedLoginCount: 0, lockoutCount: 0 },
    });
    await audit(tx, {
      action: "member:unlock",
      entityType: "Membership",
      entityId: m.id,
      meta: { userId: m.userId, lockedUntil: m.user.lockedUntil.toISOString() },
    });
  });
}

// ---------------------------------------------------------------- the team list

export type TeamMember = {
  id: string;
  userId: string;
  role: Role;
  /** The admin add-on. */
  isAdmin: boolean;
  name: string;
  email: string;
  mfaEnabled: boolean;
  /** Locked out right now (too many wrong passwords or codes). */
  locked: boolean;
  /** Waiting on a recovery link this practice sent. */
  recoveryPending: boolean;
};

export type PendingInvite = {
  id: string;
  name: string;
  email: string;
  role: Role;
  expiresAt: Date;
  expired: boolean;
};

export async function teamList(
  tx: Tx,
  orgId: string,
  now = new Date(),
): Promise<{ members: TeamMember[]; invites: PendingInvite[] }> {
  // RLS also shows the caller's own memberships elsewhere (for sign-in): scope to this practice.
  // Platform curators (Yoma support) are not the practice's team: never listed or editable here.
  const members = await tx.membership.findMany({
    where: { orgId, user: { isPlatformCurator: false } },
    include: { user: true },
    orderBy: { role: "asc" },
  });
  const links = await tx.accountLink.findMany({
    where: { orgId, usedAt: null, revokedAt: null },
    orderBy: { createdAt: "asc" },
  });
  const recovering = new Set(
    links.filter((l) => l.kind === "recovery" && l.expiresAt > now).map((l) => l.userId),
  );
  return {
    members: members.map((m) => ({
      id: m.id,
      userId: m.userId,
      role: m.role,
      isAdmin: m.isAdmin,
      name: m.user.name,
      email: m.user.email,
      mfaEnabled: m.user.mfaEnabled,
      locked: !!m.user.lockedUntil && m.user.lockedUntil > now,
      recoveryPending: recovering.has(m.userId),
    })),
    invites: links
      .filter((l) => l.kind === "invite")
      .map((l) => ({
        id: l.id,
        name: l.name ?? "",
        email: l.email,
        role: l.role!,
        expiresAt: l.expiresAt,
        expired: l.expiresAt <= now,
      })),
  };
}
