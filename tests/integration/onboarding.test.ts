import { afterEach, describe, expect, it } from "vitest";
import { authenticator } from "otplib";
import { ACCOUNT_IN_OTHER_PRACTICE, acceptInvite, CURATOR_CANNOT_JOIN } from "@/lib/auth/invite-accept";
import { describeLink, startFromLink } from "@/lib/auth/link-signin";
import { LINK_INVALID_MESSAGE, linkTokenHash } from "@/lib/auth/links";
import {
  confirmMfaEnrollment,
  getSessionByToken,
  lockoutMinutesFor,
  loginWithPassword,
  startMfaEnrollment,
  verifyMfa,
} from "@/lib/auth/session";
import { db, withLinkHash, withOrg, withUser } from "@/lib/db";
import { clearOutbox, outbox, setEmailProvider, SesProvider } from "@/lib/email";
import {
  addMember,
  EMAIL_NOT_SET_UP,
  removeMember,
  resendInvite,
  revokeInvite,
} from "@/lib/services/members";
import { practiceSettings } from "@/lib/services/records";
import { ctxAs, curatorUser, userOf } from "../helpers/ctx";
import { freshCode } from "../helpers/totp";
import { dataset } from "../helpers/synthetic-eval";

const bcba = ctxAs("BCBA");
const other = dataset.orgs[1]!;
const otherBcba = { orgId: other.id, userId: other.users[0]!.id, role: "BCBA" as const, isAdmin: true };
const ORIGIN = "http://localhost:3000";
const PASSWORD = "my-own-password-123";

const tokenOf = (link: string | undefined) => link!.split("/").pop()!;

async function fresh(email: string) {
  const u = await db().user.findUnique({ where: { email } });
  if (u) {
    for (const ctx of [bcba, otherBcba])
      await withOrg(ctx, (tx) => tx.membership.deleteMany({ where: { userId: u.id } }));
    await db().authSession.deleteMany({ where: { userId: u.id } });
    await db().user.delete({ where: { id: u.id } });
  }
}

async function auditRows(orgId: string, action: string) {
  return withOrg({ orgId, userId: null, role: null }, (tx) =>
    tx.auditEvent.findMany({ where: { action }, orderBy: { createdAt: "asc" } }),
  );
}

/** Accepts an invite as a new person: password, authenticator, signed in. */
async function acceptAsNew(token: string, password = PASSWORD) {
  const start = await startFromLink(token, "invite", password);
  const en = await startMfaEnrollment(start!.token);
  return {
    start,
    secret: en!.secret,
    signedIn: await confirmMfaEnrollment(start!.token, authenticator.generate(en!.secret)),
  };
}

afterEach(() => setEmailProvider(null));

describe("lockout backoff", () => {
  it("doubles each consecutive lockout and caps at a day", () => {
    expect([0, 1, 2, 3].map((n) => lockoutMinutesFor(15, n))).toEqual([15, 30, 60, 120]);
    expect(lockoutMinutesFor(15, 7)).toBe(24 * 60);
    expect(lockoutMinutesFor(15, 500)).toBe(24 * 60);
  });
});

