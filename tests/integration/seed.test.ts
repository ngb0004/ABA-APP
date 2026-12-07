import { describe, expect, it } from "vitest";
import { withOrg } from "@/lib/db";
import { addDays, addMonths, toDay } from "@/lib/dates";
import { seedAll } from "../../seed/synthetic/index";
import { dataset } from "../helpers/synthetic-eval";

const TABLES = [
  "client",
  "diagnosis",
  "client_payor",
  "benefits_check",
  "attachment",
  "authorization",
  "authorization_unit",
  "service_session",
  "intake",
  "vbmapp_administration",
  "milestone_score",
  "assessment",
  "assessment_score",
  "assessment_item_score",
  "payor",
  "payor_rule",
  "goal_template",
  "goal",
  "goal_data_point",
  "membership",
];

async function counts(orgId: string) {
  return withOrg({ orgId, userId: null, role: null }, async (tx) => {
    const out: Record<string, number> = {};
    for (const t of TABLES)
      out[t] = Number(
        (await tx.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*)::bigint AS n FROM "${t}"`))[0]!.n,
      );
    return out;
  });
}

describe("synthetic seed", () => {
  it("is idempotent", async () => {
    // Seed twice: earlier tests may have changed the data, so compare seed-to-seed.
    await seedAll(dataset.asOf);
    const before = await Promise.all(dataset.orgs.map((o) => counts(o.id)));
    await seedAll(dataset.asOf);
    const after = await Promise.all(dataset.orgs.map((o) => counts(o.id)));
    expect(after).toEqual(before);
    expect(before[0]!.client).toBe(4);
    expect(before[0]!.goal_template).toBe(54);
    expect(before[0]!.vbmapp_administration).toBe(5); // Client 2 has two
    // Client 1: ABLLS-R; Client 2: AFLS and an ABLLS-R with item scores; Client 3: Vineland-3
    // twice, SRS-2, PDDBI, PSI-4.
    expect(before[0]!.assessment).toBe(8);
    expect(before[0]!.assessment_item_score).toBeGreaterThan(0);
    expect(before[1]!.assessment).toBe(0);
  });

  it("seeds one inactive client (Golf, transferred) and keeps the rest active", async () => {
    const rows = await withOrg({ orgId: dataset.orgs[0]!.id, userId: null, role: null }, (tx) =>
      tx.client.findMany({
        select: { firstName: true, status: true, inactiveReason: true, inactiveSince: true },
      }),
    );
    const golf = rows.find((c) => c.firstName === "Golf")!;
    expect(golf).toMatchObject({ status: "inactive", inactiveReason: "transferred" });
    expect(toDay(golf.inactiveSince!) <= dataset.asOf).toBe(true);
    expect(rows.filter((c) => c.firstName !== "Golf").every((c) => c.status === "active")).toBe(true);
  });

  it("marks every client synthetic with SYN- member IDs and fictional names", async () => {
    for (const o of dataset.orgs) {
      const rows = await withOrg({ orgId: o.id, userId: null, role: null }, (tx) =>
        tx.client.findMany({ include: { payors: true } }),
      );
      for (const c of rows) {
        expect(c.isSynthetic).toBe(true);
        expect(c.lastName).toMatch(/^(Testchild|Otherorg|Solotest)$/);
        for (const p of c.payors) expect(p.memberId).toMatch(/^SYN-/);
      }
    }
  });

  it("records plan types on insurance and syncs payor states from the YAML", async () => {
    const ctx = { orgId: dataset.orgs[0]!.id, userId: null, role: null };
    const rows = await withOrg(ctx, (tx) => tx.clientPayor.findMany({ include: { payor: true } }));
    const byPayor = Object.fromEntries(rows.map((r) => [r.payor.key, r]));
    expect(byPayor.amerigroup).toMatchObject({ planType: "medicaid_managed_care", planState: "GA" });
    expect(byPayor.cigna_evernorth).toMatchObject({ planType: "commercial_fully_insured" });
    expect(byPayor.tricare_east).toMatchObject({ planType: "tricare", planState: null });
    expect(byPayor.amerigroup!.payor).toMatchObject({
      states: ["GA"],
      lineOfBusiness: "medicaid_managed_care",
    });
    expect(byPayor.tricare_east!.payor).toMatchObject({ states: [], lineOfBusiness: "tricare" });
  });

  it("records one benefits check on each client's primary insurance, within the current authorization", async () => {
    for (const o of dataset.orgs) {
      const rows = await withOrg({ orgId: o.id, userId: null, role: null }, (tx) =>
        tx.client.findMany({
          include: { payors: { include: { benefitsChecks: true } }, authorizations: true },
        }),
      );
      for (const c of rows) {
        const primary = c.payors.find((p) => p.priority === "primary")!;
        expect(primary.benefitsChecks).toHaveLength(1);
        const check = primary.benefitsChecks[0]!;
        expect(check.payorId).toBe(primary.payorId);
        const auth = c.authorizations[0]!;
        expect(check.checkedOn >= auth.startDate && check.checkedOn <= auth.endDate).toBe(true);
        expect(toDay(check.checkedOn) <= dataset.asOf).toBe(true);
        for (const p of c.payors.filter((x) => x.priority !== "primary"))
          expect(p.benefitsChecks).toEqual([]);
      }
    }
  });

  it("gives each client 26 weeks of goal data and Client 3 a caregiver-training shortfall", () => {
    const [c1, c2, c3] = dataset.orgs[0]!.clients;
    for (const c of [c1!, c2!, c3!])
      for (const g of c.goals) {
        const first = g.dataPoints[0]!.date;
        const last = g.dataPoints.at(-1)!.date;
        expect((Date.parse(last) - Date.parse(first)) / 86400000).toBeGreaterThan(24 * 7);
      }
    expect(c3!.sessions.filter((s) => s.cptCode === "97156")).toHaveLength(3);
  });

  it("stores the synthetic assessments confirmed by the BCBA, with Client 3's TRICARE measures staggered", async () => {
    const ctx = { orgId: dataset.orgs[0]!.id, userId: null, role: null };
    const c3 = dataset.orgs[0]!.clients.find((c) => c.key === "client3")!;
    const rows = await withOrg(ctx, (tx) =>
      tx.assessment.findMany({ where: { clientId: c3.id }, include: { scores: true } }),
    );
    expect(rows).toHaveLength(5);
    for (const r of rows) {
      expect(r.status).toBe("confirmed");
      expect(r.reviewerId).toBeTruthy();
      expect(r.scores.length).toBeGreaterThan(0);
    }
    const on = (k: string) =>
      toDay(
        rows.filter((r) => r.typeKey === k).sort((a, b) => +b.administeredOn - +a.administeredOn)[0]!
          .administeredOn,
      );
    // Six-month measures: the PDDBI is past due, the PSI-4 falls due within the next month.
    expect(addMonths(on("pddbi"), 6) < dataset.asOf).toBe(true);
    const psiDue = addMonths(on("psi_4"), 6);
    expect(psiDue > dataset.asOf && psiDue <= addDays(dataset.asOf, 30)).toBe(true);
    // Yearly measures are current.
    expect(addMonths(on("vineland_3"), 12) > dataset.asOf).toBe(true);
    expect(addMonths(on("srs_2"), 12) > dataset.asOf).toBe(true);
  });
});
