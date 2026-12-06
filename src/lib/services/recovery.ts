/**
 * Operator (break-glass) account recovery, for when no one at the practice can reset a member's
 * sign-in: typically the practice's only BCBA has lost their phone. Run by a Yoma operator with
 * database access through scripts/recover-account.ts, after checking the person's identity out of
 * band (docs/HIPAA_DEPLOYMENT.md section 8). It does what a practice reset does (password and
 * authenticator stop working, every session ends, a 24-hour single-use recovery link), but the link
 * goes to the operator's terminal once, for delivery to the verified person, and nowhere else.
 * Audited as recovery:operator with the ticket and reason; the practice's other BCBAs are told.
 */
import { z } from "zod";
import { audit } from "../audit";
import { createLink, linkUrl } from "../auth/links";
import { authProvider } from "../auth/local";
import { APP_NAME } from "../brand";
import { db, withOrg, withUser } from "../db";
import { emailProvider } from "../email";
import { looksLikePhiInNote } from "../rules-watch/text";

export const OperatorRecoverySchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  /** The support ticket the request came in on. */
  ticket: z
    .string()
    .trim()
    .regex(
      /^[A-Za-z0-9][A-Za-z0-9._#:/-]{1,63}$/,
      "Give the support ticket reference (letters, digits, - _ . # : /)",
    ),
  /** Why, and how the person's identity was checked. Never client information. */
  reason: z
    .string()
    .trim()
    .min(10, "Say why, and how the person's identity was checked (at least 10 characters)")
    .max(500)
    .refine(
      (r) => !looksLikePhiInNote(r),
      "The reason looks like it holds client information: leave that out",
    ),
  /** Who ran it (cli:<os user>). */
  operator: z.string().trim().min(1).max(80),
});

export type OperatorRecoveryResult = {
  link: string;
  userId: string;
  orgId: string;
  expiresAt: Date;
  /** Other BCBAs at the practice who were emailed a notice. */
  notified: number;
  /** BCBAs whose notice could not be sent (email not set up): tell them another way. */
  notifyFailed: number;
};

export class OperatorRecoveryError extends Error {
  name = "OperatorRecoveryError";
}

export async function operatorRecovery(
  input: unknown,
  origin: string,
  now = new Date(),
): Promise<OperatorRecoveryResult> {
  const v = OperatorRecoverySchema.parse(input);
  const user = await db().user.findUnique({ where: { email: v.email }, select: { id: true, name: true } });
  if (!user) throw new OperatorRecoveryError("No account has that email");
  const memberships = await withUser(user.id, (tx) =>
    tx.membership.findMany({ where: { userId: user.id }, select: { id: true, orgId: true, role: true } }),
  );
  if (memberships.length !== 1)
    throw new OperatorRecoveryError(
      memberships.length
        ? "This account belongs to more than one practice; recover it per practice by hand"
        : "This account belongs to no practice: there is nothing to recover it into (invite it instead)",
    );
  const m = memberships[0]!;
  const ctx = { orgId: m.orgId, userId: null, role: null };
  const done = await withOrg(ctx, async (tx) => {
    // In this transaction (a later failure undoes it all), credentials before sessions.
    await authProvider().clearCredentials(user.id, tx);
    const sessions = await tx.authSession.deleteMany({ where: { userId: user.id } });
    const { link, token, revokedIds } = await createLink(tx, {
      orgId: m.orgId,
      kind: "recovery",
      email: v.email,
      userId: user.id,
      createdById: null,
      now,
    });
    await audit(tx, {
      action: "recovery:operator",
      entityType: "Membership",
      entityId: m.id,
      userId: null,
      meta: {
        userId: user.id,
        role: m.role,
        ticket: v.ticket,
        reason: v.reason,
        operator: v.operator,
        linkId: link.id,
        revokedLinkIds: revokedIds,
        sessionsEnded: sessions.count,
      },
    });
    const practice = (await tx.org.findUniqueOrThrow({ where: { id: m.orgId }, select: { name: true } }))
      .name;
    const others = await tx.membership.findMany({
      where: { orgId: m.orgId, role: "BCBA", userId: { not: user.id } },
      include: { user: { select: { email: true } } },
    });
    return { link, token, practice, others, linkId: link.id };
  });
  // Notices go out after the reset is committed; one that fails does not undo it.
  let notified = 0;
  let notifyFailed = 0;
  const provider = emailProvider();
  for (const o of done.others) {
    try {
      await provider.send({
        kind: "recovery_notice",
        to: o.user.email,
        subject: `${APP_NAME}: a team member's sign-in was reset by ${APP_NAME} support`,
        text: [
          `${APP_NAME} support reset the sign-in of ${user.name} (${m.role}) at ${done.practice}, under support ticket ${v.ticket}.`,
          `Their old password and authenticator no longer work; they will set new ones from a one-time link.`,
          `If your practice did not ask for this, contact ${APP_NAME} support right away. The reset is in your practice's audit log.`,
        ].join("\n\n"),
      });
      notified++;
    } catch {
      notifyFailed++;
    }
  }
  if (done.others.length)
    await withOrg(ctx, (tx) =>
      audit(tx, {
        action: "recovery:operator_notice",
        entityType: "Membership",
        entityId: m.id,
        userId: null,
        meta: { linkId: done.linkId, notified, notifyFailed },
      }),
    );
  return {
    link: linkUrl(origin, "recovery", done.token),
    userId: user.id,
    orgId: m.orgId,
    expiresAt: done.link.expiresAt,
    notified,
    notifyFailed,
  };
}

/** Command-line arguments: --email, --ticket, --reason (all required). */
export function parseRecoverArgs(argv: string[]): { email: string; ticket: string; reason: string } {
  const get = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const email = get("--email");
  const ticket = get("--ticket");
  const reason = get("--reason");
  if (!email || !ticket || !reason)
    throw new OperatorRecoveryError(
      'Usage: pnpm recover:account --email <email> --ticket <support ticket> --reason "<why, and how identity was checked>"',
    );
  return { email, ticket, reason };
}
