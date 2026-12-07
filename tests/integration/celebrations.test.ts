import { afterAll, describe, expect, it } from "vitest";
import { db, withOrg } from "@/lib/db";
import {
  goalApprovalProgress,
  planSectionProgress,
  setCelebrationsPreference,
  showCelebrationsFor,
} from "@/lib/services/celebrations";
import {
  approveGoal,
  approveSection,
  createPlan,
  editSection,
  markSectionNotApplicable,
  planView,
  setSectionItem,
} from "@/lib/services/plans";
import { addGoalFromTemplate } from "@/lib/services/misc";
import { createClient } from "@/lib/services/records";
import { AS_OF } from "../helpers/synthetic-eval";
import { clientId, ctxAs, userOf } from "../helpers/ctx";

const bcba = ctxAs("BCBA");
const rbt = ctxAs("RBT");

afterAll(async () => {
  await db().user.updateMany({
    where: { id: { in: [bcba.userId, rbt.userId] } },
    data: { showCelebrations: true },
  });
});

describe("celebrations preference", () => {
  it("is on by default for every user", async () => {
    expect(await showCelebrationsFor(userOf("PARENT").id)).toBe(true);
    expect(await showCelebrationsFor(bcba.userId)).toBe(true);
  });

  it("changes only the signed-in person's own setting, for any role, and is audited", async () => {
    await setCelebrationsPreference(rbt, { showCelebrations: false });
    expect(await showCelebrationsFor(rbt.userId)).toBe(false);
    expect(await showCelebrationsFor(bcba.userId)).toBe(true);
    const events = await withOrg(bcba, (tx) =>
      tx.auditEvent.findMany({
        where: { action: "user:preferences_update", entityId: rbt.userId },
        orderBy: { createdAt: "desc" },
        take: 1,
      }),
    );
    expect(events[0]).toMatchObject({
      userId: rbt.userId,
      entityType: "User",
      meta: { showCelebrations: false, previous: true },
    });
    await setCelebrationsPreference(rbt, { showCelebrations: true });
    expect(await showCelebrationsFor(rbt.userId)).toBe(true);
  });

  it("accepts only a boolean", async () => {
    await expect(setCelebrationsPreference(bcba, { showCelebrations: "no" })).rejects.toThrow();
    await expect(
      setCelebrationsPreference(bcba, { showCelebrations: false, userId: rbt.userId }),
    ).rejects.toThrow();
    expect(await showCelebrationsFor(rbt.userId)).toBe(true);
  });
});

describe("celebration progress", () => {
  it("counts a plan's done sections as the plan page does", async () => {
    const plan = await createPlan(bcba, clientId("client1"), "initial");
    const start = await planSectionProgress(bcba, plan.id);
    expect(start.done).toBe(0);
    expect(start.total).toBeGreaterThan(10);
    await markSectionNotApplicable(bcba, plan.id, "school_plan", "Home services only");
    expect(await planSectionProgress(bcba, plan.id)).toEqual({ done: 1, total: start.total });
  });

  it("counts a client's current goals", async () => {
    const goal = await withOrg(bcba, (tx) =>
      tx.goal.findFirstOrThrow({ where: { clientId: clientId("client1") }, select: { id: true } }),
    );
    const p = await goalApprovalProgress(bcba, goal.id);
    expect(p.total).toBeGreaterThan(0);
    expect(p.done).toBeLessThanOrEqual(p.total);
  });
});

describe("a repeat approval is not a new one (so it is never celebrated twice)", () => {
  it("approving an already-approved section changes nothing and says so", async () => {
    const plan = await createPlan(bcba, clientId("client1"), "initial");
    const v = await planView(bcba, plan.id, AS_OF);
    const s = v.sections.find((x) => x.bcbaOnly && !x.conditional)!;
    await editSection(bcba, plan.id, s.key, "Written and signed by the supervising BCBA.", AS_OF);
    const fresh = (await planView(bcba, plan.id, AS_OF)).sections.find((x) => x.key === s.key)!;
    for (const i of fresh.items.filter((x) => x.status === null))
      await setSectionItem(bcba, plan.id, s.key, i.key, "answered");
    const first = await approveSection(bcba, plan.id, s.key, AS_OF);
    expect(first).toMatchObject({ state: "approved", newlyApproved: true });
    const since = new Date();
    const again = await approveSection(bcba, plan.id, s.key, AS_OF);
    expect(again).toMatchObject({ state: "approved", newlyApproved: false });
    const events = await withOrg(bcba, (tx) =>
      tx.auditEvent.count({
        where: { action: { startsWith: "section:" }, entityId: first.id, createdAt: { gte: since } },
      }),
    );
    expect(events).toBe(0);
  });

  it("marking a section not applicable twice is new only the first time", async () => {
    const plan = await createPlan(bcba, clientId("client1"), "initial");
    const a = await markSectionNotApplicable(bcba, plan.id, "school_plan", "Home services only");
    expect(a.newlyDone).toBe(true);
    const b = await markSectionNotApplicable(bcba, plan.id, "school_plan", "Home services only");
    expect(b.newlyDone).toBe(false);
  });

  it("approving an already-approved goal writes no second approval", async () => {
    // A goal of its own (a fictional client), so no other test's goals change.
    const templateId = (
      await withOrg(bcba, (tx) => tx.goalTemplate.findFirstOrThrow({ orderBy: { domainNumber: "asc" } }))
    ).id;
    const cid = (
      await createClient(
        bcba,
        {
          firstName: "Robin",
          lastName: "Celebrateonce",
          dob: "2021-04-02",
          serviceAddress: { line1: "1 Fiction Ln", city: "Example City", state: "GA", zip: "30000" },
          guardians: [{ name: "Pat Testcase", relationship: "mother", legalCustody: true, canSign: true }],
          fictional: true,
        },
        AS_OF,
      )
    ).id;
    const goal = await addGoalFromTemplate(bcba, cid, templateId);
    await withOrg(bcba, (tx) =>
      tx.goal.update({
        where: { id: goal.id },
        data: {
          objective: "[Client] will mand for items.",
          rationale: "Requesting matters.",
          sd: "",
          targetBehavior: "",
        },
      }),
    );
    const first = await approveGoal(bcba, goal.id);
    expect(first.newlyApproved).toBe(true);
    const before = await withOrg(bcba, (tx) => tx.goal.findUniqueOrThrow({ where: { id: goal.id } }));
    const since = new Date();
    const again = await approveGoal(bcba, goal.id);
    expect(again).toEqual({ updatedAt: before.updatedAt.toISOString(), newlyApproved: false });
    const after = await withOrg(bcba, (tx) => tx.goal.findUniqueOrThrow({ where: { id: goal.id } }));
    expect(after.approvedAt).toEqual(before.approvedAt);
    const events = await withOrg(bcba, (tx) =>
      tx.auditEvent.count({
        where: { action: "goal:approve", entityId: goal.id, createdAt: { gte: since } },
      }),
    );
    expect(events).toBe(0);
  });
});
