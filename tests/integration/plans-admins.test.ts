import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DELETE as exitViewAsRoute, POST as startViewAsRoute } from "@/app/api/view-as/route";
import { GET as caseloadRoute } from "@/app/api/settings/members/[id]/caseload/route";
import {
  ctxFromRequest,
  loginWithPassword,
  resolveSession,
  SESSION_COOKIE,
  verifyMfa,
} from "@/lib/auth/session";
import { VIEW_AS_MAX_MINUTES } from "@/lib/auth/view-as";
import { PrismaClient } from "@prisma/client";
import { setPlatformCurator } from "@/lib/auth/curator";
import { db, withOrg, type OrgCtx } from "@/lib/db";
import { saveClientPayor, updateClient } from "@/lib/services/records";
import { assignStaff, careTeam, clientsNeedingCareTeam, unassignStaff } from "@/lib/services/assignments";
import { listClients } from "@/lib/services/clients";
import {
  addMember,
  memberCaseload,
  removeMember,
  resendInvite,
  setMemberAdmin,
  teamList,
} from "@/lib/services/members";
import {
  changePracticePlan,
  requestUpgrade,
  SOLO_NO_CARE_TEAM,
  SOLO_NO_TEAM,
} from "@/lib/services/practice-plan";
import { clientId, ctxAs, curatorUser, membershipOf, org, userOf } from "../helpers/ctx";
import { joinedMember, ORIGIN } from "../helpers/members";
import { dataset } from "../helpers/synthetic-eval";
import { freshCode } from "../helpers/totp";

const bcba = ctxAs("BCBA");
const rbt = ctxAs("RBT");
const soloOrg = dataset.orgs.find((o) => o.plan === "solo")!;
const soloUser = soloOrg.users[0]!;
const solo: OrgCtx = { orgId: soloOrg.id, userId: soloUser.id, role: "BCBA", isAdmin: true };
const system = { orgId: org.id, userId: null, role: null };