describe("invite links", () => {
  it("stores only a peppered hash of a random 32-byte token, and emails the link", async () => {
    clearOutbox();
    const email = "hashed.invite@sample-practice.test";
    await fresh(email);
    const r = await addMember(bcba, { email, name: "Hashed Invite", role: "RBT" }, ORIGIN);
    const token = tokenOf(r.link);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    expect(r.link).toBe(`${ORIGIN}/invite/${token}`);
    const row = await withOrg(bcba, (tx) => tx.accountLink.findUniqueOrThrow({ where: { id: r.id } }));
    expect(row.tokenHash).toBe(linkTokenHash(token));
    expect(row.tokenHash).not.toContain(token);
    // A plain SHA-256 of the token (no server secret) does not match.
    const { createHash } = await import("node:crypto");
    expect(row.tokenHash).not.toBe(createHash("sha256").update(token).digest("hex"));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row).toMatchObject({ kind: "invite", email, role: "RBT", orgId: bcba.orgId, usedAt: null });
    // 72 hours by default.
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(72 * 3600_000);
    // Pending: no account and no membership yet, but listed on the team page as invited.
    expect(await db().user.findUnique({ where: { email } })).toBeNull();
    const team = await practiceSettings(bcba);
    expect(team.members.some((m) => m.email === email)).toBe(false);
    expect(team.invites.find((i) => i.email === email)).toMatchObject({ role: "RBT", expired: false });
    const mail = outbox().filter((m) => m.to === email);
    expect(mail).toHaveLength(1);
    expect(mail[0]).toMatchObject({ kind: "invite" });
    expect(mail[0]!.text).toContain(r.link!);
    await revokeInvite(bcba, r.id);
  });

  it("the expiry is configurable", async () => {
    process.env.INVITE_LINK_HOURS = "2";
    try {
      const r = await addMember(
        bcba,
        { email: "short.invite@sample-practice.test", name: "Short Invite", role: "RBT" },
        ORIGIN,
      );
      expect(r.expiresInHours).toBe(2);
      const row = await withOrg(bcba, (tx) => tx.accountLink.findUniqueOrThrow({ where: { id: r.id } }));
      expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(2 * 3600_000);
      await revokeInvite(bcba, r.id);
    } finally {
      delete process.env.INVITE_LINK_HOURS;
    }
  });

  it("a new person sets a password, then an authenticator, and lands signed in; the link works once", async () => {
    const email = "new.person@sample-practice.test";
    await fresh(email);
    const r = await addMember(bcba, { email, name: "New Person", role: "BCaBA" }, ORIGIN);
    const token = tokenOf(r.link);
    expect(await describeLink(token, "invite")).toMatchObject({
      kind: "invite",
      email,
      existingAccount: false,
      practiceName: dataset.orgs[0]!.name,
    });
    // The password policy applies.
    await expect(startFromLink(token, "invite", "short")).rejects.toThrow(/12 characters/);
    const start = await startFromLink(token, "invite", PASSWORD);
    expect(start).toMatchObject({ mfaEnabled: false });
    // No membership until the authenticator step passes.
    const u = await db().user.findUniqueOrThrow({ where: { email } });
    expect(await withUser(u.id, (tx) => tx.membership.count({ where: { userId: u.id } }))).toBe(0);
    expect(await getSessionByToken(start!.token)).toBeNull();
    const en = await startMfaEnrollment(start!.token);
    const signedIn = await confirmMfaEnrollment(start!.token, authenticator.generate(en!.secret));
    expect(signedIn).toMatchObject({ orgId: bcba.orgId, role: "BCaBA", mfaVerified: true });
    expect(await getSessionByToken(signedIn!.token)).toMatchObject({ orgId: bcba.orgId });
    // Single use.
    expect(await describeLink(token, "invite")).toBeNull();
    await expect(startFromLink(token, "invite", PASSWORD)).rejects.toMatchObject({
      status: 410,
      message: LINK_INVALID_MESSAGE,
    });
    const row = await withOrg(bcba, (tx) => tx.accountLink.findUniqueOrThrow({ where: { id: r.id } }));
    expect(row.usedAt).not.toBeNull();
    expect(row.userId).toBe(u.id);
    const accepted = (await auditRows(bcba.orgId, "member:invite_accept")).filter(
      (e) => (e.meta as { inviteId?: string }).inviteId === r.id,
    );
    expect(accepted).toHaveLength(1);
    expect(accepted[0]!.meta).toMatchObject({ role: "BCaBA", userId: u.id, existingAccount: false });
    const m = (await practiceSettings(bcba)).members.find((x) => x.email === email)!;
    await removeMember(bcba, m.id);
  });

  it("an expired, revoked, or re-sent link gets the same generic answer", async () => {
    const email = "expiring@sample-practice.test";
    await fresh(email);
    const first = await addMember(bcba, { email, name: "Expiring", role: "RBT" }, ORIGIN);
    const t1 = tokenOf(first.link);
    const later = new Date(Date.now() + 73 * 3600_000);
    expect(await describeLink(t1, "invite", later)).toBeNull();
    await expect(startFromLink(t1, "invite", PASSWORD, later)).rejects.toMatchObject({ status: 410 });
    // An invite link is not a recovery link, and a malformed token is simply invalid.
    expect(await describeLink(t1, "recovery")).toBeNull();
    expect(await describeLink("not-a-token", "invite")).toBeNull();

    const second = await resendInvite(bcba, first.id, ORIGIN);
    const t2 = tokenOf(second.link);
    expect(t2).not.toBe(t1);
    expect(await describeLink(t1, "invite")).toBeNull();
    expect(await describeLink(t2, "invite")).not.toBeNull();
    const resent = (await auditRows(bcba.orgId, "member:invite_resend")).at(-1)!;
    expect(resent.meta).toMatchObject({ previousId: first.id, revokedIds: [first.id] });
    // The re-sent invite is the one listed; the old one is gone.
    const listed = (await practiceSettings(bcba)).invites.filter((i) => i.email === email);
    expect(listed.map((i) => i.id)).toEqual([second.id]);

    await revokeInvite(bcba, second.id);
    expect(await describeLink(t2, "invite")).toBeNull();
    await expect(startFromLink(t2, "invite", PASSWORD)).rejects.toMatchObject({ status: 410 });
    expect((await practiceSettings(bcba)).invites.some((i) => i.email === email)).toBe(false);
    await expect(revokeInvite(bcba, second.id)).rejects.toMatchObject({ status: 404 });
    // Another practice cannot see, resend, or revoke this practice's invites.
    const third = await addMember(bcba, { email, name: "Expiring", role: "RBT" }, ORIGIN);
    await expect(resendInvite(otherBcba, third.id, ORIGIN)).rejects.toMatchObject({ status: 404 });
    await expect(revokeInvite(otherBcba, third.id)).rejects.toMatchObject({ status: 404 });
    await revokeInvite(bcba, third.id);
  });

  it("only one open invite per email, and only an admin can invite", async () => {
    const email = "twice@sample-practice.test";
    const r = await addMember(bcba, { email, name: "Twice", role: "RBT" }, ORIGIN);
    await expect(addMember(bcba, { email, name: "Twice", role: "RBT" }, ORIGIN)).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      addMember(ctxAs("RBT"), { email: "x@sample-practice.test", name: "x", role: "RBT" }, ORIGIN),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      addMember(bcba, { email: "rbt@sample-practice.test", name: "x", role: "RBT" }, ORIGIN),
    ).rejects.toMatchObject({ status: 409 });
    await revokeInvite(bcba, r.id);
  });

  it("is bound to the invited email: no other account can accept it", async () => {
    const email = "bound@sample-practice.test";
    await fresh(email);
    const r = await addMember(bcba, { email, name: "Bound", role: "RBT" }, ORIGIN);
    const rbt = ctxAs("RBT");
    await expect(acceptInvite(linkTokenHash(tokenOf(r.link)), rbt.userId)).rejects.toMatchObject({
      status: 410,
    });
    await revokeInvite(bcba, r.id);
  });

  it("when email is not set up (production before SES), nothing is created", async () => {
    setEmailProvider(new SesProvider());
    const email = "no-ses@sample-practice.test";
    await expect(addMember(bcba, { email, name: "No SES", role: "RBT" }, ORIGIN)).rejects.toMatchObject({
      status: 503,
      message: EMAIL_NOT_SET_UP,
    });
    const rows = await withOrg(bcba, (tx) => tx.accountLink.count({ where: { email } }));
    expect(rows).toBe(0);
    expect(
      (await auditRows(bcba.orgId, "member:invite")).some((e) => JSON.stringify(e.meta).includes(email)),
    ).toBe(false);
  });

  it("audit rows hold a keyed hash of the email, never the email, token or link", async () => {
    const email = "audit.invite@sample-practice.test";
    await fresh(email);
    const r = await addMember(bcba, { email, name: "Audit Invite", role: "RBT" }, ORIGIN);
    const second = await resendInvite(bcba, r.id, ORIGIN);
    await revokeInvite(bcba, second.id);
    const third = await addMember(bcba, { email, name: "Audit Invite", role: "RBT" }, ORIGIN);
    const { signedIn } = await acceptAsNew(tokenOf(third.link));
    const rows = await withOrg(bcba, (tx) =>
      tx.auditEvent.findMany({ where: { action: { startsWith: "member:invite" } } }),
    );
    expect(new Set(rows.map((e) => e.action))).toEqual(
      new Set(["member:invite", "member:invite_resend", "member:invite_revoke", "member:invite_accept"]),
    );
    const all = JSON.stringify(rows);
    for (const secret of [email, tokenOf(r.link), tokenOf(second.link), tokenOf(third.link), "Audit Invite"])
      expect(all).not.toContain(secret);
    expect(JSON.stringify(rows.find((e) => e.entityId === r.id)!.meta)).toMatch(/"emailHash":"[0-9a-f]{32}"/);
    const m = (await practiceSettings(bcba)).members.find((x) => x.userId === signedIn!.userId)!;
    await removeMember(bcba, m.id);
  });
});

