import { afterEach, describe, expect, it } from "vitest";
import { authenticator } from "otplib";
import { describeLink, startFromLink } from "@/lib/auth/link-signin";
import { NO_PASSWORD } from "@/lib/auth/local";
import {
  confirmMfaEnrollment,
  createPreMfaSession,
  getSessionByToken,
  loginWithPassword,
  startMfaEnrollment,
} from "@/lib/auth/session";
import { db, withOrg } from "@/lib/db";
import { clearOutbox, outbox, setEmailProvider, SesProvider } from "@/lib/email";
import {
  EMAIL_NOT_SET_UP,
  removeMember,
  resetMemberSignIn,
  STEP_UP_FAILED,
  unlockMember,
} from "@/lib/services/members";
import { operatorRecovery, OperatorRecoveryError, parseRecoverArgs } from "@/lib/services/recovery";
import { practiceSettings } from "@/lib/services/records";
import { ctxAs, userOf } from "../helpers/ctx";
import { JOIN_PASSWORD, joinedMember, ORIGIN, tokenOf } from "../helpers/members";
import { freshCode } from "../helpers/totp";
import { dataset } from "../helpers/synthetic-eval";

const bcba = ctxAs("BCBA");
const bcbaUser = userOf("BCBA");
const other = dataset.orgs[1]!;
const otherBcba = { orgId: other.id, userId: other.users[0]!.id, role: "BCBA" as const, isAdmin: true };
const NEW_PASSWORD = "a-fresh-password-456";

const stepUp = () => freshCode(bcbaUser.email, bcbaUser.totpSecret);

async function auditRows(orgId: string, action: string) {
  return withOrg({ orgId, userId: null, role: null }, (tx) =>
    tx.auditEvent.findMany({ where: { action }, orderBy: { createdAt: "asc" } }),
  );
}

async function clearActorFailures() {
  await db().user.update({
    where: { id: bcba.userId },
    data: { failedLoginCount: 0, lockedUntil: null, lockoutCount: 0 },
  });
}

afterEach(clearActorFailures);

