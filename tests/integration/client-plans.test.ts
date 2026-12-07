import { beforeAll, describe, expect, it } from "vitest";
import { ClientNotFoundError } from "@/lib/access/clients";
import { withOrg } from "@/lib/db";
import { ForbiddenError } from "@/lib/log";
import { assignStaff } from "@/lib/services/assignments";
import { clientPlans } from "@/lib/services/client-plans";
import { createPlan } from "@/lib/services/plans";
import { createClient } from "@/lib/services/records";
import { ctxAs, membershipOf } from "../helpers/ctx";
import { AS_OF, dataset } from "../helpers/synthetic-eval";

const bcba = ctxAs("BCBA");
const bcaba = ctxAs("BCaBA");
const other = dataset.orgs[1]!;
const otherBcba = { orgId: other.id, userId: other.users[0]!.id, role: "BCBA" as const };

const fictional = {
  firstName: "Tabby",
  lastName: "Plantab",
  dob: "2021-05-03",
  serviceAddress: { line1: "1 Fiction Ln", city: "Example City", state: "GA", zip: "30000" },
  guardians: [{ name: "Pat Plantab", relationship: "mother", legalCustody: true, canSign: true }],
  fictional: true,
};

let cid: string;
let first: string;
let second: string;

beforeAll(async () => {
  cid = (await createClient(bcba, fictional, AS_OF)).id;
});

describe("the Treatment plan tab's list", () => {
  it("is empty for a client with no plan, and offers the initial plan first", async () => {
    const r = await clientPlans(bcba, cid);
    expect(r.current).toBeNull();
    expect(r.earlier).toEqual([]);
    expect(r.initialFirst).toBe(true);
    expect(r.client.id).toBe(cid);
  });

  it("shows the newest open plan as current and the rest newest first", async () => {
    first = (await createPlan(bcba, cid, "initial")).id;
    second = (await createPlan(bcba, cid, "reauth")).id;
    const r = await clientPlans(bcba, cid);
    expect(r.current).toMatchObject({ id: second, type: "reauth", packet: "not_exported", approved: 0 });
    expect(r.current!.sections).toBeGreaterThan(0);
    expect(r.earlier.map((p) => p.id)).toEqual([first]);
    // The older plan is not submitted: still open, and marked so on the list.
    expect(r.current!.open).toBe(true);
    expect(r.earlier[0]!.open).toBe(true);
    // Still no authorization on file: the initial plan stays the suggested one.
    expect(r.initialFirst).toBe(true);
  });

  it("counts approved sections and the packet state; a submitted plan moves to earlier plans", async () => {
    await withOrg(bcba, async (tx) => {
      const s = await tx.planSection.findFirstOrThrow({
        where: { planId: first },
        orderBy: { ordinal: "asc" },
      });
      await tx.planSection.update({ where: { id: s.id }, data: { state: "approved" } });
      await tx.packet.create({
        data: { orgId: bcba.orgId, planId: second, status: "submitted", exportedAt: new Date() },
      });
    });
    const r = await clientPlans(bcba, cid);
    // The newest plan was submitted: the open one before it is current now.
    expect(r.current).toMatchObject({ id: first, type: "initial", approved: 1, packet: "not_exported" });
    expect(r.earlier).toHaveLength(1);
    expect(r.earlier[0]).toMatchObject({ id: second, packet: "submitted", open: false });

    await withOrg(bcba, (tx) =>
      tx.packet.create({
        data: { orgId: bcba.orgId, planId: first, status: "ready", exportedAt: new Date() },
      }),
    );
    expect((await clientPlans(bcba, cid)).current).toMatchObject({ id: first, packet: "exported" });
  });

  it("another practice cannot list them (RLS), even by reading plans directly", async () => {
    await expect(clientPlans(otherBcba, cid)).rejects.toThrow();
    const rows = await withOrg(otherBcba, (tx) => tx.plan.findMany({ where: { clientId: cid } }));
    expect(rows).toEqual([]);
  });

  it("follows the care team: a BCaBA sees the list only once assigned; RBTs and parents never", async () => {
    await expect(clientPlans(bcaba, cid)).rejects.toBeInstanceOf(ClientNotFoundError);
    await assignStaff(bcba, cid, { membershipId: membershipOf("BCaBA") });
    const r = await clientPlans(bcaba, cid);
    expect([r.current!.id, ...r.earlier.map((p) => p.id)]).toEqual([first, second]);
    await expect(clientPlans(ctxAs("RBT"), cid)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(clientPlans(ctxAs("PARENT"), cid)).rejects.toBeInstanceOf(ForbiddenError);
    // The coordinator sees every client's plans.
    expect((await clientPlans(ctxAs("AUTH_COORDINATOR"), cid)).current!.id).toBe(first);
  });
});