describe("inviting an email that already has an account never re-keys it", () => {
  it("the person signs in with their existing password and authenticator to accept", async () => {
    const email = "orphan@sample-practice.test";
    await fresh(email);
    // An account that joined one practice and was removed from it.
    const first = await addMember(bcba, { email, name: "Orphan", role: "RBT" }, ORIGIN);
    const { secret } = await acceptAsNew(tokenOf(first.link));
    const m = (await practiceSettings(bcba)).members.find((x) => x.email === email)!;
    await removeMember(bcba, m.id);
    const before = await db().user.findUniqueOrThrow({ where: { email } });

    const inv = await addMember(otherBcba, { email, name: "Someone Else Typed This", role: "BCBA" }, ORIGIN);
    const token = tokenOf(inv.link);
    expect(await describeLink(token, "invite")).toMatchObject({ existingAccount: true });
    const unchanged = async () => {
      const u = await db().user.findUniqueOrThrow({ where: { email } });
      expect(u.passwordHash).toBe(before.passwordHash);
      expect(u.totpSecret).toBe(before.totpSecret);
      expect(u.mfaEnabled).toBe(true);
      expect(u.name).toBe(before.name);
    };
    await unchanged();
    // A wrong password is a failed sign-in (counted toward the lockout), not a new password.
    expect(await startFromLink(token, "invite", "a-brand-new-password-1")).toBeNull();
    await unchanged();
    expect((await db().user.findUniqueOrThrow({ where: { email } })).failedLoginCount).toBe(1);
    expect(await loginWithPassword(email, "a-brand-new-password-1")).toBeNull();
    // The right password still needs the account's own authenticator.
    const start = await startFromLink(token, "invite", PASSWORD);
    expect(start).toMatchObject({ mfaEnabled: true });
    await expect(startMfaEnrollment(start!.token)).rejects.toMatchObject({ status: 409 });
    const signedIn = await verifyMfa(start!.token, await freshCode(email, secret));
    expect(signedIn).toMatchObject({ orgId: other.id, role: "BCBA" });
    await unchanged();
    const accepted = (await auditRows(other.id, "member:invite_accept")).at(-1)!;
    expect(accepted.meta).toMatchObject({ inviteId: inv.id, existingAccount: true });
    const om = await withOrg(otherBcba, (tx) =>
      tx.membership.findFirstOrThrow({ where: { orgId: other.id, userId: before.id } }),
    );
    await removeMember(otherBcba, om.id);
  });

  it("invites an account in another practice or a platform curator like anyone else; it can't join", async () => {
    // The invite answers the same for every email, so a practice cannot probe which emails have
    // an account elsewhere. The owner learns that only after signing in with their own password.
    const rbtUser = userOf("RBT");
    const taken = await addMember(otherBcba, { email: rbtUser.email, name: "x", role: "RBT" }, ORIGIN);
    expect(taken.link).toBeDefined();
    const fresh1 = await addMember(
      otherBcba,
      { email: "nobody.yet@sample-practice.test", name: "x", role: "RBT" },
      ORIGIN,
    );
    expect(Object.keys(taken).sort()).toEqual(Object.keys(fresh1).sort());
    const invites = await auditRows(other.id, "member:invite");
    for (const id of [taken.id, fresh1.id])
      expect(Object.keys(invites.find((e) => e.entityId === id)!.meta as object).sort()).toEqual([
        "emailHash",
        "role",
      ]);
    await expect(startFromLink(tokenOf(taken.link), "invite", rbtUser.password)).rejects.toMatchObject({
      status: 409,
      message: ACCOUNT_IN_OTHER_PRACTICE,
    });
    await revokeInvite(otherBcba, taken.id);
    await revokeInvite(otherBcba, fresh1.id);

    const curatorMemberships = await withOrg(bcba, (tx) =>
      tx.membership.findMany({ where: { userId: curatorUser.id } }),
    );
    await withOrg(bcba, (tx) => tx.membership.deleteMany({ where: { userId: curatorUser.id } }));
    try {
      const inv = await addMember(otherBcba, { email: curatorUser.email, name: "x", role: "BCBA" }, ORIGIN);
      expect(inv.link).toBeDefined();
      // Even if the curator got as far as the authenticator step, the membership is refused.
      await expect(acceptInvite(linkTokenHash(tokenOf(inv.link)), curatorUser.id)).rejects.toMatchObject({
        status: 409,
        message: CURATOR_CANNOT_JOIN,
      });
      expect(
        await withUser(curatorUser.id, (tx) => tx.membership.count({ where: { userId: curatorUser.id } })),
      ).toBe(0);
      await revokeInvite(otherBcba, inv.id);
    } finally {
      await withOrg(bcba, (tx) =>
        tx.membership.createMany({
          data: curatorMemberships.map((m) => ({ id: m.id, orgId: m.orgId, userId: m.userId, role: m.role })),
        }),
      );
    }
  });
});