describe("practice path: a BCBA resets another member's sign-in", () => {
  it("needs the BCBA's own current authenticator code; a wrong one changes nothing and counts", async () => {
    const m = await joinedMember(bcba, "lost.phone@sample-practice.test", "Lost Phone", "RBT");
    const before = await db().user.findUniqueOrThrow({ where: { id: m.userId } });
    for (const code of ["000000", "12345", ""])
      await expect(resetMemberSignIn(bcba, m.id, { code }, ORIGIN)).rejects.toBeDefined();
    await expect(resetMemberSignIn(bcba, m.id, { code: "000000" }, ORIGIN)).rejects.toMatchObject({
      status: 403,
      message: STEP_UP_FAILED,
    });
    const after = await db().user.findUniqueOrThrow({ where: { id: m.userId } });
    expect(after.passwordHash).toBe(before.passwordHash);
    expect(after.mfaEnabled).toBe(true);
    expect(await getSessionByToken(m.sessionToken)).not.toBeNull();
    const failed = (await auditRows(bcba.orgId, "auth:login_failed")).filter(
      (e) => e.entityId === bcba.userId && (e.meta as { reason?: string }).reason === "step_up",
    );
    expect(failed.length).toBeGreaterThanOrEqual(2);
    expect(
      (await db().user.findUniqueOrThrow({ where: { id: bcba.userId } })).failedLoginCount,
    ).toBeGreaterThan(0);
    await removeMember(bcba, m.id);
  });

  it("ends every session, clears password and authenticator, and sends a 24-hour recovery link", async () => {
    const email = "forgot.pw@sample-practice.test";
    const m = await joinedMember(bcba, email, "Forgot Password", "BCaBA");
    clearOutbox();
    const second = await loginWithPassword(email, JOIN_PASSWORD);
    const r = await resetMemberSignIn(bcba, m.id, { code: await stepUp() }, ORIGIN);
    expect(r.expiresInHours).toBe(24);
    expect(r.link).toMatch(new RegExp(`^${ORIGIN}/recover/[A-Za-z0-9_-]{43}$`));
    // Signed out everywhere, and nothing the person had still works.
    expect(await getSessionByToken(m.sessionToken)).toBeNull();
    expect(await getSessionByToken(second!.token, { allowUnverified: true })).toBeNull();
    const u = await db().user.findUniqueOrThrow({ where: { id: m.userId } });
    expect(u).toMatchObject({ passwordHash: NO_PASSWORD, mfaEnabled: false, totpSecret: null });
    expect(await loginWithPassword(email, JOIN_PASSWORD)).toBeNull();
    // The member keeps their membership; the team list shows the reset.
    const listed = (await practiceSettings(bcba)).members.find((x) => x.id === m.id);
    expect(listed).toMatchObject({ recoveryPending: true, mfaEnabled: false });
    // Emailed to the member.
    const mail = outbox().filter((x) => x.to === email);
    expect(mail.map((x) => x.kind)).toEqual(["recovery"]);
    expect(mail[0]!.text).toContain(r.link!);
    const row = (await auditRows(bcba.orgId, "member:signin_reset")).at(-1)!;
    expect(row).toMatchObject({ entityId: m.id, userId: bcba.userId });
    expect(row.meta).toMatchObject({ userId: m.userId, stepUp: true, sessionsEnded: 2 });
    expect(JSON.stringify(row)).not.toContain(email);
    expect(JSON.stringify(row)).not.toContain(tokenOf(r.link));

    // The member sets a new password and authenticator from the link, once.
    const token = tokenOf(r.link);
    expect(await describeLink(token, "invite")).toBeNull();
    expect(await describeLink(token, "recovery")).toMatchObject({ kind: "recovery", email });
    await expect(startFromLink(token, "recovery", "short")).rejects.toThrow(/12 characters/);
    const start = await startFromLink(token, "recovery", NEW_PASSWORD);
    expect(start).toMatchObject({ mfaEnabled: false });
    await expect(startFromLink(token, "recovery", NEW_PASSWORD)).rejects.toMatchObject({ status: 410 });
    const en = await startMfaEnrollment(start!.token);
    const signedIn = await confirmMfaEnrollment(start!.token, authenticator.generate(en!.secret));
    expect(signedIn).toMatchObject({ orgId: bcba.orgId, role: "BCaBA" });
    expect(await auditRows(bcba.orgId, "recovery:accept")).toEqual(
      expect.arrayContaining([expect.objectContaining({ entityId: m.userId })]),
    );
    expect((await practiceSettings(bcba)).members.find((x) => x.id === m.id)!.recoveryPending).toBe(false);
    await removeMember(bcba, m.id);
  });

  it("a reset whose email fails changes nothing: credentials, sessions and the link all roll back", async () => {
    const email = "no.ses.reset@sample-practice.test";
    const m = await joinedMember(bcba, email, "No SES Reset", "RBT");
    const pre = await loginWithPassword(email, JOIN_PASSWORD);
    const before = await db().user.findUniqueOrThrow({ where: { id: m.userId } });
    setEmailProvider(new SesProvider());
    try {
      await expect(resetMemberSignIn(bcba, m.id, { code: await stepUp() }, ORIGIN)).rejects.toMatchObject({
        status: 503,
        message: EMAIL_NOT_SET_UP,
      });
    } finally {
      setEmailProvider(null);
    }
    const after = await db().user.findUniqueOrThrow({ where: { id: m.userId } });
    expect(after).toMatchObject({
      passwordHash: before.passwordHash,
      totpSecret: before.totpSecret,
      mfaEnabled: true,
    });
    expect(await getSessionByToken(m.sessionToken)).not.toBeNull();
    expect(await getSessionByToken(pre!.token, { allowUnverified: true })).not.toBeNull();
    expect(
      await withOrg(bcba, (tx) => tx.accountLink.count({ where: { userId: m.userId, kind: "recovery" } })),
    ).toBe(0);
    await removeMember(bcba, m.id);
  });

  it("a sign-in begun before a reset can never enroll a new authenticator", async () => {
    const email = "stalled.at.code@sample-practice.test";
    const m = await joinedMember(bcba, email, "Stalled", "RBT");
    await resetMemberSignIn(bcba, m.id, { code: await stepUp() }, ORIGIN);
    // Even a pre-MFA session that somehow outlived the reset (a race with the old password).
    const token = await createPreMfaSession(m.userId);
    expect(await startMfaEnrollment(token)).toBeNull();
    expect(await getSessionByToken(token, { allowUnverified: true })).toBeNull();
    const again = await createPreMfaSession(m.userId);
    await db().authSession.updateMany({
      where: { userId: m.userId },
      data: { pendingTotpSecret: authenticator.generateSecret() },
    });
    expect(await confirmMfaEnrollment(again, "123456")).toBeNull();
    expect(await getSessionByToken(again, { allowUnverified: true })).toBeNull();
    expect((await db().user.findUniqueOrThrow({ where: { id: m.userId } })).mfaEnabled).toBe(false);
    await removeMember(bcba, m.id);
  });

  it("a BCBA cannot reset their own sign-in, a non-BCBA cannot reset anyone, and the only BCBA cannot be reset", async () => {
    const mine = (await practiceSettings(bcba)).members.find((x) => x.userId === bcba.userId)!;
    await expect(resetMemberSignIn(bcba, mine.id, { code: await stepUp() }, ORIGIN)).rejects.toMatchObject({
      status: 409,
    });
    const m = await joinedMember(bcba, "target@sample-practice.test", "Target", "RBT");
    await expect(
      resetMemberSignIn(ctxAs("AUTH_COORDINATOR"), m.id, { code: "123456" }, ORIGIN),
    ).rejects.toMatchObject({ status: 403 });
    // Another practice's member is not found.
    await expect(resetMemberSignIn(otherBcba, m.id, { code: "123456" }, ORIGIN)).rejects.toMatchObject({
      status: 404,
    });
    await removeMember(bcba, m.id);

    // The other practice has one BCBA: no one there can reset them (even a stale BCBA session).
    const rbt = await joinedMember(otherBcba, "other.rbt@other-practice.test", "Other RBT", "RBT");
    const onlyBcba = await withOrg(otherBcba, (tx) =>
      tx.membership.findFirstOrThrow({ where: { orgId: other.id, userId: otherBcba.userId } }),
    );
    const before = await db().user.findUniqueOrThrow({ where: { id: otherBcba.userId } });
    await expect(
      resetMemberSignIn(
        { orgId: other.id, userId: rbt.userId, role: "BCBA", isAdmin: true },
        onlyBcba.id,
        { code: "123456" },
        ORIGIN,
      ),
    ).rejects.toMatchObject({ status: 409, message: /only BCBA/ });
    expect((await db().user.findUniqueOrThrow({ where: { id: otherBcba.userId } })).passwordHash).toBe(
      before.passwordHash,
    );
    await removeMember(otherBcba, rbt.id);
  });

  it("a removed member's recovery link stops working", async () => {
    const m = await joinedMember(bcba, "leaving@sample-practice.test", "Leaving", "RBT");
    const r = await resetMemberSignIn(bcba, m.id, { code: await stepUp() }, ORIGIN);
    await removeMember(bcba, m.id);
    expect(await describeLink(tokenOf(r.link), "recovery")).toBeNull();
    await expect(startFromLink(tokenOf(r.link), "recovery", NEW_PASSWORD)).rejects.toMatchObject({
      status: 410,
    });
  });

  it("a BCBA cannot unlock their own sign-in (it would reset the step-up code limit)", async () => {
    const mine = (await practiceSettings(bcba)).members.find((x) => x.userId === bcba.userId)!;
    await db().user.update({
      where: { id: bcba.userId },
      data: { lockedUntil: new Date(Date.now() + 60 * 60_000), lockoutCount: 1, failedLoginCount: 5 },
    });
    await expect(unlockMember(bcba, mine.id)).rejects.toMatchObject({ status: 409 });
    const u = await db().user.findUniqueOrThrow({ where: { id: bcba.userId } });
    expect(u.lockedUntil).not.toBeNull();
    expect(u.lockoutCount).toBe(1);
  });

  it("unlocks a locked-out member early, audited", async () => {
    const m = await joinedMember(bcba, "locked@sample-practice.test", "Locked", "RBT");
    await expect(unlockMember(bcba, m.id)).rejects.toMatchObject({ status: 409 });
    const until = new Date(Date.now() + 60 * 60_000);
    await db().user.update({
      where: { id: m.userId },
      data: { lockedUntil: until, lockoutCount: 2, failedLoginCount: 3 },
    });
    expect((await practiceSettings(bcba)).members.find((x) => x.id === m.id)!.locked).toBe(true);
    await expect(unlockMember(ctxAs("RBT"), m.id)).rejects.toMatchObject({ status: 403 });
    await expect(unlockMember(otherBcba, m.id)).rejects.toMatchObject({ status: 404 });
    await unlockMember(bcba, m.id);
    const u = await db().user.findUniqueOrThrow({ where: { id: m.userId } });
    expect(u).toMatchObject({ lockedUntil: null, lockoutCount: 0, failedLoginCount: 0 });
    expect(await loginWithPassword("locked@sample-practice.test", JOIN_PASSWORD)).not.toBeNull();
    const row = (await auditRows(bcba.orgId, "member:unlock")).at(-1)!;
    expect(row).toMatchObject({ entityId: m.id, userId: bcba.userId });
    expect(row.meta).toMatchObject({ userId: m.userId, lockedUntil: until.toISOString() });
    await removeMember(bcba, m.id);
  });
});

