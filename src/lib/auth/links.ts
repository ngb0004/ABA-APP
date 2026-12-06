/**
 * Invite and account-recovery links: a random 32-byte token, single use, expiring, bound to one
 * email and practice (and, for an invite, a role). Only the token's keyed hash is stored
 * (HMAC-SHA-256 with the server secret as pepper), so a database copy holds no working link.
 * Creating a new link of the same kind for the same person revokes the earlier one.
 */
import type { AccountLink, Role } from "@prisma/client";
import { createHmac, randomBytes } from "node:crypto";
import { z } from "zod";
import { withLinkHash, type Tx } from "../db";
import { env } from "../env";

export type LinkKind = "invite" | "recovery";

/** The one answer for an unknown, expired, used or revoked link. It never says which. */
export const LINK_INVALID_MESSAGE =
  "This link is not valid. It may have expired or already been used. Ask your practice for a new one.";

/** Tokens are 32 random bytes, base64url (43 characters). */
export const LinkTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export function linkTokenHash(token: string): string {
  return createHmac("sha256", env().SESSION_SECRET).update(`link:${token}`).digest("hex");
}

export function newLinkToken(): string {
  return randomBytes(32).toString("base64url");
}

export function linkHours(kind: LinkKind): number {
  const e = env();
  return kind === "invite" ? e.INVITE_LINK_HOURS : e.RECOVERY_LINK_HOURS;
}

/** The address the person opens: /invite/<token> or /recover/<token>. */
export function linkUrl(origin: string, kind: LinkKind, token: string): string {
  return `${origin.replace(/\/+$/, "")}/${kind === "invite" ? "invite" : "recover"}/${token}`;
}

/**
 * The origin used in links: APP_URL when set (always in production, see src/lib/env.ts), else the
 * request's own origin (local development, the demo).
 */
export function linkOrigin(req: Request): string {
  const configured = env().APP_URL;
  if (configured) return configured;
  const u = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? u.host;
  const proto = req.headers.get("x-forwarded-proto") ?? u.protocol.replace(/:$/, "");
  return `${proto}://${host}`;
}

/** Links that can still be used: not used, not revoked, not expired. */
export const openLinkWhere = (now: Date) => ({ usedAt: null, revokedAt: null, expiresAt: { gt: now } });

/**
 * Creates a link inside the practice's scope (tx from withOrg), revoking the person's earlier open
 * links of the same kind first. Returns the token: the only time it exists outside the email.
 */
export async function createLink(
  tx: Tx,
  input: {
    orgId: string;
    kind: LinkKind;
    email: string;
    name?: string | null;
    role?: Role | null;
    userId?: string | null;
    createdById: string | null;
    now?: Date;
  },
): Promise<{ link: AccountLink; token: string; revokedIds: string[] }> {
  const now = input.now ?? new Date();
  const email = input.email.trim().toLowerCase();
  const earlier = await tx.accountLink.findMany({
    where: {
      orgId: input.orgId,
      kind: input.kind,
      usedAt: null,
      revokedAt: null,
      ...(input.kind === "recovery" ? { userId: input.userId! } : { email }),
    },
    select: { id: true },
  });
  if (earlier.length)
    await tx.accountLink.updateMany({
      where: { id: { in: earlier.map((l) => l.id) } },
      data: { revokedAt: now },
    });
  const token = newLinkToken();
  const link = await tx.accountLink.create({
    data: {
      orgId: input.orgId,
      kind: input.kind,
      email,
      name: input.name ?? null,
      role: input.role ?? null,
      userId: input.userId ?? null,
      tokenHash: linkTokenHash(token),
      createdById: input.createdById,
      createdAt: now,
      expiresAt: new Date(now.getTime() + linkHours(input.kind) * 3600_000),
    },
  });
  return { link, token, revokedIds: earlier.map((l) => l.id) };
}

/**
 * Finds a link by its keyed hash with no session and no org: the link_by_token_hash policy shows
 * exactly the row whose hash is set for this transaction. Returns it only while it can be used.
 */
export async function findOpenLinkByHash(hash: string, now = new Date()): Promise<AccountLink | null> {
  const row = await withLinkHash(hash, (tx) => tx.accountLink.findUnique({ where: { tokenHash: hash } }));
  if (!row || row.usedAt || row.revokedAt || row.expiresAt <= now) return null;
  return row;
}

/** findOpenLinkByHash for a token as received (anything malformed is simply not found). */
export async function findOpenLink(token: unknown, now = new Date()): Promise<AccountLink | null> {
  const t = LinkTokenSchema.safeParse(token);
  if (!t.success) return null;
  return findOpenLinkByHash(linkTokenHash(t.data), now);
}