describe("account_link row-level security", () => {
  it("a practice sees and changes only its own links; a token holder sees only that one row", async () => {
    const a = await addMember(
      bcba,
      { email: "rls.a@sample-practice.test", name: "RLS A", role: "RBT" },
      ORIGIN,
    );
    const b = await addMember(
      otherBcba,
      { email: "rls.b@other-practice.test", name: "RLS B", role: "RBT" },
      ORIGIN,
    );
    const mine = await withOrg(bcba, (tx) => tx.accountLink.findMany({ select: { id: true, orgId: true } }));
    expect(mine.some((l) => l.id === a.id)).toBe(true);
    expect(mine.every((l) => l.orgId === bcba.orgId)).toBe(true);
    expect(await withOrg(otherBcba, (tx) => tx.accountLink.findUnique({ where: { id: a.id } }))).toBeNull();
    const upd = await withOrg(otherBcba, (tx) =>
      tx.accountLink.updateMany({ where: { id: a.id }, data: { revokedAt: new Date() } }),
    );
    expect(upd.count).toBe(0);
    await expect(
      withOrg(otherBcba, (tx) =>
        tx.accountLink.create({
          data: {
            orgId: bcba.orgId,
            kind: "invite",
            email: "x@sample-practice.test",
            name: "x",
            role: "RBT",
            tokenHash: "f".repeat(64),
            expiresAt: new Date(Date.now() + 3600_000),
          },
        }),
      ),
    ).rejects.toThrow();
    // No session, no org: nothing visible.
    expect(await withUser(bcba.userId, (tx) => tx.accountLink.count())).toBe(0);
    // Holding one token shows that row and no other.
    const hash = linkTokenHash(tokenOf(b.link));
    const seen = await withLinkHash(hash, (tx) => tx.accountLink.findMany({ select: { id: true } }));
    expect(seen).toEqual([{ id: b.id }]);
    const wrote = await withLinkHash(hash, (tx) =>
      tx.accountLink.updateMany({ where: { id: b.id }, data: { revokedAt: new Date() } }),
    );
    expect(wrote.count).toBe(0);
    // The app role cannot delete links (they are part of the access record).
    await expect(withOrg(bcba, (tx) => tx.accountLink.deleteMany({ where: { id: a.id } }))).rejects.toThrow();
    await revokeInvite(bcba, a.id);
    await revokeInvite(otherBcba, b.id);
  });
});
