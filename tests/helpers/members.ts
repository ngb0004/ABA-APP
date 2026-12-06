import type { Role } from "@prisma/client";
import { authenticator } from "otplib";
import { startFromLink } from "@/lib/auth/link-signin";
import { confirmMfaEnrollment, startMfaEnrollment } from "@/lib/auth/session";
import { db, withOrg, withUser, type OrgCtx } from "@/lib/db";
import { addMember } from "@/lib/services/members";

export const ORIGIN = "http://localhost:3000";
/** The password every member joined through joinedMember() chose. */
export const JOIN_PASSWORD = "my-own-password-123";
/** Authenticator secrets of members joined through joinedMember(), by email. */
export const joinedSecrets = new Map<string, string>();

export const tokenOf = (link: string | undefined) => link!.split("/").pop()!;

/** Deletes a test account (memberships in every practice, sessions, the user). */
export async function deleteAccount(email: string) {
  const u = await db().user.findUnique({ where: { email } });
  if (!u) return;
  const ms = await withUser(u.id, (tx) => tx.membership.findMany({ where: { userId: u.id } }));
  for (const m of ms)
    await withOrg({ orgId: m.orgId, userId: null, role: null }, (tx) =>
      tx.membership.deleteMany({ where: { id: m.id } }),
    );
  await db().authSession.deleteMany({ where: { userId: u.id } });
  await db().user.delete({ where: { id: u.id } });
}

/** Invites a new person and accepts as them (password, authenticator): a full member. */
export async function joinedMember(ctx: OrgCtx, email: string, name: string, role: Role) {
  await deleteAccount(email);
  const inv = await addMember(ctx, { email, name, role }, ORIGIN);
  const start = await startFromLink(tokenOf(inv.link), "invite", JOIN_PASSWORD);
  const en = await startMfaEnrollment(start!.token);
  const signedIn = await confirmMfaEnrollment(start!.token, authenticator.generate(en!.secret));
  joinedSecrets.set(email, en!.secret);
  const m = await withOrg(ctx, (tx) =>
    tx.membership.findFirstOrThrow({ where: { orgId: ctx.orgId, userId: signedIn!.userId } }),
  );
  return { ...m, sessionToken: signedIn!.token, secret: en!.secret };
}
