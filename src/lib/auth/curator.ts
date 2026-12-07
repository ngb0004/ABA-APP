/**
 * Platform curators: Yoma staff who keep the payor rule library correct (verify rules
 * against the official documents, review problem reports). This is not an org role.
 * The flag is set only by scripts/set-curator.ts, connected as the table owner: a trigger
 * rejects the app role changing it (see the curator_and_rule_reports migration).
 */
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { db, withOrg, type OrgCtx, type Tx } from "../db";
import { HttpError } from "../log";

export const CURATOR_ONLY_MESSAGE =
  'Only Yoma\'s rule reviewers can do this. Use "Report a problem" if a rule looks wrong.';

/** True when the signed-in user is a platform curator. Read fresh from the user row, never from a cookie. */
export async function isPlatformCurator(ctx: Pick<OrgCtx, "userId">): Promise<boolean> {
  if (!ctx.userId) return false;
  const u = await db().user.findUnique({ where: { id: ctx.userId }, select: { isPlatformCurator: true } });
  return !!u?.isPlatformCurator;
}

/** 403 unless the signed-in user is a platform curator. Org role checks still apply on top. */
export async function requireCurator(ctx: Pick<OrgCtx, "userId">): Promise<void> {
  if (!(await isPlatformCurator(ctx))) throw new HttpError(403, CURATOR_ONLY_MESSAGE);
}

/**
 * Curation is done once for every practice: each org keeps its own copy of the library, so a
 * curator's verification, revocation, upload, or report review runs in every org's own RLS scope
 * (its tables, its audit log), as the curator. Org ids come from the narrow app_org_ids() helper,
 * as for the scheduled source watcher. Call only after requireCurator. The signed-in org comes first.
 */
export async function forEachOrg<T>(
  ctx: OrgCtx,
  fn: (tx: Tx, orgId: string) => Promise<T>,
  opts: { skipOwn?: boolean } = {},
): Promise<T[]> {
  const rows = await db().$queryRaw<{ id: string }[]>`SELECT app_org_ids() AS id`;
  const others = rows.map((r) => r.id).filter((id) => id !== ctx.orgId);
  const ids = opts.skipOwn ? others : [ctx.orgId, ...others];
  const out: T[] = [];
  for (const orgId of ids) out.push(await withOrg({ ...ctx, orgId }, (tx) => fn(tx, orgId)));
  return out;
}

const Email = z.string().trim().toLowerCase().email().max(254);

export type SetCuratorResult = {
  userId: string;
  email: string;
  isPlatformCurator: boolean;
  changed: boolean;
};

/**
 * Grant or revoke the curator flag for one account, and audit-log the change. `owner` must be
 * a client connected as the table owner (DIRECT_DATABASE_URL); the database rejects the app role.
 * The audit row is org-less (a platform event) and holds the user id only, never the email.
 */
export async function setPlatformCurator(
  owner: Pick<PrismaClient, "$transaction">,
  emailInput: string,
  grant: boolean,
  actor = "cli",
): Promise<SetCuratorResult> {
  const email = Email.parse(emailInput);
  return owner.$transaction(async (tx) => {
    const user = await tx.user.findUnique({
      where: { email },
      select: { id: true, isPlatformCurator: true },
    });
    if (!user) throw new HttpError(404, "No account with that email");
    const changed = user.isPlatformCurator !== grant;
    // A curator is never a practice admin (hidden from the team, changed only by Yoma): granting the
    // flag takes the admin add-on off the account's memberships, refused where it is a practice's
    // last admin. membership forces RLS even for the owner, so each practice is scoped in turn.
    const adminOf: string[] = [];
    if (changed && grant) {
      await tx.$queryRaw`SELECT set_config('app.current_user', ${user.id}, true)`;
      const rows = await tx.$queryRaw<{ id: string; org_id: string }[]>`
        SELECT id::text AS id, org_id::text AS org_id FROM "membership"
        WHERE "userId" = ${user.id}::uuid AND "isAdmin"`;
      for (const r of rows) {
        await tx.$queryRaw`SELECT set_config('app.current_org', ${r.org_id}, true)`;
        const others = await tx.$queryRaw<{ id: string }[]>`
          SELECT m.id::text AS id FROM "membership" m JOIN "user" u ON u.id = m."userId"
          WHERE m.org_id = ${r.org_id}::uuid AND m."isAdmin" AND m.id <> ${r.id}::uuid
            AND NOT u."isPlatformCurator"
          ORDER BY m.id FOR UPDATE OF m`;
        if (!others.length)
          throw new HttpError(
            409,
            "This account is the last admin of a practice. Make someone else an admin there first.",
          );
        await tx.$executeRaw`UPDATE "membership" SET "isAdmin" = false WHERE id = ${r.id}::uuid`;
        await tx.auditEvent.createMany({
          data: {
            orgId: r.org_id,
            userId: null,
            action: "member:admin",
            entityType: "Membership",
            entityId: r.id,
            meta: {
              userId: user.id,
              from: true,
              to: false,
              reason: "platform_curator",
              actor: actor.slice(0, 64),
            },
          },
        });
        adminOf.push(r.org_id);
      }
      await tx.$queryRaw`SELECT set_config('app.current_org', '', true)`;
    }
    if (changed) await tx.user.update({ where: { id: user.id }, data: { isPlatformCurator: grant } });
    await tx.auditEvent.createMany({
      data: {
        orgId: null,
        userId: null,
        action: grant ? "curator:grant" : "curator:revoke",
        entityType: "User",
        entityId: user.id,
        meta: {
          changed,
          actor: actor.slice(0, 64),
          ...(adminOf.length ? { adminRemoved: adminOf.length } : {}),
        },
      },
    });
    return { userId: user.id, email, isPlatformCurator: grant, changed };
  });
}

/** Parses `set-curator <email> [--revoke]`. */
export function parseSetCuratorArgs(argv: string[]): { email: string; grant: boolean } {
  const flags = argv.filter((a) => a.startsWith("--"));
  const rest = argv.filter((a) => !a.startsWith("--"));
  const unknown = flags.filter((f) => f !== "--revoke");
  if (unknown.length) throw new Error(`Unknown option ${unknown[0]}`);
  if (rest.length !== 1) throw new Error("Usage: pnpm curator:set <email> [--revoke]");
  return { email: Email.parse(rest[0]), grant: !flags.includes("--revoke") };
}