describe("operator path (break-glass)", () => {
  const reason = "Only BCBA lost phone; identity checked by video call against the practice's records";

  it("validates its arguments, and never accepts client information as the reason", async () => {
    expect(() => parseRecoverArgs(["--email", "a@b.test"])).toThrow(OperatorRecoveryError);
    expect(parseRecoverArgs(["--email", "a@b.test", "--ticket", "SUP-1", "--reason", "x y"])).toEqual({
      email: "a@b.test",
      ticket: "SUP-1",
      reason: "x y",
    });
    const base = { email: other.users[0]!.email, ticket: "SUP-1042", reason, operator: "cli:test" };
    await expect(operatorRecovery({ ...base, ticket: "" }, ORIGIN)).rejects.toThrow();
    await expect(operatorRecovery({ ...base, reason: "short" }, ORIGIN)).rejects.toThrow();
    await expect(
      operatorRecovery({ ...base, reason: "Client DOB 01/02/2019, member ID SYN-AMG-000101" }, ORIGIN),
    ).rejects.toThrow(/client information/);
    await expect(operatorRecovery({ ...base, email: "nobody@nowhere.test" }, ORIGIN)).rejects.toThrow(
      OperatorRecoveryError,
    );
  });

  it("resets the only BCBA, returns the link once, audits the ticket and reason, and tells other BCBAs", async () => {
    clearOutbox();
    // A second BCBA in the sample practice gets told; the one recovered does not.
    const target = await joinedMember(bcba, "solo.bcba@sample-practice.test", "Solo Bcba", "BCBA");
    const r = await operatorRecovery(
      { email: "solo.bcba@sample-practice.test", ticket: "SUP-1042", reason, operator: "cli:ops" },
      ORIGIN,
    );
    expect(r.link).toMatch(new RegExp(`^${ORIGIN}/recover/[A-Za-z0-9_-]{43}$`));
    expect(r.orgId).toBe(bcba.orgId);
    expect(await getSessionByToken(target.sessionToken)).toBeNull();
    expect(await db().user.findUniqueOrThrow({ where: { id: target.userId } })).toMatchObject({
      passwordHash: NO_PASSWORD,
      mfaEnabled: false,
    });
    const row = (await auditRows(bcba.orgId, "recovery:operator")).at(-1)!;
    expect(row).toMatchObject({ entityId: target.id, userId: null });
    expect(row.meta).toMatchObject({
      ticket: "SUP-1042",
      reason,
      operator: "cli:ops",
      userId: target.userId,
    });
    // The link is only in the result: not in the audit log, not in any email.
    const token = tokenOf(r.link);
    expect(JSON.stringify(await auditRows(bcba.orgId, "recovery:operator"))).not.toContain(token);
    expect(outbox().some((m) => m.text.includes(token))).toBe(false);
    // Every other BCBA of the practice gets a notice; the recovered person does not.
    const bcbaEmails = dataset.orgs[0]!.users.filter((u) => u.role === "BCBA").map((u) => u.email);
    const notices = outbox().filter((m) => m.kind === "recovery_notice");
    expect(notices.map((m) => m.to).sort()).toEqual([...bcbaEmails].sort());
    expect(notices[0]!.text).toContain("SUP-1042");
    expect(r.notified).toBe(bcbaEmails.length);
    expect((await auditRows(bcba.orgId, "recovery:operator_notice")).at(-1)!.meta).toMatchObject({
      notified: bcbaEmails.length,
      notifyFailed: 0,
    });
    // The link works like a practice-issued one.
    const start = await startFromLink(token, "recovery", NEW_PASSWORD);
    const en = await startMfaEnrollment(start!.token);
    expect(await confirmMfaEnrollment(start!.token, authenticator.generate(en!.secret))).toMatchObject({
      orgId: bcba.orgId,
      role: "BCBA",
    });
    await removeMember(bcba, target.id);
  });

  it("works for a practice with no other BCBA (nobody to notify)", async () => {
    clearOutbox();
    const email = other.users[0]!.email;
    const before = await db().user.findUniqueOrThrow({ where: { email } });
    try {
      const r = await operatorRecovery({ email, ticket: "SUP-7", reason, operator: "cli:ops" }, ORIGIN);
      expect(r.notified).toBe(0);
      expect(outbox()).toHaveLength(0);
      expect((await auditRows(other.id, "recovery:operator")).at(-1)!.meta).toMatchObject({
        ticket: "SUP-7",
      });
    } finally {
      // Put the seeded account back for the other tests.
      await db().user.update({
        where: { email },
        data: {
          passwordHash: before.passwordHash,
          totpSecret: before.totpSecret,
          mfaEnabled: before.mfaEnabled,
        },
      });
    }
  });
});
