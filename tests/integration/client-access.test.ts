import { beforeAll, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ token: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (jar.token ? { value: jar.token } : undefined) }),
  headers: async () => new Headers(),
}));

import type { Role } from "@prisma/client";
import { CLIENT_SCOPE, clientScope, ClientNotFoundError } from "@/lib/access/clients";
import { loginWithPassword, SESSION_COOKIE, verifyMfa } from "@/lib/auth/session";
import { withOrg, type OrgCtx } from "@/lib/db";
import { ForbiddenError } from "@/lib/log";
import { POST as addSessionRoute } from "@/app/api/clients/[id]/sessions/route";
import { assignStaff, careTeam, unassignStaff } from "@/lib/services/assignments";
import { listAssessments } from "@/lib/services/assessments";
import { clientStatusSummary } from "@/lib/services/client-status";
import { caseload, clientDetail, listClients } from "@/lib/services/clients";
import { goalNamesView, goalsView } from "@/lib/services/goals";
import { packetView } from "@/lib/services/packets";
import { createPlan, planView, RESTRICTED_STATEMENT_ITEM, setSectionItem } from "@/lib/services/plans";
import { addDataPoint, addSession, clientRecords } from "@/lib/services/records";
import { clientRequirements } from "@/lib/services/requirements";
import { ROLE_FIELD_GROUPS } from "@/lib/sensitivity";
import { clientId, ctxAs, membershipOf, org, userOf } from "../helpers/ctx";
import { AS_OF, dataset } from "../helpers/synthetic-eval";
import { freshCode } from "../helpers/totp";

const bcba = ctxAs("BCBA");
const rbt = ctxAs("RBT");
const bcaba = ctxAs("BCaBA");
const coord = ctxAs("AUTH_COORDINATOR");
type Key = "client1" | "client2" | "client3";
const golf = () => org.clients.find((c) => c.key === "client4")!.id;

/** Seeded care teams (seed/synthetic/dataset.ts): what each role should see. */
const SEEN: Record<"BCBA" | "AUTH_COORDINATOR" | "BCaBA" | "RBT", Key[]> = {
  BCBA: ["client1", "client2", "client3"],
  AUTH_COORDINATOR: ["client1", "client2", "client3"],
  BCaBA: ["client2", "client3"],
  RBT: ["client1", "client3"],
};
const ALL: Key[] = ["client1", "client2", "client3"];

const deniedSince = (since: Date, entityId?: string) =>
  withOrg(bcba, (tx) =>
    tx.auditEvent.findMany({
      where: { action: "access:denied", createdAt: { gte: since }, ...(entityId ? { entityId } : {}) },
    }),
  );

async function goalOf(key: Key) {
  return withOrg(bcba, (tx) => tx.goal.findFirstOrThrow({ where: { clientId: clientId(key) } }));
}

describe("the access rule", () => {
  it("is one table: BCBA and coordinator see all, BCaBA and RBT their assigned clients, parents none", () => {
    expect(CLIENT_SCOPE).toEqual({
      BCBA: "all",
      AUTH_COORDINATOR: "all",
      BCaBA: "assigned",
      RBT: "assigned",
      PARENT: "none",
    });
    expect(clientScope(null)).toBe("none");
  });

  it("the database function agrees with it for every role", async () => {
    for (const role of Object.keys(CLIENT_SCOPE) as Role[]) {
      const [row] = await withOrg(
        { orgId: org.id, userId: userOf("PARENT").id, role },
        (tx) => tx.$queryRaw<{ all: boolean }[]>`SELECT app_sees_all_clients() AS all`,
      );
      expect(row!.all, role).toBe(CLIENT_SCOPE[role] === "all");
    }
  });
});