async function signIn(u: { email: string; password: string; totpSecret: string }) {
  const step1 = await loginWithPassword(u.email, u.password);
  const s = await verifyMfa(step1!.token, await freshCode(u.email, u.totpSecret));
  return s!;
}
const cookie = (token: string) => ({ cookie: `${SESSION_COOKIE}=${token}` });
const req = (token: string, method = "GET", url = "http://localhost/api/clients", body?: unknown) =>
  new Request(url, {
    method,
    headers: { ...cookie(token), "content-type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

const auditSince = (ctx: OrgCtx, since: Date, where: Record<string, unknown> = {}) =>
  withOrg({ ...ctx, viewAs: undefined }, (tx) =>
    tx.auditEvent.findMany({ where: { createdAt: { gte: since }, ...where }, orderBy: { createdAt: "asc" } }),
  );

describe("client scope by role and the admin add-on", () => {
  it("an admin RBT sees every client (application and database); a plain RBT only their own", async () => {
    const plain = (await listClients(rbt)).clients.map((c) => c.id).sort();
    expect(plain).toEqual([clientId("client1"), clientId("client3")].sort());
    await setMemberAdmin(bcba, membershipOf("RBT"), true);
    try {
      const asAdmin = { ...rbt, isAdmin: true };
      const all = (await listClients(asAdmin)).clients.map((c) => c.id);
      expect(all).toEqual(
        expect.arrayContaining([clientId("client1"), clientId("client2"), clientId("client3")]),
      );
      // RLS reads the admin flag from the database, not the session.
      const raw = await withOrg(asAdmin, (tx) => tx.$queryRaw<{ id: string }[]>`SELECT id FROM client`);
      expect(raw.map((r) => r.id)).toContain(clientId("client2"));
      // A session claiming admin without the flag in the database sees no more than the role.
      await setMemberAdmin(bcba, membershipOf("RBT"), false);
      const forged = await withOrg(asAdmin, (tx) => tx.$queryRaw<{ id: string }[]>`SELECT id FROM client`);
      expect(forged.map((r) => r.id)).not.toContain(clientId("client2"));
    } finally {
      await setMemberAdmin(bcba, membershipOf("RBT"), false);
    }
  });

  it("an admin's client reads are logged under the admin's own name", async () => {
    const since = new Date();
    await listClients(bcba);
    const rows = await auditSince(bcba, since, { action: "read:findMany", entityType: "Client" });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.userId === bcba.userId)).toBe(true);
    expect(rows[0]!.meta).toMatchObject({ admin: true, role: "BCBA" });
  });

  it("the session carries the admin flag and the plan, read from the database on each request", async () => {
    const s = await signIn(userOf("BCBA"));
    expect(await ctxFromRequest(req(s.token))).toMatchObject({ isAdmin: true, plan: "organization" });
    const r = await signIn(userOf("RBT"));
    expect(await ctxFromRequest(req(r.token))).toMatchObject({ isAdmin: false, role: "RBT" });
  });
});

describe("at least one admin always remains", () => {
  it("the last admin can't remove their own admin flag, or be removed; with a second admin they can", async () => {
    await expect(setMemberAdmin(bcba, membershipOf("BCBA"), false)).rejects.toMatchObject({
      status: 409,
      message: /last admin/,
    });
    await setMemberAdmin(bcba, membershipOf("AUTH_COORDINATOR"), true);
    try {
      const coordAdmin = { ...ctxAs("AUTH_COORDINATOR"), isAdmin: true };
      // Two admins: the BCBA may step down, and is then refused admin actions.
      await setMemberAdmin(bcba, membershipOf("BCBA"), false);
      await expect(
        setMemberAdmin({ ...bcba, isAdmin: false }, membershipOf("BCBA"), true),
      ).rejects.toMatchObject({
        status: 403,
      });
      // The coordinator is now the last admin.
      await expect(setMemberAdmin(coordAdmin, membershipOf("AUTH_COORDINATOR"), false)).rejects.toMatchObject(
        {
          status: 409,
        },
      );
      await setMemberAdmin(coordAdmin, membershipOf("BCBA"), true);
      const rows = await auditSince(bcba, new Date(Date.now() - 60_000), { action: "member:admin" });
      expect(rows.length).toBeGreaterThanOrEqual(3);
    } finally {
      await setMemberAdmin(bcba, membershipOf("BCBA"), true).catch(() => undefined);
      await setMemberAdmin(bcba, membershipOf("AUTH_COORDINATOR"), false);
    }
  });

  it("a parent account or a platform curator can't be made an admin", async () => {
    await expect(setMemberAdmin(bcba, membershipOf("PARENT"), true)).rejects.toMatchObject({ status: 409 });
    const curatorMembership = (await withOrg(bcba, (tx) =>
      tx.membership.findFirstOrThrow({ where: { orgId: org.id, userId: curatorUser.id } }),
    ))!.id;
    await expect(setMemberAdmin(bcba, curatorMembership, true)).rejects.toMatchObject({
      status: 409,
      message: /Yoma support/,
    });
  });
});

describe("platform curators are not the practice's team", () => {
  it("never listed on Settings > Team or offered in Assign staff, and can't be assigned or removed", async () => {
    const team = await withOrg(bcba, (tx) => teamList(tx, org.id));
    expect(team.members.map((m) => m.userId)).not.toContain(curatorUser.id);
    const t = await careTeam(bcba, clientId("client1"));
    const curatorMembership = (await withOrg(bcba, (tx) =>
      tx.membership.findFirstOrThrow({ where: { orgId: org.id, userId: curatorUser.id } }),
    ))!.id;
    expect(t.candidates.map((c) => c.membershipId)).not.toContain(curatorMembership);
    await expect(
      assignStaff(bcba, clientId("client1"), { membershipId: curatorMembership }),
    ).rejects.toMatchObject({ status: 422 });
    await expect(removeMember(bcba, curatorMembership)).rejects.toMatchObject({ status: 409 });
  });
});

describe("the Solo plan", () => {
  it("is seeded with exactly one account, a BCBA admin, who sees every client", async () => {
    const team = await withOrg(solo, (tx) => teamList(tx, soloOrg.id));
    expect(team.members).toHaveLength(1);
    expect(team.members[0]).toMatchObject({ role: "BCBA", isAdmin: true });
    expect((await listClients(solo)).clients.map((c) => c.id)).toEqual(soloOrg.clients.map((c) => c.id));
  });

  it("refuses adding staff, care teams and admins on the server, with a plain message", async () => {
    await expect(
      addMember(solo, { email: "helper@solo-practice.test", name: "Helper", role: "RBT" }, ORIGIN),
    ).rejects.toMatchObject({ status: 409, message: SOLO_NO_TEAM });
    await expect(resendInvite(solo, "00000000-0000-4000-8000-000000000000", ORIGIN)).rejects.toMatchObject({
      status: 409,
      message: SOLO_NO_TEAM,
    });
    const c = soloOrg.clients[0]!.id;
    const me = (await withOrg(solo, (tx) => tx.membership.findFirstOrThrow({ where: { orgId: soloOrg.id } })))
      .id;
    await expect(assignStaff(solo, c, { membershipId: me })).rejects.toMatchObject({
      status: 409,
      message: SOLO_NO_CARE_TEAM,
    });
    await expect(unassignStaff(solo, c, "00000000-0000-4000-8000-000000000000")).rejects.toMatchObject({
      status: 409,
    });
    await expect(setMemberAdmin(solo, me, false)).rejects.toMatchObject({ status: 409 });
    expect(await careTeam(solo, c)).toMatchObject({
      solo: true,
      members: [],
      candidates: [],
      canAssign: false,
    });
    expect(await clientsNeedingCareTeam(solo)).toEqual([]);
  });

  it("the database refuses a second account on a Solo practice", async () => {
    await expect(
      withOrg({ orgId: soloOrg.id, userId: null, role: null }, (tx) =>
        tx.membership.create({ data: { orgId: soloOrg.id, userId: userOf("RBT").id, role: "RBT" } }),
      ),
    ).rejects.toThrow(/solo_plan/);
  });

  it("upgrades only through the plan service: self-serve here, 'contact us' where the deployment says so", async () => {
    const prev = process.env.PLAN_UPGRADE;
    try {
      process.env.PLAN_UPGRADE = "contact";
      await expect(requestUpgrade(solo)).rejects.toMatchObject({ status: 403, message: /contact us/ });
      // Not an admin: refused.
      await expect(requestUpgrade({ ...solo, isAdmin: false })).rejects.toMatchObject({ status: 403 });
      delete process.env.PLAN_UPGRADE;
      const since = new Date();
      expect(await requestUpgrade(solo)).toEqual({ plan: "organization", changed: true });
      const rows = await auditSince(solo, since, { action: "org:plan_change" });
      expect(rows[0]!.meta).toMatchObject({ from: "solo", to: "organization", source: "self_serve" });
      expect(rows[0]!.userId).toBe(solo.userId);
      // Back to Solo (an operator's change): allowed with one BCBA only.
      await changePracticePlan(solo, "solo", "operator");
      await expect(changePracticePlan(bcba, "solo", "operator")).rejects.toMatchObject({ status: 409 });
    } finally {
      if (prev === undefined) delete process.env.PLAN_UPGRADE;
      else process.env.PLAN_UPGRADE = prev;
      await changePracticePlan(solo, "solo", "operator");
    }
  });
});

describe("removing a member reassigns their clients", () => {
  it("lists their clients, hands each to the chosen member or leaves it, and ends their sessions now", async () => {
    const leaving = await joinedMember(bcba, "leaving.rbt@sample-practice.test", "Leaving RBT", "RBT");
    const c1 = clientId("client1");
    const c2 = clientId("client2");
    await assignStaff(bcba, c1, { membershipId: leaving.id, caseRole: "direct" });
    await assignStaff(bcba, c2, { membershipId: leaving.id });
    const load = await memberCaseload(bcba, leaving.id);
    expect(load.clients.map((c) => c.clientId).sort()).toEqual([c1, c2].sort());
    expect(load.candidates.map((c) => c.membershipId)).not.toContain(leaving.id);
    expect(load.candidates.map((c) => c.membershipId)).toContain(membershipOf("BCaBA"));
    expect(await resolveSession(leaving.sessionToken)).toMatchObject({ session: { userId: leaving.userId } });
    // Only an admin may remove.
    await expect(removeMember(rbt, leaving.id, {})).rejects.toMatchObject({ status: 403 });
    const since = new Date();
    const r = await removeMember(bcba, leaving.id, { reassign: { [c1]: membershipOf("BCaBA"), [c2]: null } });
    expect(r).toEqual({ reassigned: 1, leftForLater: 1 });
    // Their session is gone at once (not on its next request).
    expect(await db().authSession.count({ where: { userId: leaving.userId } })).toBe(0);
    const t1 = await careTeam(bcba, c1);
    expect(t1.members.find((m) => m.membershipId === membershipOf("BCaBA"))).toMatchObject({
      caseRole: "direct",
    });
    expect(t1.members.map((m) => m.membershipId)).not.toContain(leaving.id);
    const removed = await auditSince(bcba, since, { action: "member:remove" });
    expect(removed[0]!.meta).toMatchObject({
      reassigned: [{ clientId: c1, to: membershipOf("BCaBA") }],
      leftForLater: [c2],
      sessionsEnded: 1,
    });
    // Put the seeded care team back (the BCaBA was not on Alpha's team).
    const extra = t1.members.find((m) => m.membershipId === membershipOf("BCaBA"))!;
    await unassignStaff(bcba, c1, extra.id);
  });

  it("refuses a hand-over to someone outside the practice's staff", async () => {
    const leaving = await joinedMember(bcba, "leaving2.rbt@sample-practice.test", "Leaving Two", "RBT");
    await assignStaff(bcba, clientId("client1"), { membershipId: leaving.id });
    await expect(
      removeMember(bcba, leaving.id, { reassign: { [clientId("client1")]: membershipOf("PARENT") } }),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      removeMember(bcba, leaving.id, { reassign: { [clientId("client2")]: membershipOf("BCaBA") } }),
    ).rejects.toMatchObject({ status: 422 });
    await removeMember(bcba, leaving.id);
  });
});

describe("Needs a care team", () => {
  it("shows admins every active client nobody is assigned to, until someone is", async () => {
    const c1 = clientId("client1");
    const before = await withOrg(system, (tx) => tx.clientAssignment.findMany({ where: { clientId: c1 } }));
    expect(await clientsNeedingCareTeam(bcba)).not.toContain(c1);
    await withOrg(system, (tx) => tx.clientAssignment.deleteMany({ where: { clientId: c1 } }));
    try {
      expect(await clientsNeedingCareTeam(bcba)).toContain(c1);
      // Not an admin: no such alert.
      expect(await clientsNeedingCareTeam(ctxAs("AUTH_COORDINATOR"))).toEqual([]);
      expect(await clientsNeedingCareTeam(rbt)).toEqual([]);
    } finally {
      await withOrg(system, (tx) => tx.clientAssignment.createMany({ data: before }));
    }
    expect(await clientsNeedingCareTeam(bcba)).not.toContain(c1);
  });
});

describe("view as (read only)", () => {
  let admin: { token: string; id: string };
  const startAs = (token: string, membershipId: string) =>
    startViewAsRoute(req(token, "POST", "http://localhost/api/view-as", { membershipId }));

  beforeAll(async () => {
    const s = await signIn(userOf("BCBA"));
    admin = { token: s.token, id: s.id };
  });
  afterAll(async () => {
    await exitViewAsRoute(req(admin.token, "DELETE", "http://localhost/api/view-as"));
  });

  it("only an admin may start it, never as a parent or on Solo", async () => {
    const r = await signIn(userOf("RBT"));
    expect((await startAs(r.token, membershipOf("BCaBA"))).status).toBe(403);
    expect((await startAs(admin.token, membershipOf("PARENT"))).status).toBe(403);
    const s = await signIn(soloUser);
    expect((await startAs(s.token, "00000000-0000-4000-8000-000000000000")).status).toBe(404);
  });

  it("gives the admin the RBT's exact scope, audited under the admin with the viewed member", async () => {
    const since = new Date();
    const res = await startAs(admin.token, membershipOf("RBT"));
    expect(res.status).toBe(200);
    const ctx = await ctxFromRequest(req(admin.token));
    expect(ctx).toMatchObject({ userId: userOf("RBT").id, role: "RBT", isAdmin: false });
    expect(ctx.viewAs).toMatchObject({ actorUserId: bcba.userId, actorRole: "BCBA" });
    // Exactly the RBT's clients.
    const ids = (await listClients(ctx)).clients.map((c) => c.id).sort();
    expect(ids).toEqual([clientId("client1"), clientId("client3")].sort());
    // An admin-only read, as the RBT sees it: refused (the RBT may not), and still logged.
    const url = `http://localhost/api/settings/members/${membershipOf("BCaBA")}/caseload`;
    const read = await caseloadRoute(req(admin.token, "GET", url), {
      params: Promise.resolve({ id: membershipOf("BCaBA") }),
    });
    expect(read.status).toBe(403);
    const rows = await auditSince(bcba, since);
    expect(rows.find((r) => r.action === "view_as:start")).toMatchObject({ userId: bcba.userId });
    const viewRead = rows.find((r) => r.action === "view_as:read")!;
    expect(viewRead.userId).toBe(bcba.userId);
    expect(viewRead.meta).toMatchObject({
      viewedAs: userOf("RBT").id,
      route: "/api/settings/members/:id/caseload",
      method: "GET",
    });
    const auto = rows.find((r) => r.action === "read:findMany" && r.entityType === "Client")!;
    expect(auto.userId).toBe(bcba.userId);
    expect(auto.meta).toMatchObject({ viewedAs: userOf("RBT").id, role: "RBT" });
    // No row of this view is attributed to the RBT.
    expect(rows.some((r) => r.userId === userOf("RBT").id)).toBe(false);
  });

  it("the database itself refuses a write in a view-as transaction", async () => {
    const ctx = await ctxFromRequest(req(admin.token));
    expect(ctx.viewAs).toBeTruthy();
    await expect(
      withOrg(ctx, (tx) =>
        tx.client.update({ where: { id: clientId("client1") }, data: { preferredName: "X" } }),
      ),
    ).rejects.toThrow(/read-only transaction/);
  });

  it("refuses every mutating API route (403, audited), whatever the route", async () => {
    const routes = apiRoutes();
    // Routes outside the api() wrapper are sign-in steps, the health check, and view-as itself; a
    // new one must be added here on purpose.
    expect(routes.filter((r) => !r.wrapped).map((r) => r.route)).toEqual(
      [
        "auth/keepalive",
        "auth/login",
        "auth/logout",
        "auth/mfa",
        "auth/mfa/confirm",
        "auth/mfa/enroll",
        "auth/session",
        "health",
        "links/start",
        "view-as",
      ].sort(),
    );
    const since = new Date();
    let checked = 0;
    for (const r of routes.filter((x) => x.wrapped)) {
      const mod = (await import(r.file)) as Record<string, unknown>;
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        const handler = mod[method] as
          | ((req: Request, route: { params: Promise<Record<string, string>> }) => Promise<Response>)
          | undefined;
        if (!handler) continue;
        const url = `http://localhost/api/${r.route.replace(/\[(\w+)\]/g, (_m, k: string) => (k === "key" ? "goals" : clientId("client1")))}`;
        const params = Object.fromEntries(
          [...r.route.matchAll(/\[(\w+)\]/g)].map(([, k]) => [
            k!,
            k === "key" ? "goals" : clientId("client1"),
          ]),
        );
        const res = await handler(req(admin.token, method, url, {}), { params: Promise.resolve(params) });
        expect(res.status, `${method} ${r.route}`).toBe(403);
        expect(await res.json(), `${method} ${r.route}`).toMatchObject({ viewAs: true, error: /read only/ });
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(50);
    const refused = await auditSince(bcba, since, { action: "view_as:refused" });
    expect(refused).toHaveLength(checked);
    expect(refused.every((r) => r.userId === bcba.userId)).toBe(true);
  });

  it("ends after the fixed maximum, and on Exit", async () => {
    await db().authSession.update({
      where: { id: admin.id },
      data: { viewAsStartedAt: new Date(Date.now() - (VIEW_AS_MAX_MINUTES + 1) * 60_000) },
    });
    const since = new Date();
    const ctx = await ctxFromRequest(req(admin.token));
    expect(ctx.viewAs).toBeUndefined();
    expect(ctx).toMatchObject({ userId: bcba.userId, role: "BCBA" });
    expect((await auditSince(bcba, since, { action: "view_as:end" }))[0]!.meta).toMatchObject({
      reason: "expired",
    });
    expect((await startAs(admin.token, membershipOf("BCaBA"))).status).toBe(200);
    expect((await ctxFromRequest(req(admin.token))).role).toBe("BCaBA");
    // Starting another while one is on is refused.
    expect((await startAs(admin.token, membershipOf("RBT"))).status).toBe(409);
    expect((await exitViewAsRoute(req(admin.token, "DELETE", "http://localhost/api/view-as"))).status).toBe(
      200,
    );
    expect((await ctxFromRequest(req(admin.token))).viewAs).toBeUndefined();
  });

  it("ends when the viewed member is removed", async () => {
    const temp = await joinedMember(bcba, "viewed.rbt@sample-practice.test", "Viewed RBT", "RBT");
    expect((await startAs(admin.token, temp.id)).status).toBe(200);
    expect((await ctxFromRequest(req(admin.token))).userId).toBe(temp.userId);
    await removeMember(bcba, temp.id);
    const ctx = await ctxFromRequest(req(admin.token));
    expect(ctx.viewAs).toBeUndefined();
    expect(ctx.userId).toBe(bcba.userId);
  });
});

/** Every API route file, and whether it goes through the api() wrapper (src/lib/server/api.ts). */
function apiRoutes() {
  const root = path.resolve(__dirname, "../../src/app/api");
  const out: { route: string; file: string; wrapped: boolean }[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = path.join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name === "route.ts") {
        const src = readFileSync(p, "utf8");
        out.push({
          route: path.relative(root, dir).split(path.sep).join("/"),
          file: p,
          wrapped: /from "@\/lib\/server\/api"/.test(src) && /\bapi(<[^>]*>)?\(/.test(src),
        });
      }
    }
  };
  walk(root);
  return out.sort((a, b) => a.route.localeCompare(b.route));
}

describe("the admin add-on never writes a field group the role cannot see", () => {
  const c1 = clientId("client1");
  const stored = () =>
    withOrg(bcba, (tx) =>
      tx.client.findUniqueOrThrow({
        where: { id: c1 },
        select: { dob: true, guardians: true, preferredName: true, payors: true },
      }),
    );

  it("an admin BCaBA or RBT can't change the date of birth or the custody and signer flags", async () => {
    await setMemberAdmin(bcba, membershipOf("BCaBA"), true);
    await setMemberAdmin(bcba, membershipOf("RBT"), true);
    const before = await stored();
    try {
      const bcabaAdmin = { ...ctxAs("BCaBA"), isAdmin: true };
      const rbtAdmin = { ...ctxAs("RBT"), isAdmin: true };
      const guardians = [{ name: "Pat Test", relationship: "parent", legalCustody: false, canSign: false }];
      await expect(updateClient(bcabaAdmin, c1, { guardians })).rejects.toMatchObject({ status: 403 });
      await expect(updateClient(rbtAdmin, c1, { dob: "2020-01-01" })).rejects.toMatchObject({ status: 403 });
      await expect(updateClient(rbtAdmin, c1, { guardians })).rejects.toMatchObject({ status: 403 });
      // Fields the role does see still save, and leave the hidden ones as they were.
      await updateClient(bcabaAdmin, c1, { preferredName: "Admin edit" });
      const after = await stored();
      expect(after.preferredName).toBe("Admin edit");
      expect(after.dob).toEqual(before.dob);
      expect(after.guardians).toEqual(before.guardians);
    } finally {
      await updateClient(bcba, c1, { preferredName: before.preferredName });
      await setMemberAdmin(bcba, membershipOf("BCaBA"), false);
      await setMemberAdmin(bcba, membershipOf("RBT"), false);
    }
  });

  it("an admin BCaBA edits insurance without touching the member ID; an admin RBT can't manage insurance", async () => {
    await setMemberAdmin(bcba, membershipOf("BCaBA"), true);
    await setMemberAdmin(bcba, membershipOf("RBT"), true);
    const row = (await stored()).payors.find((p) => p.priority === "primary")!;
    const body = {
      payorId: row.payorId,
      priority: row.priority,
      planName: row.planName,
      planType: row.planType === "unknown" ? null : row.planType,
      planState: row.planState,
      secondaryDocsSigned: row.secondaryDocsSigned,
    };
    try {
      const bcabaAdmin = { ...ctxAs("BCaBA"), isAdmin: true };
      const rbtAdmin = { ...ctxAs("RBT"), isAdmin: true };
      await expect(
        saveClientPayor(bcabaAdmin, c1, row.id, { ...body, memberId: "SYN-OVERWRITE" }),
      ).rejects.toMatchObject({ status: 403 });
      await saveClientPayor(bcabaAdmin, c1, row.id, { ...body, planName: "Edited by admin" });
      const after = (await stored()).payors.find((p) => p.id === row.id)!;
      expect(after.planName).toBe("Edited by admin");
      expect(after.memberId).toBe(row.memberId);
      await expect(saveClientPayor(rbtAdmin, c1, row.id, body)).rejects.toMatchObject({ status: 403 });
    } finally {
      await saveClientPayor(bcba, c1, row.id, { ...body, memberId: row.memberId });
      await setMemberAdmin(bcba, membershipOf("BCaBA"), false);
      await setMemberAdmin(bcba, membershipOf("RBT"), false);
    }
  });
});

describe("the last-admin rule holds under concurrent changes", () => {
  it("two admins taking the add-on from each other at once: one is refused, one admin remains", async () => {
    await setMemberAdmin(bcba, membershipOf("AUTH_COORDINATOR"), true);
    const coordAdmin = { ...ctxAs("AUTH_COORDINATOR"), isAdmin: true };
    try {
      for (let i = 0; i < 3; i++) {
        const results = await Promise.allSettled([
          setMemberAdmin(bcba, membershipOf("AUTH_COORDINATOR"), false),
          setMemberAdmin(coordAdmin, membershipOf("BCBA"), false),
        ]);
        expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
        const admins = await withOrg(system, (tx) =>
          tx.membership.count({ where: { orgId: org.id, isAdmin: true } }),
        );
        expect(admins).toBe(1);
        // Back to two admins for the next round.
        await withOrg(system, (tx) =>
          tx.membership.updateMany({
            where: { id: { in: [membershipOf("BCBA"), membershipOf("AUTH_COORDINATOR")] } },
            data: { isAdmin: true },
          }),
        );
      }
    } finally {
      await withOrg(system, (tx) =>
        tx.membership.update({ where: { id: membershipOf("BCBA") }, data: { isAdmin: true } }),
      );
      await setMemberAdmin(bcba, membershipOf("AUTH_COORDINATOR"), false);
    }
  });
});

describe("a platform curator is never a practice admin", () => {
  const owner = new PrismaClient({ datasourceUrl: process.env.DIRECT_DATABASE_URL });
  afterAll(() => owner.$disconnect());
  const curatorMembership = () =>
    withOrg(bcba, (tx) =>
      tx.membership.findFirstOrThrow({ where: { orgId: org.id, userId: curatorUser.id } }),
    );
  /** An admin flag left on a curator's membership (as an older migration could leave it). */
  const forceAdmin = (id: string, on: boolean) =>
    withOrg(system, (tx) => tx.membership.update({ where: { id }, data: { isAdmin: on } }));

  it("an admin flag on a curator's membership gives no admin powers and doesn't count as the last admin", async () => {
    const m = await curatorMembership();
    await forceAdmin(m.id, true);
    try {
      await expect(setMemberAdmin(bcba, membershipOf("BCBA"), false)).rejects.toMatchObject({
        status: 409,
        message: /last admin/,
      });
      const s = await signIn(curatorUser);
      expect(await ctxFromRequest(req(s.token))).toMatchObject({ isAdmin: false, isPlatformCurator: true });
    } finally {
      await forceAdmin(m.id, false);
    }
  });

  it("granting the curator flag takes the admin add-on off, and is refused for a practice's last admin", async () => {
    const coord = userOf("AUTH_COORDINATOR");
    await setMemberAdmin(bcba, membershipOf("AUTH_COORDINATOR"), true);
    try {
      await setPlatformCurator(owner, coord.email, true, "test");
      const m = await withOrg(system, (tx) =>
        tx.membership.findUniqueOrThrow({ where: { id: membershipOf("AUTH_COORDINATOR") } }),
      );
      expect(m.isAdmin).toBe(false);
      const logged = await withOrg(bcba, (tx) =>
        tx.auditEvent.findFirst({
          where: { action: "member:admin", entityId: membershipOf("AUTH_COORDINATOR") },
          orderBy: { createdAt: "desc" },
        }),
      );
      expect(logged?.meta).toMatchObject({ from: true, to: false, reason: "platform_curator" });
    } finally {
      await setPlatformCurator(owner, coord.email, false, "test");
      await setMemberAdmin(bcba, membershipOf("AUTH_COORDINATOR"), false).catch(() => undefined);
    }
    // The BCBA is the only admin: the flag is refused and nothing changes.
    await expect(setPlatformCurator(owner, userOf("BCBA").email, true, "test")).rejects.toMatchObject({
      status: 409,
    });
    const u = await db().user.findUniqueOrThrow({ where: { id: userOf("BCBA").id } });
    expect(u.isPlatformCurator).toBe(false);
  });
});