describe("client lists follow the care team", () => {
  it.each(Object.entries(SEEN))("%s sees exactly their clients on the clients page", async (role, keys) => {
    const { clients, counts } = await listClients(ctxAs(role as Role), "active");
    const seeded = clients.map((c) => c.id).filter((id) => dataset.orgs[0]!.clients.some((s) => s.id === id));
    expect(seeded.sort()).toEqual(keys.map((k) => clientId(k)).sort());
    if (role === "RBT" || role === "BCaBA") expect(counts.active).toBe(keys.length);
  });

  it("only the all-client roles see the inactive client", async () => {
    expect((await listClients(rbt, "inactive")).clients).toEqual([]);
    expect((await listClients(rbt, "active")).counts.inactive).toBe(0);
    expect((await listClients(bcba, "inactive")).clients.map((c) => c.id)).toContain(golf());
  });

  it("the caseload lists the RBT's own clients, with no payor due dates", async () => {
    const c = await caseload(rbt, AS_OF);
    expect(c.clients.map((x) => x.id).sort()).toEqual(SEEN.RBT.map((k) => clientId(k)).sort());
    expect(c.events).toEqual([]);
    expect(c.inactiveCount).toBe(0);
    expect((await caseload(bcba, AS_OF)).events.length).toBeGreaterThan(0);
  });

  it("an RBT with no assignments sees an empty list", async () => {
    // The RBT's user claiming a role it does not hold in this practice: no assignment matches.
    const stale: OrgCtx = { ...rbt, role: "BCaBA" };
    expect((await listClients(stale, "active")).clients).toEqual([]);
  });
});

describe("access matrix: role × service, assigned vs unassigned", () => {
  const reads: [string, (ctx: OrgCtx, key: Key) => Promise<unknown>][] = [
    ["client page", (ctx, k) => clientDetail(ctx, clientId(k), AS_OF)],
    ["records", (ctx, k) => clientRecords(ctx, clientId(k))],
    ["assessments", (ctx, k) => listAssessments(ctx, clientId(k))],
    ["status", (ctx, k) => clientStatusSummary(ctx, clientId(k))],
    ["care team", (ctx, k) => careTeam(ctx, clientId(k))],
  ];
  for (const [role, keys] of Object.entries(SEEN))
    for (const [name, read] of reads)
      it(`${role}: ${name}`, async () => {
        const ctx = ctxAs(role as Role);
        for (const k of ALL) {
          const p = read(ctx, k);
          if (keys.includes(k)) await expect(p, `${k}`).resolves.toBeTruthy();
          else await expect(p, `${k}`).rejects.toBeInstanceOf(ClientNotFoundError);
        }
      });

  it("goals and data entry: an RBT works on assigned clients only", async () => {
    await expect(goalsView(rbt, clientId("client1"), AS_OF)).resolves.toBeTruthy();
    await expect(goalsView(rbt, clientId("client2"), AS_OF)).rejects.toMatchObject({ status: 404 });
    const unassigned = await goalOf("client2");
    await expect(
      addDataPoint(rbt, unassigned.id, { date: "2026-10-20", value: 50 }, AS_OF),
    ).rejects.toMatchObject({
      status: 404,
    });
    const auth = await withOrg(bcba, (tx) =>
      tx.authorization.findFirstOrThrow({ where: { clientId: clientId("client2") } }),
    );
    await expect(
      addSession(
        rbt,
        clientId("client2"),
        {
          authorizationId: auth.id,
          cptCode: "97153",
          date: "2026-10-20",
          startMinute: 540,
          units: 4,
          providerRole: "RBT",
          providerId: "RBT-A",
        },
        AS_OF,
      ),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("plans: a BCaBA opens plans of assigned clients only; RBTs work from goals, not plans", async () => {
    const assigned = (await createPlan(bcba, clientId("client2"), "reauth")).id;
    const unassigned = (await createPlan(bcba, clientId("client1"), "reauth")).id;
    await expect(planView(bcaba, assigned, AS_OF)).resolves.toBeTruthy();
    await expect(planView(bcaba, unassigned, AS_OF)).rejects.toBeInstanceOf(ClientNotFoundError);
    await expect(planView(rbt, unassigned, AS_OF)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(planView(coord, unassigned, AS_OF)).resolves.toBeTruthy();
    // The packet is the payor submission: BCBA and coordinator.
    await expect(packetView(coord, assigned, AS_OF)).resolves.toBeTruthy();
    await expect(packetView(bcaba, assigned, AS_OF)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("payor requirements: BCaBA on assigned clients, never RBTs", async () => {
    await expect(clientRequirements(bcaba, clientId("client2"), AS_OF)).resolves.toBeTruthy();
    await expect(clientRequirements(bcaba, clientId("client1"), AS_OF)).rejects.toMatchObject({
      status: 404,
    });
    await expect(clientRequirements(rbt, clientId("client1"), AS_OF)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("the database refuses an unassigned client (RLS)", () => {
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();

  it("raw queries as an RBT return only assigned clients and their records", async () => {
    const mine = SEEN.RBT.map((k) => clientId(k)).sort();
    const clients = await withOrg(rbt, (tx) => tx.$queryRaw<{ id: string }[]>`SELECT id::text FROM client`);
    expect(ids(clients)).toEqual(mine);
    for (const table of ["goal", "service_session", "authorization", "intake", "diagnosis", "client_payor"]) {
      const rows = await withOrg(rbt, (tx) =>
        tx.$queryRawUnsafe<{ cid: string }[]>(`SELECT DISTINCT "clientId"::text AS cid FROM "${table}"`),
      );
      expect(
        rows.every((r) => mine.includes(r.cid)),
        table,
      ).toBe(true);
      expect(rows.length, table).toBeGreaterThan(0);
    }
    // Child tables reached through a parent.
    const points = await withOrg(
      rbt,
      (tx) =>
        tx.$queryRaw<{ cid: string }[]>`
        SELECT DISTINCT g."clientId"::text AS cid FROM goal_data_point p
        JOIN goal g ON g.id = p."goalId"`,
    );
    expect(points.every((r) => mine.includes(r.cid))).toBe(true);
    const allPoints = await withOrg(
      rbt,
      (tx) => tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM goal_data_point`,
    );
    const bcbaPoints = await withOrg(
      bcba,
      (tx) => tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM goal_data_point`,
    );
    expect(allPoints[0]!.n).toBeLessThan(bcbaPoints[0]!.n);
  });

  it("a direct read of an unassigned client finds nothing, even by id", async () => {
    const unassigned = clientId("client2");
    expect(await withOrg(rbt, (tx) => tx.client.findUnique({ where: { id: unassigned } }))).toBeNull();
    expect(await withOrg(rbt, (tx) => tx.goal.findMany({ where: { clientId: unassigned } }))).toEqual([]);
    expect(
      await withOrg(
        rbt,
        (tx) =>
          tx.$queryRaw<
            unknown[]
          >`SELECT * FROM milestone_score m JOIN vbmapp_administration a ON a.id = m."administrationId" WHERE a."clientId" = ${unassigned}::uuid`,
      ),
    ).toEqual([]);
  });

  it("refuses writes into an unassigned client's records", async () => {
    const unassigned = clientId("client2");
    await expect(
      withOrg(rbt, (tx) =>
        tx.attachment.create({ data: { orgId: org.id, clientId: unassigned, kind: "other", title: "x" } }),
      ),
    ).rejects.toThrow(/row-level security/i);
    const updated = await withOrg(rbt, (tx) =>
      tx.client.updateMany({ where: { id: unassigned }, data: { preferredName: "hijack" } }),
    );
    expect(updated.count).toBe(0);
  });

  it("a signed-in user without a role sees no client; system work (no user, no role) sees all", async () => {
    const none = await withOrg({ orgId: org.id, userId: userOf("RBT").id, role: null }, (tx) =>
      tx.client.findMany(),
    );
    expect(none).toEqual([]);
    const system = await withOrg({ orgId: org.id, userId: null, role: null }, (tx) => tx.client.findMany());
    expect(system.length).toBeGreaterThanOrEqual(4);
    const parent = await withOrg(ctxAs("PARENT"), (tx) => tx.client.findMany());
    expect(parent).toEqual([]);
  });
});

describe("unassigned access is a 404, audited as access:denied", () => {
  it("a service refusal writes one row with the client id and the reason, never a name", async () => {
    const since = new Date();
    const target = clientId("client2");
    await expect(clientDetail(rbt, target, AS_OF)).rejects.toMatchObject({
      status: 404,
      message: "Not found",
    });
    const rows = await deniedSince(since, target);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: userOf("RBT").id, orgId: org.id, entityType: "Client" });
    expect(rows[0]!.meta).toMatchObject({ status: 404, reason: "client_not_assigned", role: "RBT" });
    const c = dataset.orgs[0]!.clients.find((x) => x.id === target)!;
    expect(JSON.stringify(rows[0])).not.toContain(c.lastName);
  });

  it("a record of an unassigned client (a goal) is refused under its own id", async () => {
    const since = new Date();
    const g = await goalOf("client2");
    await expect(addDataPoint(rbt, g.id, { date: "2026-10-20", value: 50 }, AS_OF)).rejects.toMatchObject({
      status: 404,
    });
    const rows = await deniedSince(since, g.id);
    expect(rows.map((r) => r.entityType)).toEqual(["Goal"]);
  });

  it("over HTTP: 404 and exactly one access:denied row", async () => {
    const u = userOf("RBT");
    const s = await loginWithPassword(u.email, u.password);
    const token = (await verifyMfa(s!.token, await freshCode(u.email, u.totpSecret)))!.token;
    const since = new Date();
    const target = clientId("client2");
    const auth = await withOrg(bcba, (tx) =>
      tx.authorization.findFirstOrThrow({ where: { clientId: target } }),
    );
    const res = await addSessionRoute(
      new Request(`http://x/api/clients/${target}/sessions`, {
        method: "POST",
        headers: { cookie: `${SESSION_COOKIE}=${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          authorizationId: auth.id,
          cptCode: "97153",
          date: "2026-10-20",
          startMinute: 540,
          units: 4,
          providerRole: "RBT",
          providerId: "RBT-A",
        }),
      }),
      { params: Promise.resolve({ id: target }) },
    );
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
    expect(await deniedSince(since)).toHaveLength(1);
  });
});

describe("field sensitivity per role", () => {
  it("is a role × group table: BCBA everything, restricted history BCBA only", () => {
    expect(ROLE_FIELD_GROUPS.BCBA).toContain("restricted");
    for (const r of ["BCaBA", "RBT", "AUTH_COORDINATOR", "PARENT"] as const)
      expect(ROLE_FIELD_GROUPS[r]).not.toContain("restricted");
    expect(ROLE_FIELD_GROUPS.RBT).not.toContain("birth_date");
    expect(ROLE_FIELD_GROUPS.RBT).not.toContain("payor");
    expect(ROLE_FIELD_GROUPS.AUTH_COORDINATOR).not.toContain("intake");
    expect(ROLE_FIELD_GROUPS.AUTH_COORDINATOR).not.toContain("clinical");
  });

  it("client page: an RBT gets the age, not the date of birth, and no insurance or payor rules", async () => {
    const d = await clientDetail(rbt, clientId("client1"), AS_OF);
    expect(d.client.dob).toBeNull();
    expect(d.age).toBeGreaterThan(0);
    expect(d.client.payors).toEqual([]);
    expect(d.client.authorizations.every((a) => a.authNumber === "" && a.payor.name === "")).toBe(true);
    expect(d.auth?.authNumber).toBe("");
    expect(d.ruleResults).toEqual([]);
    expect(d.alerts.some((a) => a.source)).toBe(false);
    expect(d.client.guardians.every((g) => !("legalCustody" in g))).toBe(true);
    expect(d.client.plans).toEqual([]);
    expect(JSON.stringify(d)).not.toMatch(/SYN-[A-Z0-9-]*MBR|SYN-AUTH/);
  });

  it("client page: BCaBA without member IDs; coordinator without intake; BCBA with everything", async () => {
    const b = await clientDetail(bcaba, clientId("client2"), AS_OF);
    expect(b.client.dob).toBeInstanceOf(Date);
    expect(b.client.payors.length).toBeGreaterThan(0);
    expect(b.client.payors.every((p) => p.memberId === null)).toBe(true);
    const c = await clientDetail(coord, clientId("client2"), AS_OF);
    expect(c.client.payors.every((p) => typeof p.memberId === "string")).toBe(true);
    expect(c.answers).toEqual({});
    expect(c.client.intakes).toEqual([]);
    expect(c.safety).toEqual([]);
    const full = await clientDetail(bcba, clientId("client2"), AS_OF);
    expect(full.client.dob).toBeInstanceOf(Date);
    expect(full.client.payors.every((p) => typeof p.memberId === "string")).toBe(true);
    expect(Object.keys(full.answers).length).toBeGreaterThan(0);
  });

  it("client page: nothing derived from intake (prior evaluations, availability) reaches the coordinator", async () => {
    let bcbaSawIntake = 0;
    for (const k of ["client1", "client2", "client3"] as const) {
      const full = await clientDetail(bcba, clientId(k), AS_OF);
      if (full.uploads.length || full.availability.available != null) bcbaSawIntake++;
      const c = await clientDetail(coord, clientId(k), AS_OF);
      expect(c.uploads).toEqual([]);
      expect(c.availability.available).toBeNull();
      expect(c.availability.fits).not.toBe(false);
      expect(c.alerts.some((a) => a.message.startsWith("Availability"))).toBe(false);
    }
    expect(bcbaSawIntake).toBeGreaterThan(0);
  });

  it("records: an RBT sees no insurance and no authorization numbers, but can pick an authorization", async () => {
    const r = await clientRecords(rbt, clientId("client1"));
    expect(r.client.payors).toEqual([]);
    expect(r.payors).toEqual([]);
    expect(r.client.dob).toBeNull();
    expect(r.client.authorizations.length).toBeGreaterThan(0);
    expect(r.client.authorizations.every((a) => a.authNumber === "")).toBe(true);
    const full = await clientRecords(bcba, clientId("client1"));
    expect(full.client.payors[0]!.memberId).toMatch(/^SYN-/);
  });

  it("goals: the coordinator gets names and status, never goal text or data", async () => {
    await expect(goalsView(coord, clientId("client1"), AS_OF)).rejects.toBeInstanceOf(ForbiddenError);
    const n = await goalNamesView(coord, clientId("client1"));
    expect(n.goals.length).toBeGreaterThan(0);
    for (const g of n.goals)
      expect(Object.keys(g).sort()).toEqual(["category", "id", "name", "progressStatus", "status"]);
  });

  it("assessments: the coordinator sees which and when, not scores", async () => {
    const a = await listAssessments(coord, clientId("client1"));
    expect(a.scores).toBe(false);
    expect(a.items.length).toBeGreaterThan(0);
    expect(a.items.every((i) => i.scores.length === 0 && i.summary.length === 0 && i.notes === null)).toBe(
      true,
    );
    expect((await listAssessments(rbt, clientId("client1"))).items.some((i) => i.scores.length > 0)).toBe(
      true,
    );
  });

  it("the BCBA's restricted-history statement is shown to the BCBA only", async () => {
    const planId = (await createPlan(bcba, clientId("client3"), "reauth")).id;
    const view = await planView(bcba, planId, AS_OF);
    const section = view.sections.find((s) => s.items.some((i) => i.key === RESTRICTED_STATEMENT_ITEM))!;
    const statement = "Synthetic restricted statement written by the BCBA.";
    await setSectionItem(bcba, planId, section.key, RESTRICTED_STATEMENT_ITEM, "answered", statement);
    const itemOf = (v: Awaited<ReturnType<typeof planView>>) =>
      v.sections.find((s) => s.key === section.key)!.items.find((i) => i.key === RESTRICTED_STATEMENT_ITEM)!;
    expect(itemOf(await planView(bcba, planId, AS_OF)).note).toBe(statement);
    for (const ctx of [bcaba, coord]) {
      const v = await planView(ctx, planId, AS_OF);
      expect(itemOf(v)).toMatchObject({ status: "answered", note: undefined, restricted: true });
      expect(JSON.stringify(v)).not.toContain(statement);
    }
    const p = await packetView(coord, planId, AS_OF);
    expect(JSON.stringify(p)).not.toContain(statement);
    // Only a role that may read it may write it.
    await expect(
      setSectionItem(bcaba, planId, section.key, RESTRICTED_STATEMENT_ITEM, "answered", "x"),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("care team: assignment and removal", () => {
  let assignmentId: string;
  beforeAll(async () => {
    // Golf (inactive) is on nobody's care team in the seed.
    const t = await careTeam(bcba, golf());
    for (const m of t.members) await unassignStaff(bcba, golf(), m.id);
  });

  it("a BCBA assigns an RBT, who then sees the client; audited", async () => {
    await expect(clientStatusSummary(rbt, golf())).rejects.toMatchObject({ status: 404 });
    const since = new Date(Date.now() - 1000);
    const before = await careTeam(bcba, golf());
    expect(before.canAssign).toBe(true);
    expect(before.candidates.map((c) => c.membershipId)).toContain(membershipOf("RBT"));
    expect(before.candidates.every((c) => c.role !== "PARENT")).toBe(true);
    assignmentId = (
      await assignStaff(bcba, golf(), { membershipId: membershipOf("RBT"), caseRole: "direct" })
    ).id;
    await expect(clientStatusSummary(rbt, golf())).resolves.toMatchObject({ status: "inactive" });
    const t = await careTeam(rbt, golf());
    expect(t.canAssign).toBe(false);
    expect(t.candidates).toEqual([]);
    expect(t.members).toEqual([
      expect.objectContaining({ id: assignmentId, role: "RBT", caseRole: "direct", grantsAccess: true }),
    ]);
    const rows = await withOrg(bcba, (tx) =>
      tx.auditEvent.findMany({ where: { createdAt: { gte: since }, entityType: "ClientAssignment" } }),
    );
    const created = rows.find((r) => r.action === "client_assignment:create")!;
    expect(created).toMatchObject({ entityId: assignmentId, userId: userOf("BCBA").id });
    expect(created.meta).toMatchObject({
      clientId: golf(),
      membershipId: membershipOf("RBT"),
      memberRole: "RBT",
    });
    expect(rows.some((r) => r.action.startsWith("write:create"))).toBe(true);
  });

  it("refuses a duplicate, a parent, and anyone but a BCBA", async () => {
    await expect(assignStaff(bcba, golf(), { membershipId: membershipOf("RBT") })).rejects.toMatchObject({
      status: 409,
    });
    await expect(assignStaff(bcba, golf(), { membershipId: membershipOf("PARENT") })).rejects.toMatchObject({
      status: 422,
    });
    await expect(assignStaff(bcba, golf(), { membershipId: "not-a-uuid" })).rejects.toThrow();
    for (const ctx of [rbt, bcaba, coord])
      await expect(assignStaff(ctx, golf(), { membershipId: membershipOf("BCaBA") })).rejects.toBeInstanceOf(
        ForbiddenError,
      );
    await expect(unassignStaff(rbt, golf(), assignmentId)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("removal ends the RBT's access; audited", async () => {
    const since = new Date(Date.now() - 1000);
    await unassignStaff(bcba, golf(), assignmentId);
    await expect(clientStatusSummary(rbt, golf())).rejects.toMatchObject({ status: 404 });
    await expect(unassignStaff(bcba, golf(), assignmentId)).rejects.toMatchObject({ status: 404 });
    const rows = await withOrg(bcba, (tx) =>
      tx.auditEvent.findMany({ where: { createdAt: { gte: since }, action: "client_assignment:delete" } }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entityId: assignmentId });
  });
});
